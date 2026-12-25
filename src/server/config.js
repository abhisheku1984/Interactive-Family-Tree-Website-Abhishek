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
import { storageReport } from './storage.js';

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

// Publish .env values to process.env so modules that read it directly (the
// logger, for instance) see the same configuration. Real environment variables
// still win.
for (const [key, value] of Object.entries(fileEnv)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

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

/**
 * Where this process is running, when it is a host whose disk is thrown away on
 * every deploy. The archive kept its records in a file inside the application
 * folder, so a rebuild silently replaced the family's data with an empty one.
 * Naming the host lets the site say so in the open instead of waiting to be
 * discovered.
 */
const EPHEMERAL_HOSTS = [
  ['RENDER', 'Render'],
  ['DYNO', 'Heroku'],
  ['FLY_APP_NAME', 'Fly.io'],
  ['VERCEL', 'Vercel'],
  ['RAILWAY_ENVIRONMENT', 'Railway'],
];
const ephemeralHostName = (EPHEMERAL_HOSTS.find(([variable]) => process.env[variable]) || [])[1] || '';

// A mounted disk (the only thing that survives a redeploy) is mounted outside
// the folder the build is unpacked into. Anything inside it is build output.
function isOutsideAppFolder(target) {
  const relative = path.relative(ROOT_DIR, target);
  return relative.startsWith('..') || path.isAbsolute(relative);
}

/**
 * The second half of the same test, for a disk mounted *inside* the app folder
 * (Render accepts that, and the mount survives even though the folder around it
 * is rebuilt). A mount is a different filesystem, so its device number differs
 * from the one the build lives on. Unknown paths answer "no" and the path test
 * decides.
 */
function isSeparateFilesystem(target) {
  try {
    let probe = target;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) return false;
      probe = parent;
    }
    return fs.statSync(probe).dev !== fs.statSync(ROOT_DIR).dev;
  } catch {
    return false;
  }
}

const rawSheetsMode = (read('SHEETS_MODE', 'local') || 'local').toLowerCase();
// 'emulator' was the old name for local file storage; keep old .env files working.
const sheetsMode = rawSheetsMode === 'emulator' ? 'local' : rawSheetsMode;

