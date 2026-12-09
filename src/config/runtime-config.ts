import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertValidAllowlistEntry } from '../common/ip-allowlist.js';

export type DeploymentTier = 'development' | 'staging' | 'production';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFormat = 'json' | 'text';

export const DEPLOYMENT_TIERS: readonly DeploymentTier[] = [
  'development',
  'staging',
  'production',
];

const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];
const LOG_FORMATS: readonly LogFormat[] = ['json', 'text'];

export interface RuntimeConfig {
  tier: DeploymentTier;
  /** staging 与 production 属于加固层级：禁止开发身份、演示数据与测试请求头。 */
  hardened: boolean;
  port: number;
  host: string;
  dbPath: string;
  uploadDir: string;
  backupDir: string;
  logLevel: LogLevel;
  logFormat: LogFormat;
  trustProxy: boolean;
  requestTimeoutMs: number;
  rateLimit: { windowMs: number; max: number } | null;
  sourceAllowlist: string[];
  sourceAllowlistDisabled: boolean;
  devAuth: boolean;
  seedDemo: boolean;
  bootstrapAdminWorkbenchIds: string[];
}

type Environment = Record<string, string | undefined>;

function readString(env: Environment, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function readBoolean(env: Environment, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = raw.trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be true or false`);
}

function readInteger(
  env: Environment,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = readString(env, name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  const value = Number(raw);
  if (value < min || value > max) {
    throw new Error(`${name} must be between ${min} and ${max}`);
  }
  return value;
}

function readEnum<T extends string>(
  env: Environment,
  name: string,
  fallback: T,
  allowed: readonly T[],
): T {
  const raw = readString(env, name);
  if (raw === undefined) return fallback;
  const value = raw.toLowerCase() as T;
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of ${allowed.join(', ')}`);
  }
  return value;
}

