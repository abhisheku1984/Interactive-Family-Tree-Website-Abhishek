/**
 * A stand-in for PostgREST and the handful of endpoints this app uses.
 *
 * Lives here rather than in a test file because two suites need it: the adapter
 * on its own, and the whole site running on Supabase.
 */
import http from 'node:http';

/** The key the fake accepts; the suites build their adapter with the same one. */
export const FAKE_SERVICE_KEY = 'service-role-key-that-must-never-leak-into-a-message';

function createFakeSupabase({ serviceKey = FAKE_SERVICE_KEY } = {}) {
  const state = {
    serviceKey,
    people: [],
    relationships: [],
    nextId: { people: 2, relationships: 2 },
    media_items: [],
    site_content: [],
    objects: new Map(), // storage path -> { body, contentType }
    calls: [],
    mode: 'ok', // ok | paused | unauthorised | forbidden | missing-table | no-bucket
    rejectUpdates: false,
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    // Bytes, not a string: an uploaded photograph must survive the round trip
    // exactly as it was sent, or this stand-in would hide a real corruption bug.
    const chunks = [];
    req.on('data', (chunk) => {
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const body = raw.toString('utf8');
      state.calls.push({ method: req.method, path: url.pathname, query: url.searchParams.toString(), body, bytes: raw.length });

      if (state.mode === 'paused') return send(540, { message: 'Project is paused' });
      if (state.mode === 'unauthorised') return send(401, { message: 'Invalid API key' });
      if (req.headers.apikey !== state.serviceKey) {
        return send(401, { message: 'Missing or invalid apikey' });
      }
      // The real gateway parses a bearer token as a JWT. A new opaque
      // `sb_secret_…` key is not a JWT, so sending one there is a 401 — the exact
      // failure this stand-in exists to catch.
      const bearer = String(req.headers.authorization || '');
      if (bearer.startsWith('Bearer ') && state.serviceKey.startsWith('sb_')) {
        return send(401, { message: 'Invalid JWT' });
      }
      if (state.mode === 'missing-table') return send(404, { message: 'relation does not exist' });
      if (state.mode === 'forbidden') {
        return send(403, { code: '42501', message: 'permission denied for table people', hint: null });
      }

      // Storage listing: POST /storage/v1/object/list/<bucket>
      if (url.pathname.startsWith('/storage/v1/object/list/')) {
        if (state.mode === 'no-bucket') return send(404, { message: 'Bucket not found' });
        const bucket = url.pathname.split('/').pop();
        if (bucket !== 'family-media') return send(404, { message: 'Bucket not found' });
        return send(200, []);
      }

      // Storage: /storage/v1/object/<bucket>/<name>
      if (url.pathname.startsWith('/storage/v1/object/')) {
        if (state.mode === 'no-bucket') return send(404, { message: 'Bucket not found' });
        const [, , , , bucket, ...rest] = url.pathname.split('/');
        const name = rest.join('/');
        if (bucket !== 'family-media') return send(404, { message: 'Bucket not found' });

        if (req.method === 'POST') {
          state.objects.set(name, { body: raw, contentType: req.headers['content-type'] });
          return send(200, { Key: `family-media/${name}` });
        }
        if (req.method === 'GET') {
          const object = state.objects.get(name);
          if (!object) return send(404, { message: 'Object not found' });
          res.writeHead(200, { 'content-type': object.contentType || 'application/octet-stream' });
          return res.end(object.body);
        }
        if (req.method === 'DELETE') {
          state.objects.delete(name);
          return send(200, { message: 'removed' });
        }
        return send(405, { message: 'method not allowed' });
      }

      const table = url.pathname.startsWith('/rest/v1/people')
        ? 'people'
        : url.pathname.startsWith('/rest/v1/relationships')
          ? 'relationships'
          : url.pathname.startsWith('/rest/v1/media_items')
            ? 'media_items'
            : url.pathname.startsWith('/rest/v1/site_content')
              ? 'site_content'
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
        // PostgREST accepts one object or an array of them; the album sends one.
        const payload = JSON.parse(body);
        const rows = Array.isArray(payload) ? payload : [payload];

        // site_content is keyed by `key`: with ?on_conflict=key and
        // resolution=merge-duplicates, saving twice edits one row.
        if (table === 'site_content') {
          const upsert = url.searchParams.get('on_conflict') === 'key' && /merge-duplicates/.test(String(req.headers.prefer || ''));
          for (const row of rows) {
            const existing = state.site_content.find((item) => item.key === row.key);
            if (existing && upsert) Object.assign(existing, row);
            else state.site_content.push({ ...row });
          }
          return send(201, []);
        }

        const inserted = rows.map((row) => {
          // media_items carries its own text id; the person tables get a sequence.
          const record = table === 'media_items' ? { ...row } : { id: state.nextId[table]++, ...row };
          state[table].push(record);
          return table === 'media_items' ? record : { id: record.id };
        });
        return send(201, inserted);
      }

      if (req.method === 'DELETE') {
        const id = (url.searchParams.get('id') || '').replace('eq.', '');
        const before = state[table].length;
        state[table] = state[table].filter((row) => String(row.id) !== id);
        return send(200, before === state[table].length ? [] : [{ id }]);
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
