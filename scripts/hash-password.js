#!/usr/bin/env node
/**
 * Generate a scrypt hash for ADMIN_PASSWORD_HASH.
 *
 * Usage: npm run hash-password -- "your long admin password"
 *        (or run without an argument to be prompted)
 *
 * Prefer the hash over ADMIN_PASSWORD so the plaintext is not sitting in the
 * environment or in .env.
 */
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { hashPassword } from '../src/server/auth/passwords.js';

async function main() {
  let password = process.argv[2];

  if (!password) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    password = await rl.question('Admin password: ');
    rl.close();
  }

  password = String(password ?? '').trim();
  if (password.length < 12) {
    console.error('Refusing to hash a password shorter than 12 characters.');
    process.exit(1);
  }

  const hash = hashPassword(password);
  console.log('\nAdd this line to your environment (and remove ADMIN_PASSWORD):\n');
  console.log(`ADMIN_PASSWORD_HASH=${hash}\n`);
}

main();
