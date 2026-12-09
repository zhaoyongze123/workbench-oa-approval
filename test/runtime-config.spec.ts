import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getBuildInfo } from '../src/config/build-info.js';
import {
  DEPLOYMENT_TIERS,
  isHardenedTier,
  loadRuntimeConfig,
  prepareDataPaths,
  resolveBackupDir,
  resolveDbPath,
  resolveDeploymentTier,
  resolveUploadDir,
} from '../src/config/runtime-config.js';

const productionEnv = {
  NODE_ENV: 'production',
  OA_ENV: 'production',
  OA_DB_PATH: '/var/lib/oa-approval/oa-approval.sqlite',
  OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS: '1000,1002',
  OA_SOURCE_ALLOWLIST: '10.0.0.0/24,192.168.10.5',
};

describe('部署层级解析', () => {
  it('显式 OA_ENV 优先，并兼容 NODE_ENV 推导', () => {
    expect(resolveDeploymentTier({ OA_ENV: 'staging', NODE_ENV: 'production' })).toBe(
      'staging',
    );
    expect(resolveDeploymentTier({ NODE_ENV: 'production' })).toBe('production');
    expect(resolveDeploymentTier({})).toBe('development');
    expect(DEPLOYMENT_TIERS).toContain('staging');
    expect(isHardenedTier('staging')).toBe(true);
    expect(isHardenedTier('development')).toBe(false);
    expect(() => resolveDeploymentTier({ OA_ENV: 'prod' })).toThrow(
      'OA_ENV must be development, staging or production',
    );
  });
});

describe('生产与预发布配置校验', () => {
  it('加固层级拒绝开发身份与演示数据', () => {
    expect(() =>
      loadRuntimeConfig({ ...productionEnv, OA_DEV_AUTH: 'true' }),
    ).toThrow('严禁开启 OA_DEV_AUTH 或 OA_SEED_DEMO');
    expect(() =>
      loadRuntimeConfig({
        NODE_ENV: 'production',
        OA_ENV: 'staging',
        OA_DB_PATH: '/var/lib/oa-approval/oa.sqlite',
        OA_SOURCE_ALLOWLIST: '10.0.0.0/24',
        OA_SEED_DEMO: 'true',
      }),
    ).toThrow('严禁开启 OA_DEV_AUTH 或 OA_SEED_DEMO');
  });

  it('加固层级要求 NODE_ENV=production 以保持 SDK 与配置语义一致', () => {
    expect(() =>
      loadRuntimeConfig({
        OA_ENV: 'staging',
        OA_DB_PATH: '/var/lib/oa-approval/oa.sqlite',
        OA_SOURCE_ALLOWLIST: '10.0.0.0/24',
      }),
    ).toThrow('需要同时设置 NODE_ENV=production');
  });

  it('生产要求真实管理员与源站允许列表', () => {
    expect(() =>
      loadRuntimeConfig({ ...productionEnv, OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS: '' }),
    ).toThrow('OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS');
    expect(() =>
      loadRuntimeConfig({ ...productionEnv, OA_SOURCE_ALLOWLIST: '' }),
    ).toThrow('OA_SOURCE_ALLOWLIST');
    expect(
      loadRuntimeConfig({
        ...productionEnv,
        OA_SOURCE_ALLOWLIST: '',
        OA_SOURCE_ALLOWLIST_DISABLED: 'true',
      }).sourceAllowlistDisabled,
    ).toBe(true);
    // 列表会按逗号切分并去除首尾空白；条目内部含空白视为非法 ID。
    expect(
      loadRuntimeConfig({
        ...productionEnv,
        OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS: '1000, 1002',
      }).bootstrapAdminWorkbenchIds,
    ).toEqual(['1000', '1002']);
    expect(() =>
      loadRuntimeConfig({
        ...productionEnv,
        OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS: '1000, 10 02',
      }),
    ).toThrow('OA_BOOTSTRAP_ADMIN_WORKBENCH_IDS');
  });

  it('生产要求持久化的绝对数据库路径', () => {
    expect(() =>
      loadRuntimeConfig({ ...productionEnv, OA_DB_PATH: ':memory:' }),
    ).toThrow('持久化 OA_DB_PATH');
    expect(() =>
      loadRuntimeConfig({ ...productionEnv, OA_DB_PATH: './data/oa.sqlite' }),
    ).toThrow('必须是绝对路径');
  });

  it('校验端口、布尔与枚举取值并给出加固默认值', () => {
    expect(() => loadRuntimeConfig({ PORT: '70000' })).toThrow('PORT must be between');
    expect(() => loadRuntimeConfig({ PORT: 'abc' })).toThrow('PORT must be an integer');
    expect(() => loadRuntimeConfig({ OA_TRUST_PROXY: 'yes' })).toThrow(
      'OA_TRUST_PROXY must be true or false',
    );
    expect(() => loadRuntimeConfig({ OA_LOG_FORMAT: 'xml' })).toThrow('OA_LOG_FORMAT');
    expect(() => loadRuntimeConfig({ OA_SOURCE_ALLOWLIST: '10.0.0.0/64' })).toThrow(
      'CIDR 前缀无效',
    );

    const production = loadRuntimeConfig(productionEnv);
    expect(production).toMatchObject({
      tier: 'production',
      hardened: true,
      port: 3108,
      host: '0.0.0.0',
      logLevel: 'info',
      logFormat: 'json',
      devAuth: false,
      seedDemo: false,
      bootstrapAdminWorkbenchIds: ['1000', '1002'],
      rateLimit: { windowMs: 60_000, max: 600 },
    });

    const development = loadRuntimeConfig({});
    expect(development).toMatchObject({
      tier: 'development',
      hardened: false,
      logLevel: 'debug',
      logFormat: 'text',
      rateLimit: null,
      sourceAllowlist: [],
    });
  });
});

