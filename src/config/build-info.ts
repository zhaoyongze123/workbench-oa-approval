import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface BuildInfo {
  version: string;
  commit: string;
  buildTime: string;
}

const PACKAGE_JSON_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../package.json',
);

function readPackageVersion(): string {
  try {
    const parsed = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8')) as {
      version?: unknown;
    };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // 镜像或源码缺失 package.json 时退化为未知版本，不影响启动。
  }
  return '0.0.0';
}

/** 版本号以 package.json 为唯一事实源；镜像构建可注入 commit 与构建时间。 */
export function getBuildInfo(
  env: Record<string, string | undefined> = process.env,
): BuildInfo {
  return {
    version: env.OA_APP_VERSION?.trim() || readPackageVersion(),
    commit: env.OA_BUILD_COMMIT?.trim() || 'dev',
    buildTime: env.OA_BUILD_TIME?.trim() || 'unknown',
  };
}
