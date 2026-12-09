import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

function atomicWrite(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

/** 仅管理发布记录，不实现令牌/网关协议。未知提交结果保留 pending，重试使用同一载荷和 revision。 */
export async function publishVersion({ statePath, binding, version, document, publish }) {
  if (!version?.trim() || version.length > 128)
    throw new Error('发布版本必须为 1–128 个字符');
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const lockPath = `${statePath}.lock`;
  let lock;
  try {
    lock = fs.openSync(lockPath, 'wx', 0o600);
  } catch {
    throw new Error('发布锁已存在；确认没有发布进程后再人工清理锁文件');
  }
  try {
    const serializedBinding = JSON.stringify(binding);
    const digest = createHash('sha256').update(JSON.stringify(document)).digest('hex');
    const state = fs.existsSync(statePath)
      ? JSON.parse(fs.readFileSync(statePath, 'utf8'))
      : { binding, revision: null, history: [] };
    if (JSON.stringify(state.binding) !== serializedBinding)
      throw new Error('发布记录属于其他目标应用');
    if (
      state.pending &&
      (state.pending.version !== version || state.pending.digest !== digest)
    )
      throw new Error('上次发布结果尚未确认，请先用原版本和原文档重试');
    const previous = state.history.find((item) => item.version === version);
    if (previous && previous.digest !== digest)
      throw new Error('同一版本不能发布不同内容');
    if (
      !state.pending &&
      state.current?.version === version &&
      state.current.digest === digest
    )
      return { revision: state.revision, skipped: true };
    if (!state.pending) {
      state.pending = { version, digest, expectedRevision: state.revision, document };
      atomicWrite(statePath, state);
    }
    const pending = state.pending;
    const revision = await publish(
      pending.document,
      pending.version,
      pending.expectedRevision,
    );
    if (typeof revision !== 'string' || !revision.trim())
      throw new Error('发布返回无效 Revision，保留 pending 待核查');
    state.revision = revision;
    state.current = { version, digest };
    state.history.push({
      version,
      digest,
      revision,
      publishedAt: new Date().toISOString(),
    });
    delete state.pending;
    atomicWrite(statePath, state);
    return { revision, skipped: false };
  } finally {
    fs.closeSync(lock);
    fs.rmSync(lockPath, { force: true });
  }
}
