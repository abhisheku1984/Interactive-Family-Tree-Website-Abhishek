/**
 * Load the family Vansavali into this archive.
 *
 *   node scripts/import-vansavali.mjs                    add anyone missing
 *   node scripts/import-vansavali.mjs --refresh-existing  also fix links/flags on people already there
 *   node scripts/import-vansavali.mjs --dry-run           show what would happen
 *
 * Safe to run more than once. The tree itself, and how its links were read, is
 * documented in src/server/data/vansavali.js.
 */
import { config } from '../src/server/config.js';
import { createRepository } from '../src/server/data/repository.js';
import { loadVansavali } from '../src/server/data/vansavali.js';

const dryRun = process.argv.includes('--dry-run');
const refresh = process.argv.includes('--refresh-existing');

const repo = createRepository({ cfg: config });
const { created, refreshed, skipped } = await loadVansavali(repo, { refresh, dryRun });

console.log(`Added ${created.length}, updated ${refreshed.length}, left ${skipped.length} alone.`);
for (const line of created) console.log(`  + ${line}`);
for (const line of refreshed) console.log(`  ~ ${line}`);
for (const line of skipped) console.log(`  · already there: ${line}`);
if (dryRun) console.log('\nDry run: nothing was written.');
