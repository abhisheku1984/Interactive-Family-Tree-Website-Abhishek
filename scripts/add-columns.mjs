/**
 * Add any canonical column the local archive is missing.
 *
 * Columns are matched by header name, so an archive created before a column
 * existed simply does not have it — and a field with no column is dropped when
 * someone saves. This inserts the missing columns (and pads every row so the
 * existing values keep their positions) for a local archive only. A Google Sheet
 * is left alone: add the column there yourself.
 *
 *   node scripts/add-columns.mjs --dry-run
 *   node scripts/add-columns.mjs
 */
import fs from 'node:fs';
import { config } from '../src/server/config.js';
import { PEOPLE_HEADERS, RELATIONSHIP_HEADERS } from '../src/server/data/schema.js';

const dryRun = process.argv.includes('--dry-run');

if (config.sheets.mode !== 'local') {
  console.error(`This archive uses the "${config.sheets.mode}" store. Add missing columns to the sheet itself.`);
  process.exit(1);
}

const file = config.sheets.localFile;
const store = JSON.parse(fs.readFileSync(file, 'utf8'));
const changes = [];

for (const [tableName, canonical] of [
  ['people', PEOPLE_HEADERS],
  ['relationships', RELATIONSHIP_HEADERS],
]) {
  const table = store[tableName];
  if (!table) continue;

  for (const header of canonical) {
    if (table.headers.includes(header)) continue;
    const index = canonical.indexOf(header);
    table.headers.splice(index, 0, header);
    for (const row of table.rows) {
      while (row.cells.length < table.headers.length - 1) row.cells.push('');
      row.cells.splice(index, 0, '');
    }
    changes.push(`${tableName}: added "${header}" at column ${index + 1}`);
  }
}

if (!changes.length) {
  console.log('Nothing to add: the archive already has every column.');
  process.exit(0);
}

console.log(changes.map((line) => `  + ${line}`).join('\n'));
if (dryRun) {
  console.log('\nDry run: nothing was written.');
  process.exit(0);
}

fs.writeFileSync(file, `${JSON.stringify(store, null, 2)}\n`);
console.log(`\nUpdated ${file}`);
