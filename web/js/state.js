/**
 * Shared client state: the current access tier, CSRF token and site metadata.
 * Server responses are the source of truth; this only mirrors them.
 */
import { api, setCsrfToken } from './api.js';

const listeners = new Set();

export const state = {
  tier: 'public',
  role: null,
  csrfToken: null,
  capabilities: { familyAccessConfigured: false, adminConfigured: false },
  meta: null,
};

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener(state);
}

export async function loadSession() {
  try {
    const session = await api.session();
    state.tier = session.tier || 'public';
    state.role = session.role || null;
    state.csrfToken = session.csrfToken || null;
    state.capabilities = session.capabilities || state.capabilities;
    setCsrfToken(state.csrfToken);
    emit();
  } catch {
    // Not fatal: the site still works at the public tier.
    state.tier = 'public';
    emit();
  }
  return state;
}

export function applySession(payload) {
  state.tier = payload.tier || 'public';
  state.role = payload.role || null;
  state.csrfToken = payload.csrfToken || null;
  setCsrfToken(state.csrfToken);
  emit();
}

export function rememberMeta(meta) {
  if (!meta) return;
  state.meta = meta;
  const banner = document.getElementById('sample-banner');
  if (!banner) return;

  if (meta.isSampleData) {
    banner.hidden = false;
    banner.textContent = '';
    const wrap = document.createElement('div');
    wrap.className = 'container';
    const strong = document.createElement('strong');
    strong.textContent = 'Sample data.';
    const span = document.createElement('span');
    span.textContent =
      'This deployment is running the development emulator, not your Google Sheet. Set SHEETS_MODE=service-account and SPREADSHEET_ID to load real records.';
    wrap.append(strong, span);
    banner.append(wrap);
  } else {
    banner.hidden = true;
  }

  if (meta.site?.name) {
    document.title = document.title.replace(/^.*?·/, `${meta.site.name} ·`);
  }

  // Let the shell re-render the header/footer now that the site name is known.
  document.dispatchEvent(new CustomEvent('meta:updated'));
}

export function tierLabel(tier) {
  return tier === 'admin' ? 'Administrator' : tier === 'family' ? 'Family member' : 'Visitor';
}
