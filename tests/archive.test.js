import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { backup, restore, readArchive } from '../scripts/archive.mjs';

const HEADERS = ['Full Name', "Father's Person ID", 'Person ID'];

function archiveWith(names) {
  return {
    people: {
      headers: HEADERS,
      rows: names.map((name, index) => ({
        rowNumber: index + 2,
        cells: [name, '', `FAM-${index}`],
      })),
    },
    relationships: { headers: ['Edge ID'], rows: [] },
  };
}

async function scratch() {
  const dir = await mkdtemp(path.join(tmpdir(), 'archive-'));
  return { dir, archive: path.join(dir, 'data', 'family.json') };
}

test('backup copies the archive next to it with a dated name', async () => {
  const { dir, archive } = await scratch();
  await writeFile(path.join(dir, 'one.json'), 'x');
  await import('node:fs/promises').then(({ mkdir }) => mkdir(path.dirname(archive), { recursive: true }));
  await writeFile(archive, JSON.stringify(archiveWith(['Moti Upadhyay', 'Nand Jee Upadhyay'])));

  const { target, peopleCount } = await backup({ archive, now: new Date('2026-12-24T18:03:00') });

  assert.equal(peopleCount, 2);
  assert.equal(path.basename(target), 'family-2026-12-24-1803.json');
  assert.equal(path.dirname(target), path.join(dir, 'backups'));
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), archiveWith(['Moti Upadhyay', 'Nand Jee Upadhyay']));
});

test('a backup carries the photos and videos with the archive', async () => {
  const { dir, archive } = await scratch();
  await mkdir(path.dirname(archive), { recursive: true });
  await writeFile(archive, JSON.stringify(archiveWith(['Moti Upadhyay'])));

  const gallery = path.join(dir, 'data', 'media');
  await mkdir(gallery, { recursive: true });
  await writeFile(path.join(gallery, 'abc123.png'), 'not really a png');
  await writeFile(path.join(gallery, 'manifest.json'), JSON.stringify({ items: [] }));

  const result = await backup({ archive, now: new Date('2026-12-24T18:03:00'), mediaDir: gallery });

  assert.equal(result.mediaCount, 1, 'the manifest is not counted as a photo');
  assert.equal(result.mediaDir, path.join(dir, 'backups', 'media-2026-12-24-1803'));
  assert.deepEqual(await readdir(result.mediaDir), ['abc123.png', 'manifest.json']);
});

test('backing up with nothing to back up says so instead of writing an empty file', async () => {
  const { dir, archive } = await scratch();
  await assert.rejects(() => backup({ archive }), /nothing to back up/i);
  assert.deepEqual(await readdir(dir), []);
});

test('restore puts a copy back and keeps the file it replaced', async () => {
  const { dir, archive } = await scratch();
  const good = path.join(dir, 'good.json');
  await writeFile(good, JSON.stringify(archiveWith(['Smt Pushpa Devi', 'Sri Govind Upadhyay'])));

  const { mkdir } = await import('node:fs/promises');
  await mkdir(path.dirname(archive), { recursive: true });
  await writeFile(archive, JSON.stringify(archiveWith(['Stale Record'])));

  const { aside, peopleCount } = await restore({ archive, from: good });

  assert.equal(peopleCount, 2);
  assert.ok(aside, 'the replaced file should be kept');
  assert.match(await readFile(aside, 'utf8'), /Stale Record/);
  assert.deepEqual(JSON.parse(await readFile(archive, 'utf8')), archiveWith(['Smt Pushpa Devi', 'Sri Govind Upadhyay']));
});

test('restore works when the archive does not exist yet', async () => {
  const { dir, archive } = await scratch();
  const good = path.join(dir, 'good.json');
  await writeFile(good, JSON.stringify(archiveWith(['Moti Upadhyay'])));

  const { aside, peopleCount } = await restore({ archive, from: good });

  assert.equal(aside, null);
  assert.equal(peopleCount, 1);
  assert.equal((await readArchive(archive)).peopleCount, 1);
});

test('restore refuses a file with nobody in it, so a bad restore cannot empty the archive', async () => {
  const { dir, archive } = await scratch();
  const empty = path.join(dir, 'empty.json');
  await writeFile(empty, JSON.stringify(archiveWith([])));
  await assert.rejects(() => restore({ archive, from: empty }), /would empty the archive/i);
});

test('a file that is not an archive is rejected with a readable reason', async () => {
  const { dir } = await scratch();
  const bad = path.join(dir, 'junk.json');
  await writeFile(bad, 'this is not json');
  await assert.rejects(() => readArchive(bad), /not valid JSON/i);

  const wrong = path.join(dir, 'wrong.json');
  await writeFile(wrong, JSON.stringify({ sheet: 'People' }));
  await assert.rejects(() => readArchive(wrong), /no "people" table/i);
});
