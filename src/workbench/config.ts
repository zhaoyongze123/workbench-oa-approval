import { readFileSync } from 'node:fs';
import type { WorkbenchOptions } from '@basilos-ai/workbench-sdk';

export interface WorkbenchRuntimeConfig {
  workbench: WorkbenchOptions;
  applicationId: string;
}

type Environment = Record<string, string | undefined>;

function required(env: Environment, name: string): string | undefined {
  const value = env[name]?.trim();
  return value || undefined;
}

function secureUrl(value: string, name: string, allowInsecureLocalhost: boolean): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute URL`);
  }
  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must not contain credentials, query, or fragment`);
  }
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && localHost && allowInsecureLocalhost)
  ) {
    throw new Error(
      `${name} must use HTTPS; HTTP is allowed only for explicitly enabled localhost`,
    );
  }
  return value;
}

function credential(
  env: Environment,
  name: 'WORKBENCH_CLIENT_ID' | 'WORKBENCH_CLIENT_SECRET',
): string | undefined {
  const fileName = `${name}_FILE`;
  const direct = required(env, name);
  const file = required(env, fileName);
  if (direct && file) throw new Error(`Set only one of ${name} or ${fileName}`);
  if (direct) return direct;
  if (!file) return undefined;

  try {
    // Docker/Kubernetes secret mounts can be symlinks; read the resolved secret without logging its value.
    const value = readFileSync(file, 'utf8').replace(/\r?\n$/, '');
    const normalized = name === 'WORKBENCH_CLIENT_ID' ? value.trim() : value;
    if (!normalized.trim()) throw new Error('empty');
    return normalized;
  } catch {
    throw new Error(`${fileName} could not be read as a non-empty secret`);
  }
}

/** Resolve and validate Workbench settings once at process startup. */
export function loadWorkbenchConfig(
  env: Environment = process.env,
  options: { requireCredentials?: boolean } = {},
): WorkbenchRuntimeConfig {
  const production = env.NODE_ENV === 'production';
  const allowInsecureLocalhost = env.WORKBENCH_ALLOW_INSECURE_LOCALHOST === 'true';
  if (
    env.WORKBENCH_ALLOW_INSECURE_LOCALHOST !== undefined &&
    !['true', 'false'].includes(env.WORKBENCH_ALLOW_INSECURE_LOCALHOST)
  ) {
    throw new Error('WORKBENCH_ALLOW_INSECURE_LOCALHOST must be true or false');
  }

  const urlValue =
    required(env, 'WORKBENCH_URL') ?? (production ? undefined : 'http://127.0.0.1:3000');
  const audience =
    required(env, 'WORKBENCH_API_AUDIENCE') ??
    (production ? undefined : 'oa-approval-api');
  const applicationId =
    required(env, 'WORKBENCH_APPLICATION_ID') ?? (production ? undefined : '101');
  if (!urlValue) throw new Error('WORKBENCH_URL is required in production');
  if (!audience) throw new Error('WORKBENCH_API_AUDIENCE is required in production');
  if (!applicationId)
    throw new Error('WORKBENCH_APPLICATION_ID is required in production');
  if (
    !/^[1-9][0-9]*$/.test(applicationId) ||
    !Number.isSafeInteger(Number(applicationId))
  ) {
    throw new Error('WORKBENCH_APPLICATION_ID must be a positive integer');
  }

  const url = secureUrl(urlValue, 'WORKBENCH_URL', allowInsecureLocalhost);
  const expectedIssuerValue = required(env, 'WORKBENCH_EXPECTED_ISSUER');
  const discoveryMode = required(env, 'WORKBENCH_ISSUER_MODE');
  if (discoveryMode && discoveryMode !== 'well-known') {
    throw new Error('WORKBENCH_ISSUER_MODE must be well-known');
  }
  if (production && !expectedIssuerValue && discoveryMode !== 'well-known') {
    throw new Error(
      'Production requires WORKBENCH_EXPECTED_ISSUER or WORKBENCH_ISSUER_MODE=well-known',
    );
  }
  if (expectedIssuerValue && discoveryMode) {
    throw new Error('Set WORKBENCH_EXPECTED_ISSUER or WORKBENCH_ISSUER_MODE, not both');
  }
  const expectedIssuer = expectedIssuerValue
    ? secureUrl(expectedIssuerValue, 'WORKBENCH_EXPECTED_ISSUER', allowInsecureLocalhost)
    : undefined;

  const clientId = credential(env, 'WORKBENCH_CLIENT_ID');
  const clientSecret = credential(env, 'WORKBENCH_CLIENT_SECRET');
  if (Boolean(clientId) !== Boolean(clientSecret)) {
    throw new Error(
      'WORKBENCH_CLIENT_ID and WORKBENCH_CLIENT_SECRET must be configured together',
    );
  }
  if (options.requireCredentials && !clientId) {
    throw new Error('Workbench application credentials are required for this operation');
  }

  return {
    workbench: {
      url,
      audience,
      expectedIssuer,
      allowInsecureLocalhost,
      ...(clientId && clientSecret ? { credentials: { clientId, clientSecret } } : {}),
    },
    applicationId,
  };
}
