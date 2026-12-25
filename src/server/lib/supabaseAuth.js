/**
 * How to authenticate a server-side Supabase call.
 *
 * Supabase now issues two shapes of key, and they travel differently:
 *
 *   - **Legacy `service_role`** — a JWT starting `eyJ…`. Send it on `apikey` *and*
 *     on `Authorization: Bearer`, because PostgREST reads the role out of it.
 *   - **New secret key** — an opaque `sb_secret_…` string. Send it on `apikey`
 *     only. The gateway translates it into an internal JWT; if the same string
 *     also arrives as a bearer token, the platform tries to parse it as a JWT and
 *     answers `401 Invalid JWT`.
 *
 * That second rule is not obvious, and getting it wrong looks exactly like a
 * wrong key: the site says "Supabase rejected the key" while the key is perfect.
 * Choosing by the shape of the key is the only way to be right for both.
 */

/** True when the key is a legacy JWT rather than a new opaque key. */
export function looksLikeJwt(key) {
  return String(key || '').trim().startsWith('eyJ');
}

/**
 * Headers for PostgREST and Storage.
 *
 * The key is trimmed: a pasted value that picked up a newline or a space would
 * otherwise be sent literally and rejected.
 */
export function serviceRoleHeaders(key, extra = {}) {
  const trimmed = String(key || '').trim();
  const headers = { apikey: trimmed, ...extra };
  // Only a JWT may travel as a bearer token; an opaque key must not.
  if (looksLikeJwt(trimmed)) headers.authorization = `Bearer ${trimmed}`;
  return headers;
}