describe('数据目录解析与准备', () => {
  it('从数据库路径派生附件与备份目录，显式配置优先', () => {
    expect(resolveDbPath({}, '/srv/app')).toBe(
      path.join('/srv/app', 'data', 'oa-approval.sqlite'),
    );
    expect(resolveUploadDir({ OA_DB_PATH: '/var/lib/oa/oa.sqlite' })).toBe(
      '/var/lib/oa/oa-uploads',
    );
    expect(resolveBackupDir({ OA_DB_PATH: '/var/lib/oa/oa.sqlite' })).toBe(
      '/var/lib/oa/oa-backups',
    );
    expect(
      resolveUploadDir({
        OA_DB_PATH: '/var/lib/oa/oa.sqlite',
        OA_UPLOAD_DIR: '/mnt/uploads',
      }),
    ).toBe('/mnt/uploads');
    expect(resolveUploadDir({ OA_DB_PATH: ':memory:' })).toBe(
      path.join(os.tmpdir(), 'oa-approval-uploads'),
    );
  });

  it('启动期创建并校验数据库、附件与备份目录可写', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-runtime-config-'));
    const config = loadRuntimeConfig({
      OA_DB_PATH: path.join(base, 'data', 'oa.sqlite'),
      OA_UPLOAD_DIR: path.join(base, 'uploads'),
      OA_BACKUP_DIR: path.join(base, 'backups'),
    });
    prepareDataPaths(config);
    expect(fs.existsSync(path.dirname(config.dbPath))).toBe(true);
    expect(fs.existsSync(config.uploadDir)).toBe(true);
    expect(fs.existsSync(config.backupDir)).toBe(true);
    fs.rmSync(base, { recursive: true, force: true });
  });
});

describe('构建信息', () => {
  it('默认读取 package.json 版本，并允许镜像构建注入覆盖', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'),
    ) as { version: string };
    expect(getBuildInfo({}).version).toBe(pkg.version);
    expect(getBuildInfo({}).commit).toBe('dev');
    expect(
      getBuildInfo({
        OA_APP_VERSION: '9.9.9',
        OA_BUILD_COMMIT: 'abc1234',
        OA_BUILD_TIME: '2026-01-01T00:00:00Z',
      }),
    ).toEqual({
      version: '9.9.9',
      commit: 'abc1234',
      buildTime: '2026-01-01T00:00:00Z',
    });
  });
});
