/**
 * Supabase storage: the archive in a Postgres database instead of a file.
 *
 * Why this backend exists: on a host whose free plan rebuilds the application
 * folder on every deploy, a JSON file on that disk is erased by every deploy.
 * A database in Supabase is not on that disk, so the records outlive the server
 * — and, unlike a Google Sheet, it has object storage beside it, so the
 * photographs can live somewhere permanent too.
 *
 * Two deliberate choices:
 *
 *  1. **Real columns, not a JSON blob.** The tables mirror the fields the site
 *     already uses, so Supabase Studio shows a table a family member can browse,
 *     search and sort without the website. A JSON blob would have been less code
 *     and much less useful.
 *  2. **PostgREST over `fetch`, no SDK.** The deployment stays dependency-free,
 *     and every request is a plain URL you can paste into a terminal.
 *
 * Two things this module refuses to do:
 *
 *  - It never invents a row. A write addressed at a row that is not there is an
 *    error the caller sees, not a silent no-op.
 *  - It never replaces the archive one table at a time. `replaceAll` calls one
 *    Postgres function that swaps both tables inside a single transaction, so a
 *    failed import cannot leave half an archive behind.
 */
import { serviceRoleHeaders } from '../../lib/supabaseAuth.js';
import { upstream } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { PEOPLE_HEADERS, RELATIONSHIP_HEADERS } from '../schema.js';

/**
 * Header -> column, in the canonical order. Kept beside the SQL in
 * docs/supabase-schema.sql; a test fails if the two ever disagree.
 */
export const PEOPLE_COLUMNS = Object.freeze([
  ['Timestamp', 'recorded_at'],
  ['Full Name', 'full_name'],
  ['Nickname', 'nickname'],
  ['Gender', 'gender'],
  ['Date of Birth', 'date_of_birth'],
  ['Date of Death', 'date_of_death'],
  ['Deceased', 'deceased'],
  ['Photograph', 'photograph'],
  ['Birthplace', 'birthplace'],
  ['Ancestral Village', 'ancestral_village'],
  ['Education', 'education'],
  ['Profession', 'profession'],
  ['Family Background', 'family_background'],
  ['Biography', 'biography'],
  ['Historical Information', 'historical_information'],
  ["Father's Person ID", 'father_id'],
  ["Mother's Person ID", 'mother_id'],
  ["Spouse's Person ID", 'spouse_id'],
  ['Branch', 'branch'],
  ['Tree Order', 'tree_order'],
  ['Person ID', 'person_id'],
  ['Privacy Setting', 'privacy'],
  ['Consent to Publish', 'consent'],
  ['Email', 'email'],
  ['Mobile Number', 'mobile'],
  ['Status', 'status'],
  ['Last Updated', 'last_updated'],
]);

export const RELATIONSHIP_COLUMNS = Object.freeze([
  ['Edge ID', 'edge_id'],
  ['Type', 'rel_type'],
  ['From Person ID', 'from_person_id'],
  ['To Person ID', 'to_person_id'],
  ['Role', 'role'],
  ['Status', 'status'],
  ['Start Date', 'start_date'],
  ['End Date', 'end_date'],
  ['Notes', 'notes'],
]);

const TABLES = {
  people: { headers: PEOPLE_HEADERS, columns: PEOPLE_COLUMNS },
  relationships: { headers: RELATIONSHIP_HEADERS, columns: RELATIONSHIP_COLUMNS },
};

/** "People" / "people" / "PEOPLE" all mean the people table. */
function tableKey(name) {
  const key = String(name || '').trim().toLowerCase();
  if (key.startsWith('people') || key.startsWith('person')) return 'people';
  if (key.startsWith('relation')) return 'relationships';
  return null;
}

function cellText(value) {
  return value === null || value === undefined ? '' : String(value);
}

/** A row from Postgres -> the `{ rowNumber, cells }` shape the repository speaks. */
function rowFromRecord(record, table) {
  return {
    rowNumber: Number(record.id),
    cells: table.columns.map(([, column]) => cellText(record[column])),
  };
}

