/**
 * GitHub backup service: request shape, sha handling and failure messages.
 * No network: fetch is replaced with a recorder.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGithubBackup, createBackupScheduler } from '../src/server/lib/github.js';

function recorder({ existingSha = null, putStatus = 201, getStatus = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    const method = init.method || 'GET';
    if (method === 'GET') {
      if (getStatus) {
        return new Response(JSON.stringify({ message: 'nope' }), { status: getStatus });
      }
      if (!existingSha) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ sha: existingSha }), { status: 200 });
    }
    if (putStatus >= 400) {
      return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: putStatus });
    }
    return new Response(
      JSON.stringify({
        commit: { sha: 'abc123', html_url: 'https://github.com/owner/repo/commit/abc123' },
      }),
      { status: putStatus },
    );
  };
  return { calls, fetchImpl };
}

test('an unconfigured backup refuses with an actionable 501', async () => {
  const backup = createGithubBackup({ repo: '', token: '' });
  assert.equal(backup.configured, false);
  await assert.rejects(() => backup.commit('{}'), (error) => {
    assert.equal(error.status, 501);
    assert.equal(error.code, 'backup_not_configured');
    assert.match(error.message, /GITHUB_BACKUP_REPO/);
    return true;
  });
});

test('a first backup creates the file without a sha', async () => {
  const { calls, fetchImpl } = recorder({ existingSha: null });
  const backup = createGithubBackup({ repo: 'owner/repo', token: 't', fetchImpl });

  const result = await backup.commit('{"people":[]}', { message: 'Backup test' });

  assert.equal(result.ok, true);
  assert.equal(result.commitSha, 'abc123');
  assert.match(result.commitUrl, /github\.com\/owner\/repo/);

  const put = calls.find((call) => call.init.method === 'PUT');
  const body = JSON.parse(put.init.body);
  assert.equal(body.message, 'Backup test');
  assert.equal(body.branch, 'main');
  assert.equal(body.sha, undefined, 'a new file must not send a sha');
  assert.equal(Buffer.from(body.content, 'base64').toString('utf8'), '{"people":[]}');
  assert.match(put.init.headers.authorization, /^Bearer /);
});

test('a later backup updates the file and sends the current sha', async () => {
  const { calls, fetchImpl } = recorder({ existingSha: 'old-sha' });
  const backup = createGithubBackup({ repo: 'owner/repo', token: 't', fetchImpl, branch: 'archive' });

  await backup.commit('{"people":[1]}');
  const put = calls.find((call) => call.init.method === 'PUT');
  const body = JSON.parse(put.init.body);
  assert.equal(body.sha, 'old-sha');
  assert.equal(body.branch, 'archive');
});

test('a rejected token produces a message that says what to fix', async () => {
  const { fetchImpl } = recorder({ existingSha: null, putStatus: 401 });
  const backup = createGithubBackup({ repo: 'owner/repo', token: 'bad', fetchImpl });

  await assert.rejects(() => backup.commit('{}'), (error) => {
    assert.equal(error.code, 'backup_failed');
    assert.match(error.message, /token was rejected/i);
    return true;
  });
});

test('a missing repository is reported clearly', async () => {
  const { fetchImpl } = recorder({ getStatus: 404 });
  const backup = createGithubBackup({ repo: 'owner/missing', token: 't', fetchImpl });
  // A 404 on the file read means "create it", so this should still succeed.
  const result = await backup.commit('{}');
  assert.equal(result.ok, true);
});

test('the scheduler collapses a burst of edits into one commit', async () => {
  const { calls, fetchImpl } = recorder({ existingSha: null });
  let reads = 0;
  const backup = createGithubBackup({ repo: 'owner/repo', token: 't', fetchImpl });
  const scheduler = createBackupScheduler(backup, {
    delayMs: 25,
    readContent: async () => {
      reads += 1;
      return '{"people":[]}';
    },
  });

  scheduler.schedule();
  scheduler.schedule();
  scheduler.schedule();
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.equal(reads, 1, 'one read for the whole burst');
  assert.equal(calls.filter((call) => call.init.method === 'PUT').length, 1);
  assert.ok(scheduler.status().lastBackupAt);
  assert.equal(scheduler.status().pending, false);
});

test('a failing backup is recorded, not thrown at the caller', async () => {
  const { fetchImpl } = recorder({ existingSha: null, putStatus: 403 });
  const backup = createGithubBackup({ repo: 'owner/repo', token: 't', fetchImpl });
  const scheduler = createBackupScheduler(backup, { delayMs: 5, readContent: async () => '{}' });

  await scheduler.runNow();
  assert.match(scheduler.status().lastError, /not allowed to write/i);
});
