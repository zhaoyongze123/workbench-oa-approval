import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { WorkbenchOptions } from '@basilos-ai/workbench-sdk';
import { WorkbenchClient } from '@basilos-ai/workbench-sdk';
import { and, asc, eq, isNull, lt, lte, or } from 'drizzle-orm';
import { DB_CONTEXT } from '../db/context.js';
import type { DatabaseContext } from '../db/database.js';
import { workbenchEventOutbox } from '../db/schema.js';
import type { OaEventKey } from './oa-events.js';

export const WORKBENCH_EVENT_OPTIONS = Symbol('WORKBENCH_EVENT_OPTIONS');

const MAX_OUTBOX_ATTEMPTS = 10;
const OUTBOX_SWEEP_MS = 5_000;

@Injectable()
export class WorkbenchEventPublisherService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(WorkbenchEventPublisherService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushing = false;

  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    @Optional() private readonly client?: WorkbenchClient,
    @Optional()
    @Inject(WORKBENCH_EVENT_OPTIONS)
    private readonly workbenchOptions?: WorkbenchOptions,
  ) {}

  onModuleInit(): void {
    if (process.env.VITEST === 'true') return;
    if (!this.hasPublishCredentials()) return;
    this.timer = setInterval(() => {
      void this.flushPending().catch(() => {});
    }, OUTBOX_SWEEP_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Must be called inside the same SQLite transaction as the approval mutation. */
  enqueueInTransaction(params: {
    eventKey: OaEventKey;
    idempotencyKey: string;
    occurredAt: string;
    data: Record<string, string>;
    version?: number;
  }): void {
    const now = new Date().toISOString();
    this.dbCtx.db
      .insert(workbenchEventOutbox)
      .values({
        id: randomUUID(),
        eventKey: params.eventKey,
        version: params.version ?? 1,
        idempotencyKey: params.idempotencyKey,
        occurredAt: params.occurredAt,
        payloadJson: JSON.stringify(params.data),
        status: 'pending',
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
  }

  scheduleFlush(): void {
    if (process.env.VITEST === 'true') return;
    if (!this.hasPublishCredentials()) return;
    void this.flushPending().catch(() => {});
  }

  async flushPending(fetcher: typeof fetch = fetch): Promise<number> {
    if (this.flushing) return 0;
    if (!this.hasPublishCredentials()) return 0;
    this.flushing = true;
    let publishedCount = 0;
    try {
      const nowIso = new Date().toISOString();
      const rows = this.dbCtx.db
        .select()
        .from(workbenchEventOutbox)
        .where(
          and(
            or(
              eq(workbenchEventOutbox.status, 'pending'),
              and(
                eq(workbenchEventOutbox.status, 'failed'),
                lt(workbenchEventOutbox.attempts, MAX_OUTBOX_ATTEMPTS),
                or(
                  isNull(workbenchEventOutbox.nextRetryAt),
                  lte(workbenchEventOutbox.nextRetryAt, nowIso),
                ),
              ),
            ),
          ),
        )
        .orderBy(asc(workbenchEventOutbox.createdAt))
        .limit(20)
        .all();

      for (const row of rows) {
        const ok = await this.publishOne(row, fetcher);
        if (ok) publishedCount += 1;
      }
      return publishedCount;
    } finally {
      this.flushing = false;
    }
  }

  private async publishOne(
    row: typeof workbenchEventOutbox.$inferSelect,
    fetcher: typeof fetch,
  ): Promise<boolean> {
    try {
      const data = JSON.parse(row.payloadJson) as Record<string, string>;
      const receipt = await this.sendPublishCommand(
        {
          eventKey: row.eventKey,
          version: row.version,
          idempotencyKey: row.idempotencyKey,
          occurredAt: row.occurredAt,
          data,
        },
        fetcher,
      );
      const updatedAt = new Date().toISOString();
      this.dbCtx.db
        .update(workbenchEventOutbox)
        .set({
          status: 'published',
          platformEventId: receipt.eventId,
          acceptedAt: receipt.acceptedAt,
          lastError: null,
          nextRetryAt: null,
          updatedAt,
        })
        .where(eq(workbenchEventOutbox.id, row.id))
        .run();
      return true;
    } catch (error) {
      const nextAttempts = row.attempts + 1;
      const backoffMs = Math.min(5 * 60_000, 5_000 * 2 ** (nextAttempts - 1));
      const nextRetryAt = new Date(Date.now() + backoffMs).toISOString();
      const message =
        error instanceof Error ? error.message : 'Workbench event publish failed';
      this.logger.warn(
        `发布事件失败 idempotencyKey=${row.idempotencyKey} attempts=${nextAttempts}: ${message}`,
      );
      this.dbCtx.db
        .update(workbenchEventOutbox)
        .set({
          status: 'failed',
          attempts: nextAttempts,
          nextRetryAt,
          lastError: message.slice(0, 500),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(workbenchEventOutbox.id, row.id))
        .run();
      return false;
    }
  }

  private async sendPublishCommand(
    input: {
      eventKey: string;
      version: number;
      idempotencyKey: string;
      occurredAt: string;
      data: Record<string, string>;
    },
    fetcher: typeof fetch,
  ): Promise<{ eventId: string | null; acceptedAt: string | null }> {
    const sdkClient = this.client as unknown as {
      event?: (cmd: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };
    if (typeof sdkClient?.event === 'function' && fetcher === fetch) {
      const data = await sdkClient.event({
        operation: 'publish',
        ...input,
      });
      return {
        eventId: typeof data?.eventId === 'string' ? data.eventId : null,
        acceptedAt: typeof data?.acceptedAt === 'string' ? data.acceptedAt : null,
      };
    }

    const baseUrl = this.workbenchOptions?.url?.replace(/\/+$/, '');
    const clientId = this.workbenchOptions?.credentials?.clientId;
    const clientSecret = this.workbenchOptions?.credentials?.clientSecret;
    if (!baseUrl || !clientId || !clientSecret) {
      throw new Error('Workbench credentials not configured');
    }

    const res = await fetcher(`${baseUrl}/basilcraw/api/application/events`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        input: {
          operation: 'publish',
          ...input,
        },
      }),
      signal: AbortSignal.timeout(6000),
    });
    const body = (await res.json().catch(() => null)) as {
      code?: unknown;
      data?: { eventId?: unknown; acceptedAt?: unknown };
    } | null;
    if (!res.ok || body?.code !== 0 || !body.data) {
      throw new Error(
        `Workbench HTTP ${res.status}, code ${String(body?.code ?? 'unknown')}`,
      );
    }
    return {
      eventId: typeof body.data.eventId === 'string' ? body.data.eventId : null,
      acceptedAt:
        typeof body.data.acceptedAt === 'string' ? body.data.acceptedAt : null,
    };
  }

  private hasPublishCredentials(): boolean {
    const url = this.workbenchOptions?.url ?? '';
    const clientId = this.workbenchOptions?.credentials?.clientId ?? '';
    const clientSecret = this.workbenchOptions?.credentials?.clientSecret ?? '';
    return Boolean(
      url &&
        !url.includes('example.invalid') &&
        clientId.trim() &&
        clientSecret.trim(),
    );
  }
}
