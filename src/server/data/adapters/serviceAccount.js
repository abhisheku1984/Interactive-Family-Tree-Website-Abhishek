/**
 * Google Sheets API v4 adapter using a service account.
 *
 * Implemented against the REST API with Node's own crypto (RS256 JWT ->
 * OAuth2 access token) so the deployment stays dependency-light and every
 * request is auditable. Credentials are read from disk on the server and are
 * never sent to, or readable by, the browser.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { logger } from '../../lib/logger.js';
import { upstream } from '../../lib/errors.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const WRITE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function encodeRange(range) {
  return encodeURIComponent(range);
}

export function columnLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function createServiceAccountAdapter({ credentialsPath, spreadsheetId, peopleSheet, relationshipsSheet, writeBack }) {
  let credentials = null;
  let token = null;
  let sheetTitles = null;

  function loadCredentials() {
    if (credentials) return credentials;
    let raw;
    try {
      raw = fs.readFileSync(credentialsPath, 'utf8');
    } catch {
      throw upstream(
        `Service-account key not found at ${credentialsPath}. Set GOOGLE_APPLICATION_CREDENTIALS to the JSON key file.`,
      );
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw upstream('Service-account key file is not valid JSON.');
    }
    if (!parsed.client_email || !parsed.private_key) {
      throw upstream('Service-account key is missing client_email or private_key.');
    }
    credentials = parsed;
    return credentials;
  }

  async function accessToken() {
    if (token && token.expiresAt > Date.now() + 30_000) return token.value;

    const creds = loadCredentials();
    const nowSeconds = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(
      JSON.stringify({
        iss: creds.client_email,
        scope: writeBack ? WRITE_SCOPE : READONLY_SCOPE,
        aud: TOKEN_URL,
        iat: nowSeconds,
        exp: nowSeconds + 3600,
      }),
    );
    const signingInput = `${header}.${claims}`;
    const signature = crypto.createSign('RSA-SHA256').update(signingInput).sign(creds.private_key, 'base64url');

    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${signingInput}.${signature}`,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      const text = await response.text();
      logger.error('Google OAuth token exchange failed', { status: response.status });
      throw upstream(
        `Google rejected the service-account credentials (${response.status}). Check the key is valid and the system clock is correct.`,
        { body: text.slice(0, 500) },
      );
    }

    const payload = await response.json();
    token = { value: payload.access_token, expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  async function apiFetch(url, options = {}) {
    const authorization = `Bearer ${await accessToken()}`;
    const response = await fetch(url, {
      ...options,
      headers: { authorization, 'content-type': 'application/json', ...(options.headers || {}) },
      signal: AbortSignal.timeout(20_000),
    });

    if (response.status === 401) {
      token = null;
      throw upstream('Google rejected the access token. Re-check the service account and try again.');
    }
    if (response.status === 403) {
      const creds = loadCredentials();
      throw upstream(
        `The service account cannot access this spreadsheet. Share the sheet with ${creds.client_email} as Viewer${writeBack ? ' or Editor (Editor is required for write-back)' : ''}.`,
      );
    }
    if (response.status === 404) {
      throw upstream(`Spreadsheet ${spreadsheetId} was not found, or its ID is wrong.`);
    }
    if (!response.ok) {
      const text = await response.text();
      throw upstream(`Google Sheets API error ${response.status}.`, { body: text.slice(0, 500) });
    }
    return response.json();
  }

  async function listSheetTitles() {
    if (sheetTitles) return sheetTitles;
    const data = await apiFetch(`${SHEETS_BASE}/${spreadsheetId}?fields=sheets.properties.title`, { method: 'GET' });
    sheetTitles = (data.sheets || []).map((s) => s.properties?.title).filter(Boolean);
    return sheetTitles;
  }

  async function readSheetValues(sheetName, required) {
    const titles = await listSheetTitles();
    if (!titles.includes(sheetName)) {
      if (required) {
        throw upstream(`The spreadsheet has no sheet named "${sheetName}". Found: ${titles.join(', ') || 'none'}.`);
      }
      return null;
    }
    const data = await apiFetch(
      `${SHEETS_BASE}/${spreadsheetId}/values/${encodeRange(`${sheetName}!A1:ZZ5000`)}?majorDimension=ROWS`,
      { method: 'GET' },
    );
    const values = data.values || [];
    if (!values.length) return { headers: [], rows: [] };

    const [headerRow, ...bodyRows] = values;
    const headers = headerRow.map((cell) => String(cell ?? ''));
    const rows = bodyRows.map((cells, index) => ({
      // Row 1 is the header row, so data starts at row 2.
      rowNumber: index + 2,
      cells: headers.map((_, columnIndex) => String(cells[columnIndex] ?? '')),
    }));
    return { headers, rows };
  }

  return {
    mode: 'service-account',
    capabilities: { writeBack: Boolean(writeBack), createPerson: false },

    async readAll() {
      const [people, relationships] = await Promise.all([
        readSheetValues(peopleSheet, true),
        readSheetValues(relationshipsSheet, false),
      ]);
      return {
        people,
        relationships: relationships || { headers: [], rows: [] },
        meta: {
          spreadsheetId,
          source: 'google-sheets',
          fetchedAt: new Date().toISOString(),
          sheets: await listSheetTitles(),
        },
      };
    },

    async updateCells(sheetName, updates) {
      if (!writeBack) {
        throw upstream('Write-back is disabled. Set SHEETS_WRITE_BACK=true and share the sheet with the service account as Editor.');
      }
      const data = updates.map((update) => ({
        range: `${sheetName}!${columnLetter(update.columnIndex)}${update.rowNumber}`,
        values: [[update.value]],
      }));
      await apiFetch(`${SHEETS_BASE}/${spreadsheetId}/values:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data }),
      });
      return { updatedRows: new Set(updates.map((u) => u.rowNumber)).size };
    },

    async appendRows(sheetName, rows) {
      if (!writeBack) {
        throw upstream('Write-back is disabled. Set SHEETS_WRITE_BACK=true and share the sheet with the service account as Editor.');
      }
      await apiFetch(
        `${SHEETS_BASE}/${spreadsheetId}/values/${encodeRange(`${sheetName}!A1`)}:append?valueInputOption=USER_ENTERED`,
        { method: 'POST', body: JSON.stringify({ values: rows }) },
      );
      return { appended: rows.length };
    },

    async describe() {
      const titles = await listSheetTitles();
      const data = await apiFetch(`${SHEETS_BASE}/${spreadsheetId}?fields=properties.title`, { method: 'GET' });
      return { spreadsheetId, title: data.properties?.title, sheets: titles };
    },
  };
}
