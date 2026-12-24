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

  let response;
  try {
    response = await fetch(path, init);
  } catch (networkError) {
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.', networkError);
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

  adminBackupStatus: () => request('/api/admin/backup/status'),
  adminBackupGithub: () => request('/api/admin/backup/github', { method: 'POST' }),
};
