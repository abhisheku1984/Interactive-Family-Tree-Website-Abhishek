/**
 * Shared client state: the current access tier, CSRF token and site metadata.
 * Server responses are the source of truth; this only mirrors them.
 */
import { api, setCsrfToken, setSessionToken, restoreSessionToken } from './api.js';
import { setSiteName, effectiveSiteName } from './ui.js';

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
  const hadToken = Boolean(restoreSessionToken());
  try {
    const session = await api.session();
    state.tier = session.tier || 'public';
    state.role = session.role || null;
    state.csrfToken = session.csrfToken || null;
    state.capabilities = session.capabilities || state.capabilities;
    setCsrfToken(state.csrfToken);
    // A stored token the server no longer accepts is worse than none.
    if (hadToken && session.tier === 'public') setSessionToken(null);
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
  if (payload.sessionToken) setSessionToken(payload.sessionToken);
  if (state.tier === 'public') setSessionToken(null);
  emit();
}

export function rememberMeta(meta) {
  if (!meta) return;
  state.meta = meta;
  const banner = document.getElementById('storage-note');
  if (banner) {
    if (meta.isLocalStore) {
      banner.hidden = false;
      banner.textContent = '';
      const wrap = document.createElement('div');
      wrap.className = 'container';
      const strong = document.createElement('strong');
      strong.textContent = 'Family archive.';
      const span = document.createElement('span');
      span.textContent =
        'Records are kept on this server and updated from the site — anyone with the family access code can correct or add details.';
      wrap.append(strong, span);
      banner.append(wrap);
    } else {
      banner.hidden = true;
    }
  }

  const name = effectiveSiteName(meta.site?.name);
  if (name) setSiteName(name);

  // Let the shell re-render the header/footer now that the site name is known.
  document.dispatchEvent(new CustomEvent('meta:updated'));
}

export function tierLabel(tier) {
  return tier === 'admin' ? 'Administrator' : tier === 'family' ? 'Family member' : 'Visitor';
}
