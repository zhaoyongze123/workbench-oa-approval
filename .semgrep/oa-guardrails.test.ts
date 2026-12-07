// Native Semgrep rule self-test (executed in CI via `semgrep --test`)
declare const sqlite: { transaction: (fn: () => void) => () => void };
declare class Engine {
  constructor(opts: unknown);
}

export function testAsyncTx() {
  // ruleid: oa-no-async-in-sqlite-transaction
  sqlite.transaction(async () => {
    await Promise.resolve();
  });

  // ok: oa-no-async-in-sqlite-transaction
  sqlite.transaction(() => {
    return 1;
  });
}

export function testRawEngine() {
  // ruleid: oa-no-raw-bpmn-engine-outside-adapter
  new Engine({});
}

export function testDynamicEval() {
  // ruleid: oa-no-eval-or-function-ctor
  eval('1 + 1');

  // ruleid: oa-no-eval-or-function-ctor
  new Function('return 1');
}