/** `{ rowNumber, columnIndex, value }` updates -> one object per row. */
function patchesByRow(updates, table) {
  const byRow = new Map();
  for (const update of updates) {
    const rowNumber = Number(update?.rowNumber);
    const columnIndex = Number(update?.columnIndex);
    if (!Number.isFinite(rowNumber) || rowNumber < 1) continue;
    if (!Number.isFinite(columnIndex) || columnIndex < 0) continue;
    const column = table.columns[columnIndex]?.[1];
    if (!column) continue;
    if (!byRow.has(rowNumber)) byRow.set(rowNumber, {});
    byRow.get(rowNumber)[column] = cellText(update.value);
  }
  return byRow;
}

export function createSupabaseAdapter({
  url = '',
  serviceRoleKey = '',
  peopleTable = 'people',
  relationshipsTable = 'relationships',
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const configured = Boolean(url && serviceRoleKey);
  const base = String(url || '').replace(/\/+$/, '');

  function requireConfigured() {
    if (!configured) {
      throw upstream(
        'Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server, then restart.',
      );
    }
  }

  // A new-style `sb_secret_…` key must go on `apikey` only; see lib/supabaseAuth.js.
  function headers(extra = {}) {
    return serviceRoleHeaders(serviceRoleKey, {
      accept: 'application/json',
      'content-type': 'application/json',
      ...extra,
    });
  }

  /**
   * One message per failure a person can actually do something about: a paused
   * project, a missing table, a rejected key. "fetch failed" helps nobody.
   */
  async function explain(response, what) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 300);
    } catch {
      /* not text */
    }
    const paused = response.status === 540 || /paused/i.test(detail);
    if (paused) {
      throw upstream(
        'The Supabase project is paused (the free plan pauses a project after a week without use). Open the Supabase dashboard and restore it — the records are still there.',
        { status: response.status, detail },
      );
    }
    // 401 and 403 are different failures and deserve different sentences: the
    // first is the key, the second is what the key is allowed to touch. Reporting
    // both as "rejected the key" sent a reader looking in the wrong place.
    if (response.status === 403 || /permission denied/i.test(detail) || /"code"\s*:\s*"42501"/.test(detail)) {
      throw upstream(
        `The key was accepted, but the database refused access while ${what}. Run the SQL in docs/supabase-schema.sql in the Supabase SQL Editor, then reload.`,
        { status: response.status, detail },
      );
    }
    if (response.status === 401) {
      throw upstream(
        `Supabase rejected the key while ${what}. Copy the secret key again from Project Settings → API Keys into SUPABASE_SERVICE_ROLE_KEY, and check SUPABASE_URL is the same project. Use Admin → Setup → Test the connection for the details.`,
        { status: response.status, detail },
      );
    }
    if (response.status === 404) {
      throw upstream(
        `Supabase could not find what ${what} needed. Run the SQL in docs/supabase-schema.sql in the Supabase SQL editor — it creates the people and relationships tables.`,
        { status: response.status, detail },
      );
    }
    throw upstream(`Supabase refused the request while ${what} (HTTP ${response.status}). ${detail}`.trim(), {
      status: response.status,
    });
  }

  async function request(path, { method = 'GET', body, prefer, what = 'reading the archive' } = {}) {
    requireConfigured();
    let response;
    try {
      response = await fetchImpl(`${base}/rest/v1/${path}`, {
        method,
        headers: headers(prefer ? { prefer } : {}),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw upstream(
        'Could not reach Supabase. The project may be paused, or the server has no internet access.',
        { error: String(error), what },
      );
    }
    if (!response.ok) await explain(response, what);
    return response;
  }

  const tableName = (kind) => (kind === 'people' ? peopleTable : relationshipsTable);

  function tableFor(name) {
    const key = tableKey(name);
    if (!key) throw upstream(`Unknown table "${name}". Use People or Relationships.`);
    return { key, ...TABLES[key] };
  }

  async function readTable(name) {
    const { key } = tableFor(name);
    const response = await request(`${tableName(key)}?select=*&order=id.asc`, {
      what: `reading the ${key} table`,
    });
    const records = await response.json();
    return (Array.isArray(records) ? records : []).map((record) => rowFromRecord(record, TABLES[key]));
  }

  return {
    mode: 'supabase',
    capabilities: { read: true, writeBack: true, createPerson: true },
    describe() {
      return { url: base, peopleTable, relationshipsTable };
    },

    /** Both tables, with the repository's `{ rowNumber, cells }` coordinates. */
    async readAll() {
      const [people, relationships] = await Promise.all([readTable('people'), readTable('relationships')]);
      return {
        people: { headers: [...PEOPLE_HEADERS], rows: people },
        relationships: { headers: [...RELATIONSHIP_HEADERS], rows: relationships },
        meta: {
          source: 'supabase',
          spreadsheetId: base,
          sheets: [peopleTable, relationshipsTable],
          fetchedAt: new Date().toISOString(),
        },
      };
    },

    /** Insert whole rows; returns the row numbers Postgres assigned. */
    async appendRows(name, rows) {
      const { key, columns } = tableFor(name);
      const incoming = Array.isArray(rows) ? rows : [];
      if (!incoming.length) return { startRow: 0, count: 0 };

      const payload = incoming.map((cells) => {
        const record = {};
        columns.forEach(([, column], index) => {
          record[column] = cellText(Array.isArray(cells) ? cells[index] : '');
        });
        return record;
      });

      const response = await request(`${tableName(key)}?select=id`, {
        method: 'POST',
        body: payload,
        prefer: 'return=representation',
        what: `adding to the ${key} table`,
      });
      const inserted = await response.json();
      const ids = (Array.isArray(inserted) ? inserted : []).map((record) => Number(record.id)).filter(Number.isFinite);
      logger.info('Supabase rows added', { table: key, count: payload.length });
      return {
        startRow: ids.length ? Math.min(...ids) : 0,
        count: payload.length,
        endRow: ids.length ? Math.max(...ids) : 0,
      };
    },

    /**
     * Write individual cells. Grouped per row, so a form that changes six fields
     * is one PATCH rather than six, and a row that does not exist is an error
     * instead of a silent nothing.
     */
    async updateCells(name, updates) {
      const { key, columns } = tableFor(name);
      const list = Array.isArray(updates) ? updates : [];
      if (!list.length) return { updated: 0 };

      const patches = patchesByRow(list, { columns });
      for (const [rowNumber, patch] of patches) {
        if (!Object.keys(patch).length) continue;
        const response = await request(`${tableName(key)}?id=eq.${encodeURIComponent(rowNumber)}&select=id`, {
          method: 'PATCH',
          body: patch,
          prefer: 'return=representation',
          what: `updating row ${rowNumber} in the ${key} table`,
        });
        const changed = await response.json();
        if (!Array.isArray(changed) || !changed.length) {
          throw upstream(
            `Row ${rowNumber} is no longer in the ${key} table, so the change was not saved. Reload the page and try again.`,
          );
        }
      }
      return { updated: list.length };
    },

    /**
     * Replace the whole archive. One Postgres function swaps both tables inside
     * a transaction, so a failure leaves the previous archive exactly as it was
     * — the same promise the local store makes with its temp file and rename.
     */
    async replaceAll(next) {
      const people = Array.isArray(next?.people?.rows) ? next.people.rows : [];
      const relationships = Array.isArray(next?.relationships?.rows) ? next.relationships.rows : [];
      if (!people.length) {
        throw upstream('That archive holds no people, so nothing was imported.');
      }

      const toRecords = (rows, table) =>
        rows.map((row) => {
          const cells = Array.isArray(row) ? row : row?.cells;
          const record = {};
          table.columns.forEach(([, column], index) => {
            record[column] = cellText(Array.isArray(cells) ? cells[index] : '');
          });
          return record;
        });

      const response = await request('rpc/replace_archive', {
        method: 'POST',
        // Parameter names match docs/supabase-schema.sql, not the table names:
        // `people` inside that function would be ambiguous with the table itself.
        body: {
          p_rows: toRecords(people, TABLES.people),
          r_rows: toRecords(relationships, TABLES.relationships),
        },
        what: 'replacing the archive',
      });
      const result = await response.json().catch(() => null);
      logger.info('Archive replaced in Supabase', { people: people.length, relationships: relationships.length });
      return { backupFile: null, replaced: result?.people ?? people.length };
    },
  };
}
