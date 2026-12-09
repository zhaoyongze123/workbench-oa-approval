import type { LoggerService } from '@nestjs/common';
import type { LogFormat, LogLevel } from '../config/runtime-config.js';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /(authorization|cookie|secret|token|password|credential|api[-_]?key|assertion|signature)/i;
const MAX_STRING_LENGTH = 2000;
const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 50;

interface LogFields {
  [key: string]: unknown;
}

interface LogRecord {
  timestamp: string;
  level: LogLevel;
  context: string;
  message: string;
  fields?: Record<string, unknown>;
}

interface StructuredLoggerOptions {
  level: LogLevel;
  format: LogFormat;
}

/** 日志字段脱敏：键名命中敏感模式时整体替换，字符串与结构深度都有上限。 */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_ITEMS).map((item) => redact(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SENSITIVE_KEY_PATTERN.test(key)
        ? '[redacted]'
        : redact(item, depth + 1);
    }
    return output;
  }
  if (typeof value === 'string' && value.length > MAX_STRING_LENGTH) {
    return `${value.slice(0, MAX_STRING_LENGTH)}…`;
  }
  return value;
}

export function formatLogRecord(record: LogRecord, format: LogFormat): string {
  if (format === 'json') return JSON.stringify(record);
  const fields =
    record.fields && Object.keys(record.fields).length > 0
      ? ` ${JSON.stringify(record.fields)}`
      : '';
  return `${record.timestamp} ${record.level.toUpperCase()} [${record.context}] ${record.message}${fields}`;
}

export class StructuredLogger implements LoggerService {
  constructor(
    private readonly defaultContext = 'OA',
    private readonly options: StructuredLoggerOptions = { level: 'info', format: 'text' },
    private readonly sink: (line: string) => void = (line) => {
      process.stdout.write(`${line}\n`);
    },
  ) {}

  emit(
    level: LogLevel,
    message: string,
    fields?: LogFields,
    context?: string,
  ): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.options.level]) return;
    const record: LogRecord = {
      timestamp: new Date().toISOString(),
      level,
      context: context ?? this.defaultContext,
      message,
      ...(fields && Object.keys(fields).length > 0
        ? { fields: redact(fields) as Record<string, unknown> }
        : {}),
    };
    this.sink(formatLogRecord(record, this.options.format));
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.fromNest('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.fromNest('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.fromNest('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.fromNest('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.fromNest('debug', message, optionalParams);
  }

  private fromNest(
    level: LogLevel,
    message: unknown,
    optionalParams: unknown[],
  ): void {
    const params = [...optionalParams];
    let context: string | undefined;
    let stack: string | undefined;
    const last = params[params.length - 1];
    if (typeof last === 'string') {
      context = last;
      params.pop();
    }
    if (level === 'error' && typeof params[0] === 'string') {
      stack = params.shift() as string;
    }
    const fields: LogFields = {};
    if (stack) fields.stack = stack;
    if (params.length > 0) fields.params = params;
    const text =
      typeof message === 'string' ? message : JSON.stringify(redact(message));
    this.emit(level, text, fields, context);
  }
}
