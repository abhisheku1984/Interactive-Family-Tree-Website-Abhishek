/**
 * Is this archive on a disk that survives a redeploy?
 *
 * This file exists because the answer was silently "no" once. The records were
 * a JSON file inside the application folder on a host that rebuilds that folder
 * from scratch on every deploy, so a deploy — including one that only changed a
 * banner — replaced the family's archive with an empty one. Nothing on the site
 * said where the records lived or that they were temporary.
 *
 * The rule the code applies:
 *
 *   - Records in a Google Sheet are not on this disk at all, so they survive
 *     whatever happens to the server.
 *   - Records in a local file survive only if that file sits OUTSIDE the folder
 *     the build is unpacked into — which is what a mounted disk is. On a host
 *     with a temporary disk, a path inside the app folder is thrown away.
 *   - Photographs are always local files, so they follow the same test even
 *     when the records live in Google.
 *
 * STORAGE_DURABILITY=durable | ephemeral overrides the guess, for hosts the code
 * does not recognise and for a disk mounted somewhere unexpected.
 */
import path from 'node:path';

const MODE_LABEL = {
  local: 'a file on this server',
  'service-account': 'the Google Sheet',
  'apps-script': 'the Google Sheet',
  supabase: 'the Supabase database',
};

function appearsDurable(cfg, { outsideAppFolder, separateFilesystem, modeIsRemote }) {
  const override = cfg.storage?.override;
  if (override === 'durable') return true;
  if (override === 'ephemeral') return false;
  if (modeIsRemote) return true;
  // A host we do not recognise is assumed to keep its files (a laptop, a VPS
  // with a real disk). A known temporary-disk host keeps nothing inside the
  // build folder.
  if (!cfg.storage?.ephemeralHost) return true;
  // Either the path is outside the build folder, or the folder it is in is a
  // mounted filesystem the build cannot replace.
  return Boolean(outsideAppFolder || separateFilesystem);
}

/**
 * A plain-language verdict plus the facts behind it, for the admin screen and
 * the startup log. Deliberately returns sentences: the person reading this is
 * the one who has to act on it, and they are not going to read a status code.
 */
export function storageReport(cfg) {
  const remoteRecords = cfg.sheets?.mode && cfg.sheets.mode !== 'local';
  const hostName = cfg.storage?.hostName || '';
  const override = cfg.storage?.override || '';

  const recordsSafe = appearsDurable(cfg, {
    outsideAppFolder: cfg.storage?.dataOutsideAppFolder,
    separateFilesystem: cfg.storage?.dataOnSeparateDisk,
    modeIsRemote: remoteRecords,
  });
  const photosSafe = appearsDurable(cfg, {
    outsideAppFolder: cfg.storage?.mediaOutsideAppFolder,
    separateFilesystem: cfg.storage?.mediaOnSeparateDisk,
    // Photographs in a Supabase bucket are not on this disk at all.
    modeIsRemote: cfg.media?.backend === 'supabase',
  });
  // A waiting family edit is also a file on this disk; losing it is not the same
  // as losing the archive, but the admin should know it goes too.
  const approvalsSafe = appearsDurable(cfg, {
    outsideAppFolder: cfg.storage?.reviewsOutsideAppFolder,
    separateFilesystem: cfg.storage?.reviewsOnSeparateDisk,
    modeIsRemote: remoteRecords,
  });

  const perishable = !recordsSafe || !photosSafe || !approvalsSafe;

  let headline = 'Your records are kept where they survive a redeploy.';
  let detail = remoteRecords
    ? `The family records live in ${MODE_LABEL[cfg.sheets.mode]}, not on this server, so a deploy cannot touch them.`
    : `The family records are in ${cfg.sheets?.localFile || 'a file'} on a disk that is not rebuilt with the site.`;

  if (cfg.sheets?.mode === 'supabase') {
    detail =
      (cfg.media?.backend === 'supabase'
        ? 'The family records live in the Supabase database and the photographs in Supabase Storage. '
        : 'The family records live in the Supabase database; the photographs are still on this server. ') +
      'A deploy cannot touch either. One thing to know: the free Supabase plan pauses a project after about a week with no visits — the records are safe, and one click in the Supabase dashboard resumes it.';
  }

  if (!recordsSafe) {
    headline = `Your archive is on ${hostName ? `${hostName}'s` : 'a'} temporary disk — every deploy erases it.`;
    detail =
      `The records are in ${cfg.sheets?.localFile || 'a file'} inside the folder ${hostName || 'the host'} rebuilds on every deploy. ` +
      'Everything entered from this site is deleted the next time it is deployed or restarted. ' +
      'Fix it once: attach a persistent disk, then point LOCAL_DATA_FILE at it (for example /var/data/family.json), ' +
      'or move the records into a Google Sheet with SHEETS_MODE=apps-script.';
  } else if (!photosSafe) {
    headline = 'Your records are safe, but the photographs are on a temporary disk.';
    detail =
      `The records live in ${MODE_LABEL[cfg.sheets.mode]}, so they survive a deploy. ` +
      `Photographs are still stored in ${cfg.media?.dir || 'a folder'} on ${hostName ? `${hostName}'s` : 'this'} temporary disk and are erased by every deploy. ` +
      'Attach a persistent disk and point MEDIA_DIR at it to keep them.';
  }

  return {
    perishable,
    headline,
    detail,
    hostName,
    override,
    mode: cfg.sheets?.mode || 'local',
    records: {
      safe: recordsSafe,
      where: remoteRecords ? MODE_LABEL[cfg.sheets?.mode] || 'Google' : cfg.sheets?.localFile || '',
    },
    photos: { safe: photosSafe, where: cfg.media?.dir || '' },
    approvals: { safe: approvalsSafe, where: cfg.contributions?.reviewFile || '' },
    // What the admin can do about it, in the order worth doing it.
    fixes: perishable
      ? [
          'Attach a persistent disk in the hosting dashboard, mounted at /var/data, and set LOCAL_DATA_FILE=/var/data/family.json and MEDIA_DIR=/var/data/media.',
          'Or move the records into a database that is not on this disk: set SHEETS_MODE=supabase with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see docs/SUPABASE.md).',
          'Until either is done, use Download JSON backup after every editing session — and keep the file somewhere outside this service (Drive, mail, a phone).',
        ]
      : [],
    // Kept for the client so it does not have to know the rules.
    downloadPath: '/api/admin/export',
    restorePath: '/api/admin/import',
    diskPathHint: path.join('/var', 'data'),
  };
}
