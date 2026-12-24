/**
 * Optional GitHub backup.
 *
 * The archive itself lives on the server (a JSON file). This commits that file
 * into a GitHub repository through the Contents API, so a copy of every record
 * also sits in version control.
 *
 * Two warnings that matter more than the code:
 *
 *  1. Use a PRIVATE repository. The backup contains names, dates, contact
 *     details and photographs of living people.
 *  2. GitHub is a backup, not the database. The site reads and writes its local
 *     store; if a backup fails the archive is unaffected.
 */
import { AppError } from './errors.js';
import { logger } from './logger.js';

const API_ROOT = 'https://api.github.com';

export function createGithubBackup({
  repo = '',
  token = '',
  branch = 'main',
  filePath = 'data/family.json',
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const configured = Boolean(repo && token && repo.includes('/'));

  function requireConfigured() {
    if (!configured) {
      throw new AppError(
        501,
        'backup_not_configured',
        'GitHub backup is not configured. Set GITHUB_BACKUP_REPO=owner/repository and GITHUB_BACKUP_TOKEN on the server, then restart.',
      );
    }
  }

  function headers() {
    return {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'user-agent': 'interactive-family-tree',
      'x-github-api-version': '2022-11-28',
    };
  }

  async function githubError(response, fallback) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.message || '';
    } catch {
      /* not JSON */
    }
    const hints = {
      401: 'The token was rejected. Check that GITHUB_BACKUP_TOKEN is valid and has not expired.',
      403: 'The token is not allowed to write here. It needs "Contents: read and write" permission on this repository.',
      404: 'The repository or branch was not found. Check GITHUB_BACKUP_REPO (owner/name) and GITHUB_BACKUP_BRANCH.',
      409: 'A conflicting commit landed at the same time. Try the backup again.',
    };
    const hint = hints[response.status];
    throw new AppError(
      response.status === 404 ? 502 : 502,
      'backup_failed',
      `GitHub refused the backup (${response.status}). ${hint || fallback}${detail ? ` GitHub said: ${detail}` : ''}`,
    );
  }

  /** Read the current file so we can supply the blob sha GitHub expects. */
  async function currentSha() {
    const url = `${API_ROOT}/repos/${repo}/contents/${encodeURIComponent(filePath).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`;
    const response = await fetchImpl(url, { headers: headers() });
    if (response.status === 404) return null;
    if (!response.ok) await githubError(response, 'Could not read the existing backup file.');
    const body = await response.json();
    return body?.sha || null;
  }

  return {
    configured,
    repo,
    branch,
    filePath,

    /** Commit `content` (the JSON store) to the repository. */
    async commit(content, { message } = {}) {
      requireConfigured();
      const sha = await currentSha();
      const url = `${API_ROOT}/repos/${repo}/contents/${encodeURIComponent(filePath).replace(/%2F/g, '/')}`;
      const payload = {
        message: message || `Family archive backup (${new Date().toISOString().slice(0, 10)})`,
        branch,
        content: Buffer.from(content, 'utf8').toString('base64'),
      };
      if (sha) payload.sha = sha;

      const response = await fetchImpl(url, {
        method: 'PUT',
        headers: headers(),
        body: JSON.stringify(payload),
      });
      if (!response.ok) await githubError(response, 'The commit was rejected.');

      const body = await response.json();
      const result = {
        ok: true,
        repo,
        path: filePath,
        branch,
        commitSha: body?.commit?.sha || null,
        commitUrl: body?.commit?.html_url || `https://github.com/${repo}/commits/${branch}`,
        createdAt: new Date().toISOString(),
      };
      logger.info('Archive backed up to GitHub', { repo, branch, path: filePath, commitSha: result.commitSha });
      return result;
    },
  };
}

/**
 * Debounced backup scheduler: several edits in a row produce one commit.
 * Failures are logged, never thrown into the request that triggered them.
 */
export function createBackupScheduler(backup, { delayMs = 20000, readContent } = {}) {
  let timer = null;
  let running = false;
  const state = { lastBackupAt: null, lastCommitUrl: null, lastError: null, pending: false };

  async function run() {
    if (running || !backup?.configured) return;
    running = true;
    state.pending = false;
    try {
      const content = await readContent();
      const result = await backup.commit(content);
      state.lastBackupAt = result.createdAt;
      state.lastCommitUrl = result.commitUrl;
      state.lastError = null;
    } catch (error) {
      state.lastError = error.message || String(error);
      logger.warn('GitHub backup failed', { repo: backup.repo, error: state.lastError });
    } finally {
      running = false;
    }
  }

  return {
    schedule() {
      if (!backup?.configured) return;
      state.pending = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, delayMs);
      timer.unref?.();
    },
    runNow: run,
    status() {
      return { ...state, configured: Boolean(backup?.configured), repo: backup?.repo || null };
    },
  };
}
