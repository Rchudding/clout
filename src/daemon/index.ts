import { writeFileSync, mkdirSync, watchFile } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../shared/config.js';
import {
  CONFIG_DIR,
  PID_FILE,
  STATUS_FILE,
  UPDATE_CHECK_INTERVAL,
  DEFAULT_DISCORD_CLIENT_ID,
} from '../shared/constants.js';
import {
  SETTINGS_FILE,
  SettingsPatchSchema,
  loadSettings,
  mergeSettings,
  saveSettings,
  publicSettings,
  type Settings,
} from '../shared/settings.js';
import {
  BUILTIN_STYLES,
  LARP_LINES,
  LARP_SLIDES,
  StyleFileSchema,
  deleteCustomStyle,
  getStyle,
  listStyles,
  saveCustomStyle,
} from '../styles/index.js';
import { SessionRegistry } from './sessions.js';
import { DiscordClient } from './discord.js';
import { createDaemonServer, type UiController } from './server.js';
import { UsageTracker } from './usage.js';
import { buildCard, previewCard, statValues, cloutScore } from './card.js';
import { GitTracker } from './git.js';
import { SocialTracker } from './social.js';
import { VERSION } from '../shared/version.js';
import { checkForUpdate } from '../shared/update-checker.js';
import type { DiscordActivity, UpdateCheckResult } from '../shared/types.js';
import uiHtml from '../ui/index.html';

const config = loadConfig();
const startTime = Date.now();
const USAGE_SCAN_INTERVAL = 60_000;
const MIN_DISCORD_GAP = 5_000; // Discord allows about 5 updates per 20 seconds
const SLIDE_TICK = 5_000;
const GIT_INTERVAL = 120_000;
const SOCIAL_INTERVAL = 15 * 60_000;

mkdirSync(CONFIG_DIR, { recursive: true });

let settings: Settings = loadSettings();
let latestUpdateCheck: UpdateCheckResult | null = null;

async function runUpdateCheck(): Promise<void> {
  try {
    latestUpdateCheck = await checkForUpdate(config.updateCheck);
  } catch {
    // Must never crash the daemon
  }
}

const registry = new SessionRegistry();
const discord = new DiscordClient(config.discordClientId);
const usage = new UsageTracker({
  historyFile: join(CONFIG_DIR, 'history.json'),
  prices: settings.prices,
});
const gitTracker = new GitTracker();
const social = new SocialTracker();

function refreshGit(): void {
  const folders = registry.getAllSessions().map((s) => s.projectPath);
  gitTracker
    .refresh(folders)
    .then(() => {
      writeStatus();
      updatePresence();
    })
    .catch(() => {});
}

function refreshSocial(): void {
  social
    .refresh(settings.connect)
    .then(() => {
      writeStatus();
      updatePresence();
    })
    .catch(() => {});
}

function refreshUsage(): void {
  try {
    usage.scan();
  } catch (err) {
    console.error('Usage scan failed:', err);
  }
}

function cardInput(now = Date.now()) {
  return {
    sessions: registry.getAllSessions(),
    settings,
    style: getStyle(settings.style),
    usage: usage.snapshot(now),
    git: gitTracker.current,
    social: social.current,
    now,
  };
}

// Discord rate-limits presence updates, so send only real changes, spaced out.
let lastSent = '';
let lastSentAt = 0;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

/** Writes the latest numbers for `clout status`; card text only, no keys. */
function writeStatus(): void {
  try {
    const input = cardInput();
    const real = statValues({ ...input, settings: { ...settings, larp: false } });
    writeFileSync(
      STATUS_FILE,
      JSON.stringify(
        {
          updatedAt: new Date().toISOString(),
          historyReady: input.usage.historyReady,
          score: cloutScore(input.usage, input.git),
          stats: real,
          followers: social.current,
          followerErrors: social.status,
        },
        null,
        2,
      ),
    );
  } catch {
    // status file is a convenience only
  }
}

function updatePresence(): void {
  if (pendingTimer) return;
  const wait = Math.max(0, lastSentAt + MIN_DISCORD_GAP - Date.now());
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    const activity: DiscordActivity | null = buildCard(cardInput());
    const key = JSON.stringify(activity);
    if (key === lastSent) return;
    lastSent = key;
    lastSentAt = Date.now();
    if (activity) void discord.setActivity(activity);
    else void discord.clearActivity();
  }, wait);
}

function applySettings(next: Settings): void {
  const connectChanged = JSON.stringify(next.connect) !== JSON.stringify(settings.connect);
  settings = next;
  usage.setPrices(settings.prices);
  saveSettings(settings);
  updatePresence();
  if (connectChanged) refreshSocial();
}

