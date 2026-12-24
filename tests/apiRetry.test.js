/**
 * A restarting server drops connections for a moment. Reading a page again a
 * heartbeat later nearly always works, so reads retry themselves — but a
 * contribution must never be sent twice, or the archive gains a duplicate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { api, ApiError } from '../web/js/api.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Run the retry pauses immediately; the real delays would slow the suite. */
function withInstantTimers() {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, _ms, ...args) => real(fn, 0, ...args);
  return () => {
    globalThis.setTimeout = real;
  };
}

function stubFetch(handler) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ path: String(input), method: init.method || 'GET' });
    return handler(calls.length, input, init);
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('a dropped connection is retried, so a restarting server does not empty the page', async () => {
  const stopTimers = withInstantTimers();
  const fetchStub = stubFetch((attempt) => {
    if (attempt === 1) throw new TypeError('Failed to fetch');
    return json({ ok: true, people: 20 });
  });
  try {
    const data = await api.overview();
    assert.equal(data.people, 20);
    assert.equal(fetchStub.calls.length, 2, 'the read was tried twice');
  } finally {
    fetchStub.restore();
    stopTimers();
  }
});

test('a gateway 503 while the server boots is retried too', async () => {
  const stopTimers = withInstantTimers();
  const fetchStub = stubFetch((attempt) =>
    attempt === 1 ? new Response('<html>Bad gateway</html>', { status: 503 }) : json({ ok: true })
  );
  try {
    const data = await api.revision();
    assert.deepEqual(data, { ok: true });
    assert.equal(fetchStub.calls.length, 2);
  } finally {
    fetchStub.restore();
    stopTimers();
  }
});

test('a contribution is never sent twice', async () => {
  const stopTimers = withInstantTimers();
  const fetchStub = stubFetch(() => {
    throw new TypeError('Failed to fetch');
  });
  try {
    await assert.rejects(() => api.contribute({ kind: 'create', fields: { fullName: 'Kamla Devi' } }), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, 'network_error');
      assert.equal(error.status, 0);
      assert.match(error.message, /starting up/i);
      return true;
    });
    assert.equal(fetchStub.calls.length, 1, 'a write is attempted exactly once');
  } finally {
    fetchStub.restore();
    stopTimers();
  }
});

test('when the server really is unreachable the visitor is told, not left waiting', async () => {
  const stopTimers = withInstantTimers();
  const fetchStub = stubFetch(() => {
    throw new TypeError('Failed to fetch');
  });
  try {
    await assert.rejects(() => api.tree(), (error) => {
      assert.equal(error.code, 'network_error');
      assert.match(error.message, /Could not reach the server/i);
      return true;
    });
    assert.equal(fetchStub.calls.length, 4, 'the first try plus three retries');
  } finally {
    fetchStub.restore();
    stopTimers();
  }
});
