import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadWorkbenchConfig } from '../src/workbench/config.js';

const baseProductionEnv = {
  NODE_ENV: 'production',
  WORKBENCH_URL: 'https://workbench.example.com',
  WORKBENCH_API_AUDIENCE: 'oa-approval-api',
  WORKBENCH_APPLICATION_ID: '101',
};
let tempDirectory: string | undefined;

afterEach(() => {
  if (tempDirectory) rmSync(tempDirectory, { recursive: true, force: true });
  tempDirectory = undefined;
});

describe('Workbench runtime configuration', () => {
  it('uses a non-routable HTTPS endpoint for development without explicit settings', () => {
    expect(loadWorkbenchConfig({})).toMatchObject({
      applicationId: '101',
      workbench: {
        url: 'https://example.invalid',
        audience: 'oa-approval-api',
        allowInsecureLocalhost: false,
      },
    });
  });

  it('requires explicit production settings and issuer verification strategy', () => {
    expect(() => loadWorkbenchConfig({ NODE_ENV: 'production' })).toThrow(
      'WORKBENCH_URL is required in production',
    );
    expect(() => loadWorkbenchConfig(baseProductionEnv)).toThrow(
      'WORKBENCH_EXPECTED_ISSUER or WORKBENCH_ISSUER_MODE=well-known',
    );

    expect(
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_ISSUER_MODE: 'well-known',
      }).workbench,
    ).toMatchObject({
      url: baseProductionEnv.WORKBENCH_URL,
      audience: 'oa-approval-api',
    });
    expect(
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_EXPECTED_ISSUER: 'https://identity.example.com',
      }).workbench.expectedIssuer,
    ).toBe('https://identity.example.com');
  });

  it('rejects invalid application IDs, unsafe URLs and ambiguous issuer settings', () => {
    expect(
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_APPLICATION_ID: '9007199254740993123',
        WORKBENCH_ISSUER_MODE: 'well-known',
      }).applicationId,
    ).toBe('9007199254740993123');
    expect(() =>
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_APPLICATION_ID: '0',
        WORKBENCH_ISSUER_MODE: 'well-known',
      }),
    ).toThrow('positive integer');
    expect(() =>
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_URL: 'http://workbench.example.com',
        WORKBENCH_ISSUER_MODE: 'well-known',
      }),
    ).toThrow('must use HTTPS');
    expect(() =>
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_URL: 'https://user:password@workbench.example.com',
        WORKBENCH_ISSUER_MODE: 'well-known',
      }),
    ).toThrow('must not contain credentials');
    expect(() =>
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_URL: 'https://workbench.example.com/?token=secret',
        WORKBENCH_ISSUER_MODE: 'well-known',
      }),
    ).toThrow('must not contain credentials');
    expect(() =>
      loadWorkbenchConfig({
        ...baseProductionEnv,
        WORKBENCH_EXPECTED_ISSUER: 'https://identity.example.com?token=secret',
      }),
    ).toThrow('must not contain credentials');
  });

  it('allows plain HTTP only for explicitly opted-in loopback hosts', () => {
    expect(() =>
      loadWorkbenchConfig({
        WORKBENCH_URL: 'http://127.0.0.1:3000',
        WORKBENCH_ALLOW_INSECURE_LOCALHOST: 'false',
      }),
    ).toThrow('must use HTTPS');
    expect(
      loadWorkbenchConfig({
        WORKBENCH_URL: 'http://127.0.0.1:3000',
        WORKBENCH_ALLOW_INSECURE_LOCALHOST: 'true',
      }).workbench,
    ).toMatchObject({ allowInsecureLocalhost: true });
    expect(() =>
      loadWorkbenchConfig({
        WORKBENCH_URL: 'http://example.com',
        WORKBENCH_ALLOW_INSECURE_LOCALHOST: 'true',
      }),
    ).toThrow('must use HTTPS');
  });

  it('requires credentials as a pair and supports secret files without exposing values', () => {
    expect(() =>
      loadWorkbenchConfig({
        WORKBENCH_URL: 'https://workbench.example.com',
        WORKBENCH_CLIENT_ID: 'client-id',
      }),
    ).toThrow('must be configured together');
    expect(() =>
      loadWorkbenchConfig(
        {
          WORKBENCH_URL: 'https://workbench.example.com',
          WORKBENCH_ISSUER_MODE: 'well-known',
        },
        { requireCredentials: true },
      ),
    ).toThrow('credentials are required');

    tempDirectory = mkdtempSync(path.join(tmpdir(), 'oa-wb-config-'));
    const idFile = path.join(tempDirectory, 'client-id');
    const secretFile = path.join(tempDirectory, 'client-secret');
    writeFileSync(idFile, 'configured-client\n');
    writeFileSync(secretFile, 'secret-material\n');
    const config = loadWorkbenchConfig(
      {
        WORKBENCH_URL: 'https://workbench.example.com',
        WORKBENCH_CLIENT_ID_FILE: idFile,
        WORKBENCH_CLIENT_SECRET_FILE: secretFile,
      },
      { requireCredentials: true },
    );
    expect(config.workbench.credentials).toEqual({
      clientId: 'configured-client',
      clientSecret: 'secret-material',
    });

    let errorMessage = '';
    try {
      loadWorkbenchConfig({
        WORKBENCH_URL: 'https://workbench.example.com',
        WORKBENCH_CLIENT_SECRET_FILE: path.join(tempDirectory, 'missing-secret'),
      });
    } catch (error) {
      errorMessage = String(error);
    }
    expect(errorMessage).toContain('could not be read');
    expect(errorMessage).not.toContain('secret-material');
  });

  it('supports the SDK beta.9 Workbench options contract', () => {
    const config = loadWorkbenchConfig({
      ...baseProductionEnv,
      WORKBENCH_ISSUER_MODE: 'well-known',
      WORKBENCH_CLIENT_ID: 'client-id',
      WORKBENCH_CLIENT_SECRET: 'client-secret',
    });
    expect(config).toEqual({
      applicationId: '101',
      workbench: {
        url: 'https://workbench.example.com',
        audience: 'oa-approval-api',
        expectedIssuer: undefined,
        allowInsecureLocalhost: false,
        credentials: { clientId: 'client-id', clientSecret: 'client-secret' },
      },
    });
  });
});
