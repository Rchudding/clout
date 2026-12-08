import { execFile } from 'node:child_process';
import type { GitStats } from './card.js';

const TIMEOUT_MS = 8_000;

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      args,
      { cwd, timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

/** Parses `git log --numstat --pretty=format:@%H` output into commits and line counts. */
export function parseNumstat(out: string): GitStats {
  let commits = 0;
  let added = 0;
  let removed = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('@')) {
      commits++;
      continue;
    }
    const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
    if (!m) continue;
    if (m[1] !== '-') added += Number(m[1]);
    if (m[2] !== '-') removed += Number(m[2]);
  }
  return { commits, added, removed };
}

/**
 * Counts today's commits and changed lines, by you, in the repos your sessions are in.
 * Only reads local git history; nothing is pushed or fetched.
 */
export class GitTracker {
  private stats: GitStats = { commits: 0, added: 0, removed: 0 };

  get current(): GitStats {
    return this.stats;
  }

  async refresh(folders: string[], now: number = Date.now()): Promise<GitStats> {
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    const since = midnight.toISOString();

    const roots = new Set<string>();
    for (const folder of new Set(folders)) {
      const root = (await git(folder, ['rev-parse', '--show-toplevel']))?.trim();
      if (root) roots.add(root);
    }

    const total: GitStats = { commits: 0, added: 0, removed: 0 };
    for (const root of roots) {
      const email = (await git(root, ['config', 'user.email']))?.trim();
      if (!email) continue;
      const out = await git(root, [
        'log',
        '--all',
        '--no-merges',
        `--since=${since}`,
        `--author=${email}`,
        '--numstat',
        '--pretty=format:@%H',
      ]);
      if (!out) continue;
      const s = parseNumstat(out);
      total.commits += s.commits;
      total.added += s.added;
      total.removed += s.removed;
    }
    this.stats = total;
    return total;
  }
}
