#!/usr/bin/env node
/**
 * Keep a copy of the archive, and put one back.
 *
 *   node scripts/archive.mjs backup               copy the archive to backups/
 *   node scripts/archive.mjs backup --to <dir>    copy it somewhere else
 *   node scripts/archive.mjs restore <file>       replace the archive with a copy
 *   node scripts/archive.mjs check <file>         report what a copy holds, write nothing
 *
 * Why this exists: the archive is a file on the server, deliberately outside
 * Git (see README, "Where the data lives"). A machine that is rebuilt, a
 * container that is replaced or a folder that is wiped takes the family's
 * records with it. `backup` makes a dated copy; `restore` puts one back after
 * checking it is readable, and moves the current file aside rather than
 * overwriting it, so a mistaken restore is recoverable.
 *
 * The copy is the same JSON the server writes, so it holds exactly what the
 * site holds — nothing is re-derived and no ID changes.
 */
import { copyFile, cp, mkdir, readFile, readdir, rename, writeFile, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { config } from '../src/server/config.js';

const USAGE = `Usage:
  node scripts/archive.mjs backup [--to <dir>]
  node scripts/archive.mjs restore <file>
  node scripts/archive.mjs check <file>`;

/** Read and validate an archive file. Throws with a sentence a person can act on. */
export async function readArchive(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`There is no file at ${file}.`);
    throw err;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON, so it is not an archive this site wrote.`);
  }
  const people = data?.people;
  const relationships = data?.relationships;
  if (!people || !Array.isArray(people.rows) || !Array.isArray(people.headers)) {
    throw new Error(`${file} has no "people" table with headers and rows — is it really the archive?`);
  }
  if (!relationships || !Array.isArray(relationships.rows)) {
    throw new Error(`${file} has no "relationships" table.`);
  }
  return { data, peopleCount: people.rows.length, relationshipCount: relationships.rows.length };
}

function stamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

async function exists(file) {
  try {
    await access(file, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function backup({ archive, to = null, now = new Date(), mediaDir: galleryDir = config.media.dir } = {}) {
  if (!(await exists(archive))) {
    throw new Error(
      `There is nothing to back up yet: ${archive} does not exist. Open the site once, or restore a copy.`,
    );
  }
  const { peopleCount } = await readArchive(archive);
  const dir = to ?? path.join(path.dirname(archive), '..', 'backups');
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, `family-${stamp(now)}.json`);
  await copyFile(archive, target);

  // The gallery lives beside the archive, not inside it. The people are the
  // irreplaceable part, but a folder of family photographs is worth keeping too.
  let mediaDir = null;
  let mediaCount = 0;
  if (galleryDir && (await exists(galleryDir))) {
    const files = await readdir(galleryDir);
    const media = files.filter((name) => name !== 'manifest.json' && !name.startsWith('.'));
    if (media.length) {
      mediaDir = path.join(dir, `media-${stamp(now)}`);
      await mkdir(mediaDir, { recursive: true });
      await cp(galleryDir, mediaDir, { recursive: true });
      mediaCount = media.length;
    }
  }

  // A change someone sent and nobody has approved yet is not family history, but
  // it is somebody's work: keep it with the copy if it is there.
  let reviewFile = null;
  if (await exists(config.contributions.reviewFile)) {
    reviewFile = path.join(dir, `pending-${stamp(now)}.json`);
    await copyFile(config.contributions.reviewFile, reviewFile);
  }

  return { target, peopleCount, mediaDir, mediaCount, reviewFile };
}

export async function restore({ archive, from } = {}) {
  if (!from) throw new Error('Say which file to restore from.');
  const { data, peopleCount, relationshipCount } = await readArchive(from);
  if (peopleCount === 0) {
    throw new Error(`${from} holds no people — restoring it would empty the archive. Refusing.`);
  }
  await mkdir(path.dirname(archive), { recursive: true });
  // Keep whatever is on the server now, so a wrong restore is a rename away.
  let aside = null;
  if (await exists(archive)) {
    aside = `${archive}.replaced-${stamp()}`;
    await rename(archive, aside);
  }
  await writeFile(archive, JSON.stringify(data, null, 2), 'utf8');
  return { aside, peopleCount, relationshipCount };
}

async function describe(file) {
  const from = path.resolve(file);
  const { peopleCount, relationshipCount, data } = await readArchive(from);
  const nameAt = data.people.headers.indexOf('Full Name');
  const names = data.people.rows
    .map((row) => (nameAt === -1 ? null : row.cells[nameAt]))
    .filter(Boolean);
  console.log(`${peopleCount} people, ${relationshipCount} relationships in ${from}`);
  for (const name of names.slice(0, 30)) console.log(`  · ${name}`);
  if (names.length > 30) console.log(`  … and ${names.length - 30} more`);
}

async function main(argv) {
  const [command, ...rest] = argv;
  const archive = config.sheets.localFile;

  if (command === 'backup') {
    const toIndex = rest.indexOf('--to');
    const to = toIndex === -1 ? null : path.resolve(rest[toIndex + 1] ?? '');
    const { target, peopleCount, mediaDir, mediaCount, reviewFile } = await backup({ archive, to });
    console.log(`Copied ${peopleCount} people to ${target}`);
    if (mediaDir) console.log(`Copied ${mediaCount} photos and videos to ${mediaDir}`);
    if (reviewFile) console.log(`Copied the changes still waiting for approval to ${reviewFile}`);
    console.log('Keep that file somewhere that survives this machine — your Google Drive or a private repo.');
    return;
  }

  if (command === 'restore') {
    // `npm run restore -- check <file>` reads as one sentence; honour it.
    const from = rest[0] === 'check' ? rest[1] : rest[0];
    const onlyCheck = rest[0] === 'check';
    if (!from) throw new Error(USAGE);
    if (onlyCheck) return describe(from);
    const { aside, peopleCount } = await restore({ archive, from: path.resolve(from) });
    console.log(`Restored ${peopleCount} people into ${archive}`);
    if (aside) console.log(`The file that was there is now ${aside}`);
    console.log('Restart the site so it reads the restored archive.');
    return;
  }

  if (command === 'check') {
    const from = rest[0];
    if (!from) throw new Error(USAGE);
    return describe(from);
  }

  throw new Error(USAGE);
}

// Only run when called as a script, so tests can import the helpers.
if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`\n${err.message}\n`);
    process.exitCode = 1;
  });
}
