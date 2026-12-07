type ThemeMode = 'light' | 'dark';
type ThemePreference = ThemeMode | 'system';
type ThemePayload =
  | ThemePreference
  | {
      mode?: ThemePreference;
      backgroundColor?: string;
      textColor?: string;
    };

const WORKBENCH_ORIGINS = new Set(['https://app.workbench.aos.work']);

function trustedParentOrigin(): string | null {
  if (window.parent === window) return null;
  try {
    const origin = window.parent.location.origin;
    if (origin === window.location.origin) return origin;
  } catch {
    // Cross-origin parent
  }
  try {
    const origin = new URL(document.referrer).origin;
    return WORKBENCH_ORIGINS.has(origin) || origin === window.location.origin
      ? origin
      : null;
  } catch {
    return null;
  }
}

export function initializeWorkbenchTheme() {
  const root = document.documentElement;
  const preference = window.matchMedia('(prefers-color-scheme: dark)');
  const systemMode = (): ThemeMode => (preference.matches ? 'dark' : 'light');
  let hostTheme: ThemePayload | undefined = (
    window as unknown as { __PLATFORM_CONTEXT__?: { theme?: ThemePayload } }
  ).__PLATFORM_CONTEXT__?.theme;

  function applyTheme() {
    const details = typeof hostTheme === 'string' ? { mode: hostTheme } : hostTheme;
    const mode =
      details?.mode === 'dark' || details?.mode === 'light'
        ? details.mode
        : systemMode();
    root.dataset.theme = mode;
    root.classList.toggle('dark', mode === 'dark');
    root.style.colorScheme = mode;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', mode === 'dark' ? '#191919' : '#ffffff');
  }

  applyTheme();
  preference.addEventListener('change', applyTheme);

  const origin = trustedParentOrigin();
  if (!origin) return;

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== origin) return;
    if (
      event.data?.type !== 'workbench:theme' &&
      event.data?.type !== 'workbench-theme-mode-change'
    ) {
      return;
    }
    const next =
      event.data.type === 'workbench-theme-mode-change'
        ? event.data.mode
        : event.data.theme;
    if (
      next !== 'light' &&
      next !== 'dark' &&
      next !== 'system' &&
      (typeof next !== 'object' || next === null || Array.isArray(next))
    ) {
      return;
    }
    hostTheme = next as ThemePayload;
    applyTheme();
  });
  window.parent.postMessage({ type: 'oa:theme-request' }, origin);
}