const ui: UiController = {
  html: () => uiHtml,
  token: randomBytes(24).toString('hex'),
  port: config.daemonPort,
  getState: () => {
    const input = cardInput();
    const real = statValues({ ...input, settings: { ...settings, larp: false } });
    const larp = statValues({ ...input, settings: { ...settings, larp: true } });
    return {
      version: VERSION,
      connected: discord.isConnected(),
      customApp: config.discordClientId !== DEFAULT_DISCORD_CLIENT_ID,
      sessions: input.sessions.length,
      settings: publicSettings(settings),
      styles: listStyles().map((s) => ({
        id: s.id,
        name: s.name,
        vibe: s.vibe ?? '',
        author: s.author ?? '',
        custom: !!s.custom,
        lines: s.lines,
      })),
      larpLines: LARP_LINES,
      larpSlides: LARP_SLIDES,
      stats: { real, larp },
      preview: previewCard(input),
      usage: input.usage,
      score: cloutScore(input.usage, input.git),
      git: input.git,
      social: { counts: social.current, errors: social.status },
    };
  },
  patchSettings: (body) => {
    const parsed = SettingsPatchSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid' };
    if (parsed.data.style && !listStyles().some((s) => s.id === parsed.data.style)) {
      return { ok: false, error: 'Unknown style' };
    }
    applySettings(mergeSettings(settings, parsed.data));
    return { ok: true };
  },
  saveStyle: (body) => {
    const parsed = StyleFileSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid' };
    if (BUILTIN_STYLES.some((s) => s.name.toLowerCase() === parsed.data.name.toLowerCase())) {
      return { ok: false, error: 'That name is taken by a built-in style' };
    }
    return { ok: true, id: saveCustomStyle(parsed.data) };
  },
  deleteStyle: (id) => {
    const ok = deleteCustomStyle(id);
    if (ok && settings.style === id) applySettings({ ...settings, style: 'quiet' });
    return ok;
  },
};

const server = createDaemonServer(
  registry,
  () => ({
    connected: discord.isConnected(),
    uptime: Math.floor((Date.now() - startTime) / 1000),
    version: VERSION,
    latestVersion: latestUpdateCheck?.latestVersion,
    updateAvailable: latestUpdateCheck?.updateAvailable,
  }),
  ui,
);

registry.onChange(updatePresence);

// Pick up settings changed outside the page (CLI, hand edits).
watchFile(SETTINGS_FILE, { interval: 2_000 }, () => {
  const next = loadSettings();
  const connectChanged = JSON.stringify(next.connect) !== JSON.stringify(settings.connect);
  settings = next;
  usage.setPrices(settings.prices);
  updatePresence();
  if (connectChanged) refreshSocial();
});

refreshUsage();
// The first start reads every old log once to build streaks and records.
setTimeout(() => {
  usage
    .backfill()
    .then(() => {
      writeStatus();
      updatePresence();
    })
    .catch((err) => console.error('History backfill failed:', err));
}, 3_000);
refreshGit();
refreshSocial();
// Slides: re-check the card often; only real changes reach Discord.
const slideInterval = setInterval(updatePresence, SLIDE_TICK);
const gitInterval = setInterval(refreshGit, GIT_INTERVAL);
const socialInterval = setInterval(refreshSocial, SOCIAL_INTERVAL);
const usageInterval = setInterval(() => {
  refreshUsage();
  writeStatus();
  updatePresence();
}, USAGE_SCAN_INTERVAL);

const staleInterval = setInterval(() => {
  registry.checkStaleSessions(config.idleTimeout, config.removeTimeout);
}, config.staleCheckInterval);

void runUpdateCheck();
const updateCheckInterval = setInterval(() => void runUpdateCheck(), UPDATE_CHECK_INTERVAL);

async function shutdown(): Promise<void> {
  console.log('Shutting down...');
  clearInterval(staleInterval);
  clearInterval(updateCheckInterval);
  clearInterval(usageInterval);
  clearInterval(slideInterval);
  clearInterval(gitInterval);
  clearInterval(socialInterval);
  if (pendingTimer) clearTimeout(pendingTimer);

  server.close();
  await discord.destroy();

  try {
    const { readFileSync, unlinkSync } = await import('node:fs');
    const filePid = parseInt(readFileSync(PID_FILE, 'utf-8').trim(), 10);
    if (filePid === process.pid) unlinkSync(PID_FILE);
  } catch {
    // PID file may not exist or already removed
  }

  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `Port ${config.daemonPort} is already in use: another Clout daemon is running. Exiting.`,
    );
    process.exit(0);
  }
  console.error('Server error:', err);
});

server.listen(config.daemonPort, '127.0.0.1', () => {
  // Written only once the port is ours, so a second daemon that loses the race can't overwrite it.
  writeFileSync(PID_FILE, process.pid.toString(), 'utf-8');
  console.log(`Daemon listening on http://127.0.0.1:${config.daemonPort}`);
});

discord.connect().catch((err) => {
  console.error('Initial Discord connection failed:', err);
});
