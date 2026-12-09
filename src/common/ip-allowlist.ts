const IPV4_MAPPED_PREFIX = '::ffff:';

export function normalizeAddress(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith(IPV4_MAPPED_PREFIX)
    ? trimmed.slice(IPV4_MAPPED_PREFIX.length)
    : trimmed;
}

function parseIpv4(value: string): number | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    result = result * 256 + octet;
  }
  return result;
}

/** 仅支持 IPv4 CIDR 与 IPv6 精确地址；非法条目在启动期直接失败。 */
export function assertValidAllowlistEntry(entry: string): void {
  const [base, prefix] = entry.split('/');
  if (!base) {
    throw new Error(`OA_SOURCE_ALLOWLIST 包含无效条目：${entry}`);
  }
  if (prefix !== undefined) {
    if (parseIpv4(base) === null) {
      throw new Error(`OA_SOURCE_ALLOWLIST 仅支持 IPv4 CIDR：${entry}`);
    }
    if (!/^\d{1,2}$/.test(prefix) || Number(prefix) > 32) {
      throw new Error(`OA_SOURCE_ALLOWLIST CIDR 前缀无效：${entry}`);
    }
    return;
  }
  if (parseIpv4(base) === null && !base.includes(':')) {
    throw new Error(`OA_SOURCE_ALLOWLIST 包含无效地址：${entry}`);
  }
}

export function isLoopbackAddress(value: string): boolean {
  const address = normalizeAddress(value);
  return address === '::1' || address === '127.0.0.1' || address.startsWith('127.');
}

export function matchesAllowlistEntry(address: string, entry: string): boolean {
  const normalized = normalizeAddress(address);
  const [base, prefix] = entry.split('/');
  if (prefix === undefined) {
    return normalized === normalizeAddress(base ?? '');
  }
  const addressValue = parseIpv4(normalized);
  const baseValue = parseIpv4(base ?? '');
  if (addressValue === null || baseValue === null) return false;
  const bits = Number(prefix);
  if (bits === 0) return true;
  const mask = bits === 32 ? 0xffffffff : (~(0xffffffff >>> bits)) >>> 0;
  return ((addressValue & mask) >>> 0) === ((baseValue & mask) >>> 0);
}

/**
 * 源站访问控制基于真实连接地址（socket），不信任可伪造的转发头。
 * 回环地址始终放行，保证容器健康检查与本机运维可用。
 */
export function isSourceAllowed(
  remoteAddress: string | undefined,
  allowlist: readonly string[],
): boolean {
  if (!remoteAddress) return false;
  if (isLoopbackAddress(remoteAddress)) return true;
  if (allowlist.length === 0) return true;
  return allowlist.some((entry) => matchesAllowlistEntry(remoteAddress, entry));
}
