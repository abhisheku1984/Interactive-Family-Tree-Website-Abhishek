/**
 * Thin fetch wrapper. Every call surfaces a typed error so pages can show a
 * useful message instead of a blank panel.
 */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let csrfToken = null;
let sessionToken = null;

const TOKEN_KEY = 'ft_session_token';

/**
 * Sessions normally travel in an HttpOnly cookie. When the site is embedded in
 * another site (preview panes) browsers may refuse that cookie altogether, so
 * the token returned by a successful sign-in is also kept in memory — and in
 * sessionStorage, best effort — and sent back as a header.
 */
export function setSessionToken(token) {
  sessionToken = token || null;
  try {
    if (sessionToken) window.sessionStorage.setItem(TOKEN_KEY, sessionToken);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage can be blocked in an embedded context; memory still works.
  }
}

export function getSessionToken() {
  return sessionToken;
}

export function restoreSessionToken() {
  if (sessionToken) return sessionToken;
  try {
    sessionToken = window.sessionStorage.getItem(TOKEN_KEY) || null;
  } catch {
    sessionToken = null;
  }
  return sessionToken;
}

export function setCsrfToken(token) {
  csrfToken = token || null;
}

export function getCsrfToken() {
  return csrfToken;
}

/**
 * A server that is restarting (a deploy, a laptop waking up, the preview pane
 * reconnecting) drops connections for a moment. Reading the same page again a
 * heartbeat later almost always works, so reads are retried before the visitor
 * is told the archive is unreachable. Writes are never retried — sending a
 * contribution twice would create two records.
 */
const RETRY_DELAYS = [300, 900, 1800];
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const TIMEOUT_MS = 15000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(path, { method = 'GET', body, headers = {} } = {}) {
  const init = {
    method,
    credentials: 'same-origin',
    headers: { accept: 'application/json', ...headers },
  };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (csrfToken && method !== 'GET') {
    init.headers['x-csrf-token'] = csrfToken;
  }
  if (sessionToken) {
    init.headers['x-session-token'] = sessionToken;
  }

  const retryable = method === 'GET';
  let response;
  for (let attempt = 0; ; attempt += 1) {
    const wait = RETRY_DELAYS[attempt];
    // A request that never answers would hang the page, so give it a deadline.
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
    try {
      response = await fetch(path, controller ? { ...init, signal: controller.signal } : init);
    } catch (networkError) {
      if (retryable && wait !== undefined) {
        await pause(wait);
        continue;
      }
      throw new ApiError(0, 'network_error', 'Could not reach the server. It may be starting up — try again in a moment.', networkError);
    } finally {
      if (timer) clearTimeout(timer);
    }

    // A gateway in front of a restarting server answers 502/503/504.
    if (retryable && RETRYABLE_STATUS.has(response.status) && wait !== undefined) {
      await pause(wait);
      continue;
    }
    break;
  }

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    const error = payload?.error || {};
    throw new ApiError(response.status, error.code || 'http_error', error.message || `Request failed (${response.status}).`, error.details);
  }
  return payload;
}

const qs = (params) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

export const api = {
  session: () => request('/api/auth/session'),
  unlockFamily: (code) => request('/api/auth/family', { method: 'POST', body: { code } }),
  loginAdmin: (password) => request('/api/auth/admin', { method: 'POST', body: { password } }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  overview: () => request('/api/overview'),
  content: () => request('/api/content'),
  media: () => request('/api/media'),
  tree: (params) => request(`/api/tree${qs(params)}`),
  members: (params) => request(`/api/members${qs(params)}`),
  person: (personId) => request(`/api/person/${encodeURIComponent(personId)}`),
  history: () => request('/api/history'),
  revision: () => request('/api/revision'),

  contributeCapabilities: () => request('/api/contribute/capabilities'),
  contribute: (payload) => request('/api/contribute', { method: 'POST', body: payload }),

  adminOverview: () => request('/api/admin/overview'),
  adminSync: () => request('/api/admin/sync', { method: 'POST' }),
  adminUpdate: (personId, patch) => request(`/api/admin/person/${encodeURIComponent(personId)}`, { method: 'PATCH', body: { patch } }),
  adminVerify: (personId, status) => request(`/api/admin/person/${encodeURIComponent(personId)}/verify`, { method: 'POST', body: { status } }),
  adminMerge: (primaryId, duplicateId) => request('/api/admin/merge', { method: 'POST', body: { primaryId, duplicateId } }),
  adminAssignIds: () => request('/api/admin/assign-ids', { method: 'POST' }),
  adminTreeOrder(entries) {
    return request('/api/admin/tree/order', { method: 'POST', body: { entries } });
  },

  adminImport: (archive) => request('/api/admin/import', { method: 'POST', body: { archive } }),

  adminPending: () => request('/api/admin/pending'),
  adminApprovePending: (id) => request(`/api/admin/pending/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} }),
  adminDiscardPending: (id) => request(`/api/admin/pending/${encodeURIComponent(id)}/discard`, { method: 'POST', body: {} }),

  adminAddMedia: (payload) => request('/api/admin/media', { method: 'POST', body: payload }),
  adminRemoveMedia: (id) => request(`/api/admin/media/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  adminBackupStatus: () => request('/api/admin/backup/status'),
  adminSupabaseCheck: () => request('/api/admin/supabase-check'),
  adminContent: () => request('/api/admin/content'),
  adminSaveContent: (values) => request('/api/admin/content', { method: 'PUT', body: { values } }),
  adminBackupGithub: () => request('/api/admin/backup/github', { method: 'POST' }),
};
