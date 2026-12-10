import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ownFile = fileURLToPath(import.meta.url);
const supervisors = new WeakSet();

// Only a trusted, reviewed local adapter module is loaded. A separate process
// group is a hard execution lifetime boundary, not an OS filesystem/network sandbox.
export function createIsolatedEvaluationAdapter(modulePath, mode) {
  if (process.platform !== 'linux' && process.platform !== 'darwin') throw new Error('Process group isolation requires POSIX');
  const absoluteModule = fs.realpathSync(modulePath);
  let active;
  const provider = {
    async prepare({ task, repetition, dbPath, signal }) {
      if (active) throw new Error('Previous trial has not been terminated');
      const dir = path.dirname(dbPath);
      if (path.basename(dbPath) !== 'isolated.sqlite' || fs.realpathSync(dir) !== dir || fs.existsSync(dbPath))
        throw new Error('Expected runner-owned fresh database');
      const child = fork(ownFile, ['--worker', absoluteModule, mode], {
        cwd: dir, detached: true, execArgv: [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: {
          PATH: process.env.PATH ?? '/usr/bin:/bin',
          HOME: dir, TMPDIR: dir, TZ: 'UTC', LANG: 'C.UTF-8',
          NODE_ENV: 'test', OA_ENV: 'development', OA_DEV_AUTH: 'false', OA_SEED_DEMO: 'false',
          OA_DB_PATH: dbPath, OA_UPLOAD_DIR: path.join(dir, 'uploads'),
          OA_BACKUP_DIR: path.join(dir, 'backups'), HOST: '127.0.0.1',
          PORT: '0',
        },
      });
      let ended = false;
      const finished = new Promise(resolve => {
        child.once('exit', () => { ended = true; resolve(); });
        child.once('error', () => { if (!child.pid) { ended = true; resolve(); } });
      });
      const killGroup = () => {
        if (!child.pid) return;
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
      };
      let terminated;
      const terminate = () => {
        if (terminated) return terminated;
        terminated = (async () => {
          killGroup();
          let timer;
          try {
            await Promise.race([finished, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Evaluation worker did not exit')), 3000); })]);
          } finally { clearTimeout(timer); }
          // Fail closed on surviving descendants in this process group.
          if (child.pid) {
            for (let attempt = 0; attempt < 20; attempt++) {
              try { process.kill(-child.pid, 0); }
              catch (error) { if (error.code === 'ESRCH') return; throw error; }
              await new Promise(resolve => setTimeout(resolve, 25));
            }
            throw new Error('Evaluation process group remains alive');
          }
        })();
        return terminated;
      };
      const invoke = (phase, payload, abortSignal) => new Promise((resolve, reject) => {
        if (ended || !child.connected || abortSignal?.aborted) {
          reject(new Error('Evaluation worker unavailable')); return;
        }
        const finish = (error, value) => {
          child.off('message', receive); child.off('exit', exit);
          child.off('error', failed); abortSignal?.removeEventListener('abort', abort);
          if (error) reject(error); else resolve(value);
        };
        const receive = msg => {
          if (msg?.phase !== phase) return;
          if (msg.ok !== true) finish(new Error('Evaluation worker phase failed'));
          else finish(null, msg.value);
        };
        const exit = () => finish(new Error('Evaluation worker exited unexpectedly'));
        const failed = () => finish(new Error('Evaluation worker IPC failed'));
        const abort = () => {
          // Synchronous kill is issued before rejecting the phase.
          try { killGroup(); } catch { /* terminate() independently verifies cleanup */ }
          finish(new Error('Evaluation worker deadline exceeded'));
        };
        child.on('message', receive); child.once('exit', exit); child.once('error', failed);
        abortSignal?.addEventListener('abort', abort, { once: true });
        child.send({ phase, payload }, error => { if (error) finish(new Error('Evaluation worker IPC failed')); });
      });
      active = { terminate, invoke };
      try {
        const expected = await invoke('prepare', { task, repetition, dbPath }, signal);
        if (!expected) { await provider.abort(); return undefined; }
        return {
          isolated: true, target: 'isolated-worker', identity: 'isolated-worker', expected,
          async close(closeSignal) {
            try { if (!ended) await invoke('close', {}, closeSignal); }
            finally { await provider.abort(); }
          },
        };
      } catch (error) { await provider.abort(); throw error; }
    },
    async abort() {
      if (!active) return;
      const current = active;
      await current.terminate();
      if (active === current) active = undefined;
    },
  };
  const adapter = {
    mode,
    async execute({ prompt, caseId, repetition, signal }) {
      if (!active) throw new Error('No active isolated worker');
      return active.invoke('execute', { prompt, caseId, repetition }, signal);
    },
  };
  supervisors.add(adapter);
  return { scenarioProvider: provider, adapter };
}

export function isIsolatedEvaluationAdapter(adapter) { return supervisors.has(adapter); }

if (process.argv[1] && path.resolve(process.argv[1]) === ownFile && process.argv[2] === '--worker') {
  let config, scenario;
  let busy = false;
  process.on('disconnect', () => process.exit(1));
  process.on('message', async msg => {
    const phase = msg?.phase;
    if (busy) { process.exit(1); return; }
    busy = true;
    try {
      let value;
      if (phase === 'prepare') {
        config = (await import(pathToFileURL(process.argv[3]).href)).default;
        if (config?.adapter?.mode !== process.argv[4]) throw new Error('Adapter mode mismatch');
        scenario = await config.scenarioProvider.prepare(msg.payload);
        if (scenario) {
          if (!scenario.isolated || typeof scenario.close !== 'function' || !scenario.target || !scenario.identity || !scenario.expected)
            throw new Error('Invalid isolated scenario');
          if (typeof scenario.target === 'string' && /:3108(?:\/|$)/.test(scenario.target)) throw new Error('Forbidden demonstration target');
          value = scenario.expected;
        } else value = null;
      } else if (phase === 'execute') {
        if (!scenario) throw new Error('Missing scenario');
        value = await config.adapter.execute({ ...msg.payload, target: scenario.target, identity: scenario.identity, context: scenario.context });
        if (Buffer.byteLength(JSON.stringify(value)) > 2 * 1024 * 1024) throw new Error('Oversized observation');
      } else if (phase === 'close') {
        await scenario?.close();
        scenario = undefined;
        value = true;
      } else throw new Error('Unknown phase');
      process.send({ phase, ok: true, value });
    } catch { process.send({ phase, ok: false }); }
    finally { busy = false; }
  });
}