export const config = Object.freeze({
  env: nodeEnv,
  isProduction,
  isTest: nodeEnv === 'test',
  port: readInt('PORT', 3000),
  host: read('HOST', '0.0.0.0'),

  site: Object.freeze({
    name: read('SITE_NAME', 'Our Family Heritage'),
    familyName: read('FAMILY_NAME', ''),
  }),

  // The words on the site, editable by the administrator and kept out of the
  // application folder so a deploy cannot reset them. Supabase when the project
  // is configured, a JSON file otherwise.
  content: Object.freeze({
    file: path.resolve(ROOT_DIR, read('CONTENT_FILE', './data/content.json')),
    table: read('SUPABASE_CONTENT_TABLE', 'site_content'),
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
    // Writing back is the whole point of local storage, but it must be opted
    // into for Google Sheets, where it needs Editor access.
    writeBack: readBool('SHEETS_WRITE_BACK', sheetsMode === 'local'),
    localFile: path.resolve(
      ROOT_DIR,
      read('LOCAL_DATA_FILE', read('EMULATOR_DATA_FILE', './data/family.json')),
    ),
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
    // 'auto' = SameSite=None when served over HTTPS (required when the site is
    // embedded in a preview pane or any other site), Lax over plain HTTP.
    // Override with COOKIE_SAME_SITE=lax|strict|none.
    sameSite: (read('COOKIE_SAME_SITE', 'auto') || 'auto').toLowerCase(),
  }),

  limits: Object.freeze({
    loginWindowMs: 15 * 60 * 1000,
    loginMaxAttempts: 8,
    jsonBodyLimit: '256kb',
  }),

  // Who may change records through the website itself.
  contributions: Object.freeze({
    enabled: readBool('CONTRIBUTIONS_ENABLED', true),
    requireFamilyCode: readBool('CONTRIBUTIONS_REQUIRE_FAMILY_CODE', true),
    // false (the default) = a family member's edit waits in the approval queue
    // and the site keeps showing the current record until the administrator
    // accepts it. true = edits are live the moment they are saved.
    autoVerify: readBool('CONTRIBUTIONS_AUTO_VERIFY', false),
    perHour: Math.max(1, readInt('CONTRIBUTIONS_PER_HOUR', 30)),
    // Where held changes wait. Beside the archive, never inside it.
    reviewFile: path.resolve(ROOT_DIR, read('REVIEW_FILE', './data/pending.json')),
    reviewLimit: Math.max(1, readInt('REVIEW_MAX_ITEMS', 500)),
  }),

  /**
   * Supabase: the archive in Postgres, photographs in Storage.
   *
   * The service_role key is a master key that bypasses every row level security
   * policy. It is read from the environment and is never sent to the browser,
   * logged, or included in any error message.
   */
  supabase: Object.freeze({
    url: read('SUPABASE_URL', '').replace(/\/+$/, ''),
    serviceRoleKey: read('SUPABASE_SERVICE_ROLE_KEY', ''),
    peopleTable: read('SUPABASE_PEOPLE_TABLE', 'people'),
    relationshipsTable: read('SUPABASE_RELATIONSHIPS_TABLE', 'relationships'),
    mediaBucket: read('SUPABASE_MEDIA_BUCKET', ''),
  }),

  // Optional: commit a copy of the archive into a (private) GitHub repository.
  github: Object.freeze({
    backupRepo: read('GITHUB_BACKUP_REPO', ''),
    backupToken: read('GITHUB_BACKUP_TOKEN', ''),
    backupBranch: read('GITHUB_BACKUP_BRANCH', 'main'),
    backupPath: read('GITHUB_BACKUP_PATH', 'data/family.json'),
    autoBackup: readBool('GITHUB_AUTO_BACKUP', false),
  }),

  // Photos and a video on the overview page, uploaded from the admin screen.
  // The bytes live on this server's disk, next to the archive.
  media: Object.freeze({
    enabled: readBool('MEDIA_ENABLED', true),
    // 'supabase' when a bucket is named: the photographs leave this server, so a
    // deploy cannot erase the gallery. Read by storage.js to tell the truth in
    // the admin storage card, and by app.js to pick the store.
    backend: read('SUPABASE_MEDIA_BUCKET', '') && read('SUPABASE_URL', '') ? 'supabase' : 'local',
    dir: path.resolve(ROOT_DIR, read('MEDIA_DIR', './data/media')),
    maxBytes: Math.max(1024, readInt('MEDIA_MAX_KB', 8192)) * 1024,
    maxItems: Math.max(1, readInt('MEDIA_MAX_ITEMS', 300)),
    // A browser sends base64, which is a third larger than the file itself.
    bodyLimit: `${Math.ceil((Math.max(1024, readInt('MEDIA_MAX_KB', 8192)) * 1024 * 1.4) / 1024 / 1024)}mb`,
  }),

  security: Object.freeze({
    // Nothing may frame the site by default (clickjacking defence). Hosted
    // preview panes opt in via FRAME_ANCESTORS; production must stay 'self'.
    frameAncestors: read('FRAME_ANCESTORS', isProduction ? "'self'" : "'self' https:"),
  }),

  /**
   * Facts about the disk the records sit on. The judgement ("is this archive
   * safe?") lives in src/server/storage.js; this is only what can be observed.
   */
  storage: Object.freeze({
    hostName: ephemeralHostName,
    ephemeralHost: Boolean(ephemeralHostName),
    // STORAGE_DURABILITY=durable silences the warning on a host the code does
    // not recognise; =ephemeral silences a wrong "safe" verdict.
    override: (read('STORAGE_DURABILITY', '') || '').toLowerCase(),
    dataOutsideAppFolder: isOutsideAppFolder(
      path.resolve(ROOT_DIR, read('LOCAL_DATA_FILE', read('EMULATOR_DATA_FILE', './data/family.json'))),
    ),
    mediaOutsideAppFolder: isOutsideAppFolder(path.resolve(ROOT_DIR, read('MEDIA_DIR', './data/media'))),
    reviewsOutsideAppFolder: isOutsideAppFolder(path.resolve(ROOT_DIR, read('REVIEW_FILE', './data/pending.json'))),
    dataOnSeparateDisk: isSeparateFilesystem(
      path.resolve(ROOT_DIR, read('LOCAL_DATA_FILE', read('EMULATOR_DATA_FILE', './data/family.json'))),
    ),
    mediaOnSeparateDisk: isSeparateFilesystem(path.resolve(ROOT_DIR, read('MEDIA_DIR', './data/media'))),
    reviewsOnSeparateDisk: isSeparateFilesystem(path.resolve(ROOT_DIR, read('REVIEW_FILE', './data/pending.json'))),
  }),
});

/**
 * Fail fast with actionable messages instead of a confusing runtime error
 * halfway through a request.
 */
export function validateConfig(cfg = config) {
  const problems = [];

  if (!['local', 'service-account', 'apps-script', 'supabase'].includes(cfg.sheets.mode)) {
    problems.push(
      `SHEETS_MODE="${cfg.sheets.mode}" is not recognised. Use "local" (data stored on this server), "supabase", "service-account", or "apps-script".`,
    );
  }

  if (cfg.sheets.mode === 'supabase') {
    if (!cfg.supabase.url) {
      problems.push('SHEETS_MODE=supabase requires SUPABASE_URL (Project Settings -> API -> Project URL).');
    }
    if (!cfg.supabase.serviceRoleKey) {
      problems.push(
        'SHEETS_MODE=supabase requires SUPABASE_SERVICE_ROLE_KEY (Project Settings -> API -> service_role key). It is a master key: set it in the hosting dashboard, never in the repository.',
      );
    }
    if (cfg.supabase.url && !/^https:\/\//.test(cfg.supabase.url)) {
      problems.push('SUPABASE_URL must start with https:// (for example https://abcdefgh.supabase.co).');
    }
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
if (config.sheets.mode === 'local') {
  warnings.push(
    `Records are stored in ${config.sheets.localFile} on this server. Back that file up; set SHEETS_MODE=service-account to use a Google Sheet instead.`,
  );
}

// Said as loudly in the log as in the admin screen: this is the difference
// between a record being kept and a record being lost.
if (storageReport(config).perishable) {
  warnings.push(
    `The archive is on ${config.storage.hostName || 'a host with'} a temporary disk: every redeploy or restart erases it. Attach a persistent disk and point LOCAL_DATA_FILE (and MEDIA_DIR) at it, or set SHEETS_MODE=apps-script / service-account so the records live in Google.`,
  );
}