function readList(env: Environment, name: string): string[] {
  const raw = readString(env, name);
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/** 显式 OA_ENV 优先；未配置时沿用 NODE_ENV 推导，保持既有行为兼容。 */
export function resolveDeploymentTier(
  env: Environment = process.env,
): DeploymentTier {
  const explicit = readString(env, 'OA_ENV')?.toLowerCase();
  if (explicit) {
    if (!DEPLOYMENT_TIERS.includes(explicit as DeploymentTier)) {
      throw new Error('OA_ENV must be development, staging or production');
    }
    return explicit as DeploymentTier;
  }
  return env.NODE_ENV === 'production' ? 'production' : 'development';
}

export function isHardenedTier(tier: DeploymentTier): boolean {
  return tier === 'staging' || tier === 'production';
}

export function resolveDbPath(
  env: Environment = process.env,
  rootDir: string = process.cwd(),
): string {
  return readString(env, 'OA_DB_PATH') ?? path.join(rootDir, 'data', 'oa-approval.sqlite');
}

export function resolveUploadDir(env: Environment = process.env): string {
  const configured = readString(env, 'OA_UPLOAD_DIR');
  if (configured) return path.resolve(configured);
  const dbPath = readString(env, 'OA_DB_PATH');
  if (dbPath && dbPath !== ':memory:') {
    return path.resolve(path.dirname(dbPath), 'oa-uploads');
  }
  return path.join(os.tmpdir(), 'oa-approval-uploads');
}

export function resolveBackupDir(env: Environment = process.env): string {
  const configured = readString(env, 'OA_BACKUP_DIR');
  if (configured) return path.resolve(configured);
  const dbPath = readString(env, 'OA_DB_PATH');
  if (dbPath && dbPath !== ':memory:') {
    return path.resolve(path.dirname(dbPath), 'oa-backups');
  }
  return path.join(os.tmpdir(), 'oa-approval-backups');
}

/** 启动期一次性解析并校验全部运行时配置；任何不满足生产约束的配置都直接失败。 */
export function loadRuntimeConfig(
  env: Environment = process.env,
  rootDir: string = process.cwd(),
): RuntimeConfig {
  const tier = resolveDeploymentTier(env);
  const hardened = isHardenedTier(tier);

  if (hardened && env.NODE_ENV !== 'production') {
    throw new Error(`OA_ENV=${tier} 需要同时设置 NODE_ENV=production`);
  }

  const devAuth = readBoolean(env, 'OA_DEV_AUTH', false);
  const seedDemo = readBoolean(env, 'OA_SEED_DEMO', false);
  if (hardened && (devAuth || seedDemo)) {
    throw new Error(`${tier} 环境严禁开启 OA_DEV_AUTH 或 OA_SEED_DEMO`);
  }

  const dbPath = resolveDbPath(env, rootDir);
  if (hardened) {
    if (dbPath === ':memory:') {
      throw new Error('生产与预发布环境必须配置持久化 OA_DB_PATH');
    }
    if (!path.isAbsolute(dbPath)) {
      throw new Error('生产与预发布环境的 OA_DB_PATH 必须是绝对路径');
    }
  }

  const bootstrapAdminWorkbenchIds = readList(
    env,
    'OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS',
  );
  for (const id of bootstrapAdminWorkbenchIds) {
    if (/\s|,/.test(id) || id.length > 128) {
      throw new Error(
        'OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS 只能包含不含空白与逗号的 Workbench 用户 ID',
      );
    }
  }
  if (tier === 'production' && bootstrapAdminWorkbenchIds.length === 0) {
    throw new Error(
      '生产环境必须配置 OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS（真实管理员 Workbench 用户 ID）',
    );
  }

  const sourceAllowlist = readList(env, 'OA_SOURCE_ALLOWLIST');
  for (const entry of sourceAllowlist) assertValidAllowlistEntry(entry);
  const sourceAllowlistDisabled = readBoolean(
    env,
    'OA_SOURCE_ALLOWLIST_DISABLED',
    false,
  );
  if (hardened && sourceAllowlist.length === 0 && !sourceAllowlistDisabled) {
    throw new Error(
      '生产与预发布环境必须配置 OA_SOURCE_ALLOWLIST（网关源站地址），或显式设置 OA_SOURCE_ALLOWLIST_DISABLED=true',
    );
  }

  const rateLimitMax = readInteger(
    env,
    'OA_RATE_LIMIT_MAX',
    hardened ? 600 : 0,
    0,
    1_000_000,
  );
  const rateLimitWindowMs = readInteger(
    env,
    'OA_RATE_LIMIT_WINDOW_MS',
    60_000,
    1_000,
    3_600_000,
  );

  return {
    tier,
    hardened,
    port: readInteger(env, 'PORT', 3108, 1, 65_535),
    host: readString(env, 'HOST') ?? '0.0.0.0',
    dbPath,
    uploadDir: resolveUploadDir(env),
    backupDir: resolveBackupDir(env),
    logLevel: readEnum(env, 'OA_LOG_LEVEL', hardened ? 'info' : 'debug', LOG_LEVELS),
    logFormat: readEnum(env, 'OA_LOG_FORMAT', hardened ? 'json' : 'text', LOG_FORMATS),
    trustProxy: readBoolean(env, 'OA_TRUST_PROXY', false),
    // 开发层级默认不启用请求超时，避免影响本地演示与 E2E；加固层级默认 30 秒。
    requestTimeoutMs: readInteger(
      env,
      'OA_REQUEST_TIMEOUT_MS',
      hardened ? 30_000 : 0,
      0,
      600_000,
    ),
    rateLimit:
      rateLimitMax > 0 ? { windowMs: rateLimitWindowMs, max: rateLimitMax } : null,
    sourceAllowlist,
    sourceAllowlistDisabled,
    devAuth,
    seedDemo,
    bootstrapAdminWorkbenchIds,
  };
}

/** 启动期确保数据库、附件与备份目录存在且可写，避免运行中才发现持久化不可用。 */
export function prepareDataPaths(config: RuntimeConfig): void {
  const targets: Array<{ label: string; dir: string }> = [];
  if (config.dbPath !== ':memory:') {
    targets.push({
      label: 'OA_DB_PATH',
      dir: path.dirname(path.resolve(config.dbPath)),
    });
  }
  targets.push({ label: 'OA_UPLOAD_DIR', dir: config.uploadDir });
  targets.push({ label: 'OA_BACKUP_DIR', dir: config.backupDir });

  for (const target of targets) {
    try {
      fs.mkdirSync(target.dir, { recursive: true });
      fs.accessSync(target.dir, fs.constants.W_OK);
    } catch {
      throw new Error(`${target.label} 目录不可写：${target.dir}`);
    }
  }
}
