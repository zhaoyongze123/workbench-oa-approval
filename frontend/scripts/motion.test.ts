import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOTION_DURATION,
  MOTION_ICON_SPRING,
  MOTION_MORPH_TRANSITION,
  MOTION_STAGGER,
  TOP_LOADER_DELAY_MS,
  TRANSIENT_FEEDBACK_MS,
  clampMotionDuration,
  formatAnimatedNumber,
  getSlideDirectionOffset,
  getStaggerDelay,
  getTopLoaderTransition,
  resolveTransientFeedbackMs,
  shouldIgnoreShortcutTarget,
} from '../src/lib/motion.ts';

test('routine interaction motion tokens stay within enterprise latency budgets', () => {
  assert.ok(MOTION_DURATION.instant <= 0.12);
  assert.ok(MOTION_DURATION.fast <= 0.2);
  assert.ok(MOTION_DURATION.normal <= 0.26);
  assert.ok(MOTION_DURATION.moderate <= 0.35);
  assert.ok(MOTION_STAGGER.maxDelayMs <= 250);
  assert.ok(TOP_LOADER_DELAY_MS >= 100 && TOP_LOADER_DELAY_MS <= 250);
});

test('semantic icon spring and morph tokens are tuned for crisp micro-interactions', () => {
  assert.equal(MOTION_ICON_SPRING.mechanical.type, 'spring');
  assert.ok(MOTION_ICON_SPRING.mechanical.stiffness >= 350);
  assert.equal(MOTION_ICON_SPRING.bouncy.type, 'spring');
  assert.ok(MOTION_ICON_SPRING.bouncy.damping < MOTION_ICON_SPRING.mechanical.damping);
  assert.ok(MOTION_ICON_SPRING.strokeDraw.duration <= 0.32);
  assert.ok(MOTION_MORPH_TRANSITION.duration <= 0.22);
  assert.ok(TRANSIENT_FEEDBACK_MS >= 1200 && TRANSIENT_FEEDBACK_MS <= 2400);
});

test('resolveTransientFeedbackMs falls back safely and enforces minimum floor', () => {
  assert.equal(resolveTransientFeedbackMs(), TRANSIENT_FEEDBACK_MS);
  assert.equal(resolveTransientFeedbackMs(undefined), TRANSIENT_FEEDBACK_MS);
  assert.equal(resolveTransientFeedbackMs(200), 600);
  assert.equal(resolveTransientFeedbackMs(2000), 2000);
  assert.equal(resolveTransientFeedbackMs(Number.NaN), TRANSIENT_FEEDBACK_MS);
});

test('getStaggerDelay scales linearly and caps at maxDelayMs', () => {
  assert.equal(getStaggerDelay(0, 30, 150), 0);
  assert.equal(getStaggerDelay(2, 30, 150), 0.06);
  assert.equal(getStaggerDelay(10, 30, 150), 0.15);
  assert.equal(getStaggerDelay(-3, 30, 150), 0);
});

test('clampMotionDuration zeroes animations under prefers-reduced-motion', () => {
  assert.equal(clampMotionDuration(0.22, true), 0);
  assert.equal(clampMotionDuration(0.22, false), 0.22);
  assert.equal(clampMotionDuration(-1, false), 0);
});

test('getSlideDirectionOffset maps Radix placement sides to directional offsets', () => {
  assert.deepEqual(getSlideDirectionOffset('bottom', 4), { x: 0, y: -4 });
  assert.deepEqual(getSlideDirectionOffset('top', 4), { x: 0, y: 4 });
  assert.deepEqual(getSlideDirectionOffset('right', 4), { x: -4, y: 0 });
  assert.deepEqual(getSlideDirectionOffset('left', 4), { x: 4, y: 0 });
});

test('formatAnimatedNumber rounds integers and formats decimals cleanly', () => {
  assert.equal(formatAnimatedNumber(42.6, 0), '43');
  assert.equal(formatAnimatedNumber(87.456, 1, '%'), '87.5%');
  assert.equal(formatAnimatedNumber(12.0, 1, ' h'), '12 h');
  assert.equal(formatAnimatedNumber(Number.NaN, 0), '0');
});

test('shouldIgnoreShortcutTarget protects editable inputs and contentEditable regions', () => {
  assert.equal(shouldIgnoreShortcutTarget('INPUT', false), true);
  assert.equal(shouldIgnoreShortcutTarget('textarea', false), true);
  assert.equal(shouldIgnoreShortcutTarget('SELECT', false), true);
  assert.equal(shouldIgnoreShortcutTarget('DIV', true), true);
  assert.equal(shouldIgnoreShortcutTarget('BODY', false), false);
  assert.equal(shouldIgnoreShortcutTarget('BUTTON', false), false);
  assert.equal(shouldIgnoreShortcutTarget(null, false), false);
});

test('top loader completes, skips short requests and resumes interrupted completion', () => {
  assert.deepEqual(getTopLoaderTransition('idle', true), { phase: 'loading', delayMs: 150 });
  assert.equal(getTopLoaderTransition('idle', false), null);
  assert.equal(getTopLoaderTransition('loading', true), null);
  assert.deepEqual(getTopLoaderTransition('loading', false), { phase: 'completing', delayMs: 0 });
  assert.deepEqual(getTopLoaderTransition('completing', false), { phase: 'idle', delayMs: 220 });
  assert.deepEqual(getTopLoaderTransition('completing', true), { phase: 'loading', delayMs: 0 });
});
