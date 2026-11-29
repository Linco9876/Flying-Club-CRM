import { claimAutomaticReload, isModuleLoadError, RECOVERY_STORAGE_KEY } from '../utils/loadRecovery';

let edited = false;
let installed = false;
let recovering: Promise<RecoveryResult> | null = null;
export type RecoveryResult = 'reloading' | 'unsaved' | 'offline' | 'unavailable' | 'already-tried' | 'not-update';

/** Track only the presence of edits, never the values (including passwords/files). */
export function installDraftRefreshProtection() {
  if (installed) return;
  installed = true;
  const mark = (event: Event) => {
    const element = event.target;
    if (element instanceof Element && (element.matches('input, textarea, select') || element.closest('[contenteditable="true"]'))) edited = true;
  };
  document.addEventListener('input', mark, true);
  document.addEventListener('change', mark, true);
  // Criteria/grades and other custom controls often change a draft via buttons.
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    if (target?.closest('form, [role="dialog"], [data-active-settings-section]')) edited = true;
  }, true);
}

export function hasUnprotectedEdits() {
  if (edited) return true;
  if (Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]')).some(input => input.files?.length)) return true;
  // Respect existing settings/exam/draft guards without initiating navigation.
  const warning = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(warning);
  return warning.defaultPrevented;
}

export function recoverFromModuleFailure(error: unknown): Promise<RecoveryResult> {
  if (!isModuleLoadError(error)) return Promise.resolve('not-update');
  if (recovering) return recovering;
  recovering = (async (): Promise<RecoveryResult> => {
    if (!navigator.onLine) return 'offline';
    if (hasUnprotectedEdits()) return 'unsaved';
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}version.json`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (!response.ok) return 'unavailable';
      const version = await response.json();
      if (typeof version.buildId !== 'string' || !version.buildId || version.buildId === __PORTAL_BUILD_ID__) return 'not-update';
      // Edits may have started while checking the deployment.
      if (hasUnprotectedEdits()) return 'unsaved';
      if (!claimAutomaticReload(sessionStorage, version.buildId)) return 'already-tried';
      window.location.reload();
      return 'reloading';
    } catch { return 'unavailable'; }
  })().finally(() => { recovering = null; });
  return recovering;
}

export function manuallyReloadPortal() {
  if (hasUnprotectedEdits() && !window.confirm('You may have unsaved changes. Refreshing can discard them. Cancel to return and save your work, or continue to refresh.')) return;
  // A manual attempt must not immediately trigger another automatic reload.
  try { sessionStorage.setItem(RECOVERY_STORAGE_KEY, JSON.stringify({ target: 'manual', at: Date.now() })); } catch { /* Manual navigation remains available. */ }
  window.location.reload();
}
