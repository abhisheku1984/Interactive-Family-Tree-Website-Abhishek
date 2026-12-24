/**
 * Apps Script Web App adapter.
 *
 * Use this when the family does not want to hand out a service-account key. The
 * script runs as the sheet owner, holds spreadsheet access internally, and
 * authenticates this server with a shared secret. See docs/apps-script/Code.gs.
 */
import { upstream } from '../../lib/errors.js';

export function createAppsScriptAdapter({ url, secret }) {
  async function call(action, payload = {}) {
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, secret, ...payload }),
        redirect: 'follow',
        signal: AbortSignal.timeout(25_000),
      });
    } catch (error) {
      throw upstream('Could not reach the Apps Script Web App. Check the deployment URL and that it is deployed with access "Anyone".', {
        error: String(error),
      });
    }

    if (!response.ok) {
      throw upstream(`Apps Script returned HTTP ${response.status}.`, { body: (await response.text()).slice(0, 400) });
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw upstream('Apps Script did not return JSON. Confirm doPost returns ContentService JSON and the deployment is current.');
    }

    if (data.ok === false) {
      throw upstream(data.error || 'Apps Script reported an error.', { code: data.code });
    }
    return data;
  }

  return {
    mode: 'apps-script',
    capabilities: { writeBack: true, createPerson: false },

    async readAll() {
      const data = await call('read');
      return {
        people: data.people || { headers: [], rows: [] },
        relationships: data.relationships || { headers: [], rows: [] },
        meta: {
          spreadsheetId: data.spreadsheetId || 'apps-script',
          source: 'apps-script',
          fetchedAt: new Date().toISOString(),
          sheets: data.sheets || [],
        },
      };
    },

    async updateCells(sheetName, updates) {
      await call('update', { sheetName, updates });
      return { updatedRows: new Set(updates.map((u) => u.rowNumber)).size };
    },

    async appendRows(sheetName, rows) {
      await call('append', { sheetName, rows });
      return { appended: rows.length };
    },

    async describe() {
      const data = await call('describe');
      return { spreadsheetId: data.spreadsheetId, title: data.title, sheets: data.sheets || [] };
    },
  };
}
