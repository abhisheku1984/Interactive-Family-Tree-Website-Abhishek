/**
 * "Why won't the site talk to Supabase?" — answered by trying it, not guessing.
 *
 * The site has one error for a whole family of refusals, and a person staring at
 * it cannot tell a wrong key from a table that was never created. Worse, both
 * tables are read in parallel, so the screen names whichever request failed
 * first: an error about the relationships table can appear while the people
 * table is just as broken.
 *
 * So this module asks the project directly, one endpoint at a time, and reports
 * what came back in words an administrator can act on. It is administrator-only
 * and it never returns, logs or echoes the key — only its shape and length, which
 * is enough to spot a publishable key where a secret one belongs.
 */
import { serviceRoleHeaders, looksLikeJwt } from './lib/supabaseAuth.js';

const TIMEOUT_MS = 15_000;

/** The project reference, which is the bit of the URL a guide can ask you to read. */
export function projectRefOf(url) {
  try {
    const { hostname } = new URL(url);
    const [ref] = hostname.split('.');
    return ref || '';
  } catch {
    return '';
  }
}

/**
 * What kind of key this is, from its shape alone. The value never leaves this
 * function: only these words and a character count are returned.
 */
export function describeKey(key) {
  const value = String(key || '').trim();
  if (!value) return { shape: 'missing', length: 0, usable: false };
  if (value.startsWith('sb_secret_')) return { shape: 'secret', length: value.length, usable: true };
  if (value.startsWith('sb_publishable_')) return { shape: 'publishable', length: value.length, usable: false };
  if (looksLikeJwt(value)) return { shape: 'legacy-jwt', length: value.length, usable: true };
  if (value.startsWith('sb_')) return { shape: 'unknown-sb', length: value.length, usable: false };
  return { shape: 'unknown', length: value.length, usable: false };
}

/** Supabase's own words, reduced to the parts that mean something to a person. */
async function readBody(response) {
  try {
    const text = (await response.text()).slice(0, 600);
    if (!text) return { message: '', code: '', hint: '' };
    const parsed = JSON.parse(text);
    return {
      message: String(parsed.message || parsed.error_description || parsed.error || '').slice(0, 300),
      code: String(parsed.code || ''),
      hint: String(parsed.hint || '').slice(0, 300),
    };
  } catch {
    return { message: '', code: '', hint: '' };
  }
}

function verdictFor({ status, body }) {
  const text = `${body.message} ${body.hint}`.toLowerCase();
  if (status === 0) return 'unreachable';
  if (status === 540 || text.includes('paused')) return 'paused';
  if (status === 401) return 'key-refused';
  if (status === 403 || body.code === '42501' || text.includes('permission denied')) return 'permission-denied';
  if (status === 404 || text.includes('does not exist') || text.includes('schema cache')) return 'missing-table';
  if (status >= 500) return 'server-error';
  return 'unknown';
}

const ADVICE = {
  unreachable:
    'The server could not reach Supabase at all. Check SUPABASE_URL starts with https:// and has no path after .supabase.co, then redeploy.',
  paused:
    'The project is paused — the free plan pauses a project after about a week without use. Open the Supabase dashboard and click Restore. Nothing has been lost.',
  'key-refused':
    'Supabase refused the key. Copy the secret key again from Project Settings → API Keys (the value starting sb_secret_, or the legacy service_role key starting eyJ), paste it into SUPABASE_SERVICE_ROLE_KEY, and check there is no space at either end. A publishable or anon key cannot be used here.',
  'permission-denied':
    'The key was accepted, so this is not a key problem: the database is refusing access to the table. Run the SQL in docs/supabase-schema.sql again in the Supabase SQL Editor, then reload. If it still fails, the key is a publishable/anon key that only looks like a secret one — check Project Settings → API Keys.',
  'missing-table':
    'The tables are not there yet. Open the Supabase SQL Editor, paste the contents of docs/supabase-schema.sql, click Run, then try again.',
  'server-error': 'Supabase reported an internal error. Wait a minute and try again; if it persists, the project may be restarting.',
  unknown: 'Supabase answered in a way this check does not recognise. The detail below comes from Supabase itself.',
};

/**
 * Ask the project a few plain questions.
 *
 * Each table gets its own request so the answer says which one is broken, and a
 * failure of the first does not hide the state of the second.
 */
export async function checkSupabase({
  url = '',
  serviceRoleKey = '',
  peopleTable = 'people',
  relationshipsTable = 'relationships',
  bucket = '',
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const key = describeKey(serviceRoleKey);

  const result = {
    configured: Boolean(url && serviceRoleKey),
    url: { value: url, projectRef: projectRefOf(url) },
    key,
    checks: [],
    verdict: 'ok',
    advice: '',
  };

  if (!result.configured) {
    result.verdict = 'not-configured';
    result.advice = 'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the server environment, then redeploy.';
    return result;
  }

  async function ask(id, label, path, { method = 'GET', body: requestBody } = {}) {
    const started = Date.now();
    let response;
    try {
      response = await fetchImpl(`${url}${path}`, {
        method,
        headers: serviceRoleHeaders(serviceRoleKey, {
          accept: 'application/json',
          ...(requestBody ? { 'content-type': 'application/json' } : {}),
        }),
        body: requestBody,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const check = {
        id,
        label,
        ok: false,
        status: 0,
        verdict: 'unreachable',
        message: String(error?.message || error),
        code: '',
        hint: '',
        ms: Date.now() - started,
      };
      result.checks.push(check);
      return check;
    }

    const body = await readBody(response);
    const verdict = response.ok ? 'ok' : verdictFor({ status: response.status, body });
    const check = {
      id,
      label,
      ok: response.ok,
      status: response.status,
      verdict,
      message: body.message,
      code: body.code,
      hint: body.hint,
      ms: Date.now() - started,
    };
    result.checks.push(check);
    return check;
  }

  // One row is enough: the point is whether the request is allowed, not what is
  // in the archive.
  await ask('people', `The ${peopleTable} table`, `/rest/v1/${peopleTable}?select=id&limit=1`);
  await ask('relationships', `The ${relationshipsTable} table`, `/rest/v1/${relationshipsTable}?select=id&limit=1`);

  if (bucket) {
    // Listing is the cheapest way to prove the bucket exists without writing.
    // Storage's list endpoint requires a `prefix`; without it Supabase answers
    // 400 "body must have required property 'prefix'", which read as a failure
    // of the bucket while the bucket was perfectly fine.
    await ask('bucket', `The ${bucket} storage bucket`, `/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      body: JSON.stringify({ prefix: '', limit: 1, offset: 0 }),
    });
  }

  // The first thing that went wrong decides the advice; a later one is usually a
  // consequence of it.
  const failed = result.checks.find((check) => !check.ok);
  result.verdict = failed ? failed.verdict : 'ok';
  result.advice = failed ? ADVICE[failed.verdict] || ADVICE.unknown : 'Every request succeeded.';

  return result;
}
