/**
 * Session cookie policy.
 *
 * The archive is often embedded in another site (a preview pane, an internal
 * portal). Browsers drop SameSite=Strict cookies in that context, which made
 * sign-in look successful while every request stayed anonymous.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCookiePolicy, serializeCookie } from '../src/server/auth/sessions.js';

test('auto over HTTPS uses SameSite=None + Secure so an embedded session survives', () => {
  const policy = resolveCookiePolicy({ configured: 'auto', isSecureRequest: true });
  assert.deepEqual(policy, { secure: true, sameSite: 'None' });
});

test('auto over plain HTTP downgrades to Lax', () => {
  const policy = resolveCookiePolicy({ configured: 'auto', isSecureRequest: false });
  assert.deepEqual(policy, { secure: false, sameSite: 'Lax' });
});

test('an explicit None without Secure is never emitted', () => {
  // Browsers reject "SameSite=None" without "Secure" entirely.
  const policy = resolveCookiePolicy({ configured: 'none', isSecureRequest: false });
  assert.equal(policy.sameSite, 'Lax');

  const serialized = serializeCookie('ft_session', 'abc', policy);
  assert.ok(!/SameSite=None/.test(serialized));
});

test('explicit strict and lax are honoured', () => {
  assert.equal(resolveCookiePolicy({ configured: 'strict', isSecureRequest: true }).sameSite, 'Strict');
  assert.equal(resolveCookiePolicy({ configured: 'lax', isSecureRequest: true }).sameSite, 'Lax');
});

test('forceSecure wins over the request scheme', () => {
  const policy = resolveCookiePolicy({ configured: 'auto', isSecureRequest: false, forceSecure: true });
  assert.equal(policy.secure, true);
  assert.equal(policy.sameSite, 'None');
});

test('the serialized cookie always carries the protective attributes', () => {
  const serialized = serializeCookie('ft_session', 'a.b', { maxAgeSeconds: 60, secure: true, sameSite: 'None' });
  assert.match(serialized, /HttpOnly/);
  assert.match(serialized, /SameSite=None/);
  assert.match(serialized, /Secure/);
  assert.match(serialized, /Path=\//);
  assert.match(serialized, /Max-Age=60/);
});
