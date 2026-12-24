/**
 * Configuration loader.
 *
 * Reads .env (without a dependency), validates it, and exposes a frozen
 * config object. Credentials are read here and never serialised to the client.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Minimal .env parser: KEY=VALUE, # comments, optional single/double quotes. */
function parseEnvFile(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function loadEnvFile(file) {
  try {
    if (!fs.existsSync(file)) return {};
    return parseEnvFile(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function resolveEnvPath() {
  const explicit = process.env.ENV_FILE;
  if (explicit) return path.resolve(ROOT_DIR, explicit);
  if (process.env.NODE_ENV === 'test') return path.join(ROOT_DIR, '.env.test');
  return path.join(ROOT_DIR, '.env');
}

const fileEnv = loadEnvFile(resolveEnvPath());

/** process.env wins over .env so deployments can override the file. */
function read(key, fallback = '') {
  const fromProcess = process.env[key];
  if (fromProcess !== undefined && fromProcess !== '') return fromProcess;
  const fromFile = fileEnv[key];
  if (fromFile !== undefined && fromFile !== '') return fromFile;
  return fallback;
}

function readInt(key, fallback) {
  const raw = read(key, '');
  if (raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function readBool(key, fallback = false) {
  const raw = read(key, '').toLowerCase();
  if (raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

const nodeEnv = read('NODE_ENV', 'development');
const isProduction = nodeEnv === 'production';

function generateEphemeralSecret() {
  const secret = crypto.randomBytes(32).toString('hex');
  return secret;
}

let sessionSecret = read('SESSION_SECRET', '');
let sessionSecretIsEphemeral = false;
if (!sessionSecret) {
  sessionSecret = generateEphemeralSecret();
  sessionSecretIsEphemeral = true;
}

const sheetsMode = (read('SHEETS_MODE', 'emulator') || 'emulator').toLowerCase();

export const config = Object.freeze({
  env: nodeEnv,
  isProduction,
  isTest: nodeEnv === 'test',
  port: readInt('PORT', 3000),
  host: read('HOST', '0.0.0.0'),

  site: Object.freeze({
    name: read('SITE_NAME', 'Our Family Heritage'),
    familyName: read('FAMILY_NAME', ''),
    googleFormUrl: read('GOOGLE_FORM_URL', ''),
  }),

  sheets: Object.freeze({
    mode: sheetsMode,
    spreadsheetId: read('SPREADSHEET_ID', ''),
    peopleSheet: read('PEOPLE_SHEET_NAME', 'People'),
    relationshipsSheet: read('RELATIONSHIPS_SHEET_NAME', 'Relationships'),
    credentialsPath: path.resolve(ROOT_DIR, read('GOOGLE_APPLICATION_CREDENTIALS', './credentials/service-account.json')),
    appsScriptUrl: read('APPS_SCRIPT_URL', ''),
    appsScriptSecret: read('APPS_SCRIPT_SHARED_SECRET', ''),
    cacheTtlSeconds: Math.max(0, readInt('SHEETS_CACHE_TTL_SECONDS', 60)),
    maxTreeNodes: Math.max(0, readInt('MAX_TREE_NODES', 0)),
    writeBack: readBool('SHEETS_WRITE_BACK', false),
    emulatorFile: path.resolve(ROOT_DIR, read('EMULATOR_DATA_FILE', './data/emulator.json')),
  }),

  auth: Object.freeze({
    adminPassword: read('ADMIN_PASSWORD', ''),
    adminPasswordHash: read('ADMIN_PASSWORD_HASH', ''),
    familyAccessCode: read('FAMILY_ACCESS_CODE', ''),
    sessionSecret,
    sessionSecretIsEphemeral,
    sessionTtlHours: Math.max(1, readInt('SESSION_TTL_HOURS', 12)),
    cookieName: read('SESSION_COOKIE_NAME', 'ft_session'),
    secureCookies: readBool('SECURE_COOKIES', isProduction),
  }),

  limits: Object.freeze({
    loginWindowMs: 15 * 60 * 1000,
    loginMaxAttempts: 8,
    jsonBodyLimit: '256kb',
  }),

  security: Object.freeze({
    // Nothing may frame the site by default (clickjacking defence). Hosted
    // preview panes opt in via FRAME_ANCESTORS; production must stay 'self'.
    frameAncestors: read('FRAME_ANCESTORS', isProduction ? "'self'" : "'self' https:"),
  }),
});

/**
 * Fail fast with actionable messages instead of a confusing runtime error
 * halfway through a request.
 */
export function validateConfig(cfg = config) {
  const problems = [];

  if (!['emulator', 'service-account', 'apps-script'].includes(cfg.sheets.mode)) {
    problems.push(
      `SHEETS_MODE="${cfg.sheets.mode}" is not recognised. Use "service-account", "apps-script", or "emulator" (development only).`,
    );
  }

  if (cfg.sheets.mode === 'service-account') {
    if (!cfg.sheets.spreadsheetId) {
      problems.push('SHEETS_MODE=service-account requires SPREADSHEET_ID (the id between /d/ and /edit in the sheet URL).');
    }
    if (!fs.existsSync(cfg.sheets.credentialsPath)) {
      problems.push(
        `SHEETS_MODE=service-account requires a readable service-account key at ${cfg.sheets.credentialsPath} (set GOOGLE_APPLICATION_CREDENTIALS).`,
      );
    }
  }

  if (cfg.sheets.mode === 'apps-script') {
    if (!cfg.sheets.appsScriptUrl) problems.push('SHEETS_MODE=apps-script requires APPS_SCRIPT_URL.');
    if (!cfg.sheets.appsScriptSecret) problems.push('SHEETS_MODE=apps-script requires APPS_SCRIPT_SHARED_SECRET.');
  }

  if (cfg.isProduction) {
    if (cfg.sheets.mode === 'emulator') {
      problems.push('SHEETS_MODE=emulator is a development fixture and refuses to run when NODE_ENV=production.');
    }
    if (cfg.auth.sessionSecretIsEphemeral) {
      problems.push('SESSION_SECRET must be set in production (sessions would be invalidated on every restart).');
    }
    if (!cfg.auth.adminPassword && !cfg.auth.adminPasswordHash) {
      problems.push('Set ADMIN_PASSWORD or ADMIN_PASSWORD_HASH — the admin dashboard would be unreachable.');
    }
    if (!cfg.auth.secureCookies) {
      problems.push('SECURE_COOKIES must be enabled in production (serve over HTTPS).');
    }
  } else {
    if (!cfg.auth.adminPassword && !cfg.auth.adminPasswordHash) {
      problems.push('No ADMIN_PASSWORD set — the admin dashboard is disabled until you set one.');
    }
    if (!cfg.auth.familyAccessCode) {
      problems.push('No FAMILY_ACCESS_CODE set — family-only records will be hidden from everyone but admins.');
    }
  }

  if (cfg.auth.adminPassword && cfg.auth.adminPassword.length < 12) {
    problems.push('ADMIN_PASSWORD must be at least 12 characters.');
  }

  return problems;
}

export const warnings = [];
if (config.auth.sessionSecretIsEphemeral) {
  warnings.push(
    'SESSION_SECRET is not set; an ephemeral secret was generated. Sessions will not survive a restart.',
  );
}
if (config.sheets.mode === 'emulator') {
  warnings.push(
    'SHEETS_MODE=emulator — serving local fixture data. Set SHEETS_MODE=service-account with SPREADSHEET_ID to read a real Google Sheet.',
  );
}
