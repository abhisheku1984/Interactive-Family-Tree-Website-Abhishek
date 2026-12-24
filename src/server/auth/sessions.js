/**
 * Signed, stateless session cookies (HMAC-SHA256).
 *
 * Payload: { role, exp, csrf, iat }. Nothing sensitive is stored in the cookie;
 * it only proves the holder authenticated for a given role until `exp`.
 */
import crypto from 'node:crypto';
import { AppError } from '../lib/errors.js';

const ROLES = new Set(['admin', 'family']);

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function sign(payloadB64, secret) {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function createSession(role, { secret, ttlHours }) {
  if (!ROLES.has(role)) throw new AppError(500, 'session_role', `Unsupported role "${role}"`);
  const issuedAt = Date.now();
  const payload = {
    role,
    iat: issuedAt,
    exp: issuedAt + ttlHours * 3600 * 1000,
    csrf: crypto.randomBytes(18).toString('base64url'),
  };
  const payloadB64 = b64url(JSON.stringify(payload));
  return { token: `${payloadB64}.${sign(payloadB64, secret)}`, payload };
}

export function verifySession(token, { secret }) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadB64, signature] = token.split('.');
  if (!payloadB64 || !signature) return null;

  const expected = sign(payloadB64, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload || !ROLES.has(payload.role)) return null;
  if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
  return payload;
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Decide cookie attributes for one request.
 *
 * Browsers refuse `SameSite=None` without `Secure`, and they drop `SameSite=Strict`
 * cookies entirely when the page is embedded in another site (which is exactly
 * how hosted preview panes work). 'auto' therefore means: over HTTPS use
 * None+Secure so an embedded session survives; over plain HTTP use Lax.
 */
export function resolveCookiePolicy({ configured = 'auto', isSecureRequest = false, forceSecure = false } = {}) {
  const secure = forceSecure || isSecureRequest;
  let sameSite;
  if (configured === 'auto') {
    sameSite = secure ? 'None' : 'Lax';
  } else {
    sameSite = configured[0].toUpperCase() + configured.slice(1).toLowerCase();
  }
  // A None cookie without Secure is rejected outright; degrade instead.
  if (sameSite === 'None' && !secure) sameSite = 'Lax';
  return { secure, sameSite };
}

export function serializeCookie(name, value, { maxAgeSeconds, secure, sameSite = 'Lax', path = '/' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `HttpOnly`, `SameSite=${sameSite}`];
  if (typeof maxAgeSeconds === 'number') parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie(name, { secure, sameSite = 'Lax', path = '/' } = {}) {
  return serializeCookie(name, '', { maxAgeSeconds: 0, secure, sameSite, path });
}
