import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

function atomicWrite(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(value, null, 2) + '\n');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, file);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    fs.rmSync(temporary, { force: true });
  }
}

/** 仅管理发布记录，不实现令牌/网关协议。未知提交结果保留 pending，重试使用同一载荷和 revision。 */
export async function publishVersion({ statePath, binding, version, document, publish }) {
  if (!version?.trim() || version.length > 128)
    throw new Error('发布版本必须为 1–128 个字符');
  fs.mkdirSync(path.dirname(statePath), { recursive: true, mode: 0o700 });
  const lockPath = `${statePath}.lock`;
  let lock;
  try {
    lock = fs.openSync(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error('发布锁已存在；确认没有发布进程后再人工清理锁文件');
    throw new Error('无法获取发布锁，请检查发布记录目录权限');
  }
  try {
    const serializedBinding = JSON.stringify(binding);
    const digest = createHash('sha256').update(JSON.stringify(document)).digest('hex');
    let state = { binding, revision: null, history: [] };
    if (fs.existsSync(statePath)) {
      try {
        state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      } catch {
        throw new Error('发布记录无法读取为有效 JSON，请保留原文件并人工核查');
      }
    }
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
    if (previous && state.current?.version !== version)
      throw new Error(
        '历史版本不能隐式重放，请以新版本发布回退内容；原版本回滚需平台联调确认',
      );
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
