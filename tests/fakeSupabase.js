/**
 * A stand-in for PostgREST and the handful of endpoints this app uses.
 *
 * Lives here rather than in a test file because two suites need it: the adapter
 * on its own, and the whole site running on Supabase.
 */
import http from 'node:http';

/** The key the fake accepts; the suites build their adapter with the same one. */
export const FAKE_SERVICE_KEY = 'service-role-key-that-must-never-leak-into-a-message';

function createFakeSupabase() {
  const state = {
    people: [],
    relationships: [],
    nextId: { people: 2, relationships: 2 },
    calls: [],
    mode: 'ok', // ok | paused | unauthorised | missing-table
    rejectUpdates: false,
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      state.calls.push({ method: req.method, path: url.pathname, query: url.searchParams.toString(), body });

      if (state.mode === 'paused') return send(540, { message: 'Project is paused' });
      if (state.mode === 'unauthorised') return send(401, { message: 'Invalid API key' });
      if (req.headers.apikey !== FAKE_SERVICE_KEY || req.headers.authorization !== `Bearer ${FAKE_SERVICE_KEY}`) {
        return send(401, { message: 'Missing or invalid apikey' });
      }
      if (state.mode === 'missing-table') return send(404, { message: 'relation does not exist' });

      const table = url.pathname.startsWith('/rest/v1/people')
        ? 'people'
        : url.pathname.startsWith('/rest/v1/relationships')
          ? 'relationships'
          : null;

      if (url.pathname === '/rest/v1/rpc/replace_archive' && req.method === 'POST') {
        const payload = JSON.parse(body);
        if (!Array.isArray(payload.p_rows) || !payload.p_rows.length) {
          return send(400, { message: 'An archive with no people in it is refused.' });
        }
        state.people = payload.p_rows.map((row) => ({ ...row, id: state.nextId.people++ }));
        state.relationships = (payload.r_rows || []).map((row) => ({ ...row, id: state.nextId.relationships++ }));
        return send(200, { people: state.people.length, relationships: state.relationships.length });
      }

      if (!table) return send(404, { message: 'no such route' });

      if (req.method === 'GET') return send(200, state[table]);

      if (req.method === 'POST') {
        const rows = JSON.parse(body);
        const inserted = rows.map((row) => {
          const record = { id: state.nextId[table]++, ...row };
          state[table].push(record);
          return { id: record.id };
        });
        return send(201, inserted);
      }

      if (req.method === 'PATCH') {
        const id = Number((url.searchParams.get('id') || '').replace('eq.', ''));
        const patch = JSON.parse(body);
        const record = state[table].find((row) => row.id === id);
        if (!record || state.rejectUpdates) return send(200, []);
        Object.assign(record, patch);
        return send(200, [{ id }]);
      }

      return send(405, { message: 'method not allowed' });
    });
  });

  return {
    state,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return `http://127.0.0.1:${server.address().port}`;
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export { createFakeSupabase };
