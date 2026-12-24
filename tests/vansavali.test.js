/**
 * The printed Vansavali, as records.
 *
 * The import is the only thing that puts the family's real names and links into
 * an archive, so it is checked end to end against a temporary store: every
 * person present, every link pointing at the right parent, nothing hidden from
 * visitors, and a second run changing nothing.
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-vansavali-'));
const dataFile = path.join(tmpDir, 'store.json');

process.env.SHEETS_MODE = 'local';
process.env.LOCAL_DATA_FILE = dataFile;
process.env.CONTRIBUTIONS_AUTO_VERIFY = 'true';

let repo;
let VANSAVALI;
let loadVansavali;
let result;

before(async () => {
  const { config } = await import('../src/server/config.js');
  const { createRepository } = await import('../src/server/data/repository.js');
  const vansavali = await import('../src/server/data/vansavali.js');
  VANSAVALI = vansavali.VANSAVALI;
  loadVansavali = vansavali.loadVansavali;
  repo = createRepository({ cfg: config });
  result = await loadVansavali(repo);
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('the whole chart is written, and only once', async () => {
  assert.equal(VANSAVALI.length, 20);
  assert.equal(new Set(VANSAVALI.map((person) => person.name)).size, 20, 'no duplicate names');
  assert.equal(result.created.length, 20);
  assert.deepEqual(result.skipped, []);

  const snapshot = await repo.getSnapshot();
  assert.equal(snapshot.records.length, 20);
});

test('each person is attached to the father the chart shows', async () => {
  const snapshot = await repo.getSnapshot();
  const byName = new Map(snapshot.records.map((record) => [record.fullName, record]));

  const expectations = [
    ['Ramyad Upadhyay', 'Moti Upadhyay'],
    ['Dashrath Upadhyay', 'Moti Upadhyay'],
    ['Ramdhani Upadhyay', 'Ramyad Upadhyay'],
    ['Gorakh Upadhyay', 'Ramyad Upadhyay'],
    ['Kuber Upadhyay', 'Ramyad Upadhyay'],
    ['Bharmdev Upadhyay', 'Ramdhani Upadhyay'],
    ['Inderdev Upadhyay', 'Ramdhani Upadhyay'],
    ['Ramshish Upadhyay', 'Ramdhani Upadhyay'],
    // The chart's right-hand group hangs from Kuber, not from Dashrath: the bar
    // above Parasnath, Shivji and Ramakant starts under Kuber's box.
    ['Parasnath Upadhyay', 'Kuber Upadhyay'],
    ['Shivji Upadhyay', 'Kuber Upadhyay'],
    ['Ramakant Upadhyay', 'Kuber Upadhyay'],
    ['Thakur Ji Upadhyay', 'Bharmdev Upadhyay'],
    ['Narsingh Upadhyay', 'Bharmdev Upadhyay'],
    ['Benkunth Nath Upadhyay', 'Ramshish Upadhyay'],
    ['Dhruv Upadhyay', 'Ramshish Upadhyay'],
    ['Rajendra Upadhyay', 'Ramshish Upadhyay'],
    ['Nand Jee Upadhyay', 'Parasnath Upadhyay'],
    ['Surendra Upadhyay', 'Parasnath Upadhyay'],
    ['Chhotan Ji Upadhyay', 'Ramakant Upadhyay'],
  ];

  for (const [child, father] of expectations) {
    assert.equal(
      byName.get(child)?.fatherId,
      byName.get(father)?.personId,
      `${child} should be a child of ${father}`,
    );
  }

  assert.equal(byName.get('Moti Upadhyay').fatherId, '', 'the top of the chart has no father');
  assert.equal(snapshot.records.filter((record) => !record.fatherId).length, 1, 'exactly one root');

  // Dashrath is on the chart beside Ramyad, with no line beneath his box.
  const childrenOfDashrath = snapshot.records.filter(
    (record) => record.fatherId === byName.get('Dashrath Upadhyay').personId,
  );
  assert.deepEqual(childrenOfDashrath, [], 'Dashrath has no descendants drawn');

  // Spelling matches the print.
  for (const name of ['Bharmdev Upadhyay', 'Inderdev Upadhyay']) {
    assert.ok(byName.has(name), `${name} is spelled as on the chart`);
  }
});

test('the tree places them over five levels', async () => {
  const snapshot = await repo.getSnapshot();
  const levels = new Map();
  for (const record of snapshot.records) {
    const generation = snapshot.graph.generations.get(record.personId);
    levels.set(generation, (levels.get(generation) || 0) + 1);
  }
  assert.deepEqual(
    [...levels.entries()].sort((a, b) => a[0] - b[0]),
    [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 6],
      [4, 8],
    ],
  );
});

test('the ancestors are visible to visitors, not hidden as unconsenting living people', async () => {
  const snapshot = await repo.getSnapshot();
  for (const record of snapshot.records) {
    assert.equal(record.isDeceased, true, `${record.fullName} is recorded as deceased`);
    assert.equal(record.visibility, 'public', `${record.fullName} can be shown publicly`);
  }

  const overview = await repo.overview({ tier: 'public' });
  assert.equal(overview.stats.people, 20, 'every person is visible publicly');
  assert.equal(overview.stats.hidden, 0);
});

test('running it again changes nothing', async () => {
  const again = await loadVansavali(repo);
  assert.equal(again.created.length, 0);
  assert.equal(again.refreshed.length, 0);
  assert.equal(again.skipped.length, 20);

  const snapshot = await repo.getSnapshot();
  assert.equal(snapshot.records.length, 20, 'no duplicates');
});
