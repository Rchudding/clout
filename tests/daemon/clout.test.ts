import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  appendFileSync,
  rmSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Server } from 'node:http';
import { request } from 'node:http';
import {
  buildCard,
  previewCard,
  statValues,
  larpNumber,
  sevenify,
  formatTokens,
  inQuietHours,
  formatMoney,
  formatCount,
  type CardInput,
} from '../../src/daemon/card.js';
import {
  UsageTracker,
  EMPTY_USAGE,
  codexLine,
  geminiFile,
  dayKey,
  type DayStats,
} from '../../src/daemon/usage.js';
import { claudeCost, customCost } from '../../src/daemon/pricing.js';
import { parseNumstat } from '../../src/daemon/git.js';
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  loadSettings,
  saveSettings,
  publicSettings,
  SettingsPatchSchema,
  type Settings,
} from '../../src/shared/settings.js';
import {
  BUILTIN_STYLES,
  LARP_LINES,
  LARP_SLIDES,
  StyleFileSchema,
  saveCustomStyle,
  loadCustomStyles,
  deleteCustomStyle,
  getStyle,
} from '../../src/styles/index.js';
import { SessionRegistry } from '../../src/daemon/sessions.js';
import { createDaemonServer, type UiController } from '../../src/daemon/server.js';
import type { Session } from '../../src/shared/types.js';

const NOW = new Date('2026-12-08T15:00:00').getTime();

function session(over: Partial<Session> = {}): Session {
  return {
    sessionId: 's1',
    pid: 1,
    projectPath: '/x/Gelert',
    projectName: 'Gelert',
    details: 'Editing',
    smallImageKey: 'coding',
    smallImageText: 'Writing code',
    startedAt: NOW - 200 * 60_000,
    lastActivityAt: NOW,
    status: 'active',
    activityCounts: { edits: 0, commands: 0, searches: 0, reads: 0, thinks: 0 },
    ...over,
  };
}

const USAGE = {
  ...EMPTY_USAGE,
  tokensToday: 129_433_915,
  tokensWeek: 1_476_606_940,
  editsToday: 142,
  agentsLive: 5,
  costToday: 48.3,
  streak: 12,
  best: { day: '2026-11-30', tokens: 2_100_000_000 },
};

/** Old-style settings: today and week together on the bottom line, no slides. */
function classic(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  for (const id of Object.keys(s.stats) as Array<keyof Settings['stats']>) s.stats[id] = 'off';
  s.stats.today = 'bottom';
  s.stats.week = 'bottom';
  s.stats.sessions = 'hover';
  s.stats.agents = 'hover';
  s.slides.enabled = false;
  return s;
}

function input(over: Partial<CardInput> = {}): CardInput {
  return {
    sessions: [session()],
    settings: classic(),
    style: getStyle('doomer', '/nonexistent'),
    usage: USAGE,
    git: { commits: 4, added: 1204, removed: 330 },
    social: { github: 1204 },
    now: NOW,
    ...over,
  };
}

describe('number formatting', () => {
  it('formats tokens', () => {
    expect(formatTokens(129_433_915)).toBe('129M');
    expect(formatTokens(1_476_606_940)).toBe('1.48B');
    expect(formatTokens(2_000_000_000)).toBe('2B');
    expect(formatTokens(2_000_000_000, true)).toBe('2.00B');
    expect(formatTokens(12_340)).toBe('12K');
    expect(formatTokens(512)).toBe('512');
  });

  it('sevenify swaps the last digit only', () => {
    expect(sevenify('1.48B')).toBe('1.47B');
    expect(sevenify('2.00B')).toBe('2.07B');
    expect(sevenify('129M')).toBe('127M');
  });

  it('formats money and follower counts', () => {
    expect(formatMoney(4.183)).toBe('$4.18');
    expect(formatMoney(1204.4)).toBe('$1,204');
    expect(formatCount(1204)).toBe('1,204');
    expect(formatCount(12_400)).toBe('12.4K');
    expect(formatCount(2_000_000)).toBe('2M');
  });

  it('larp numbers always end in 7 and respect the floor', () => {
    for (const n of [0, 1, 3, 12, 999, 123_456]) {
      const v = larpNumber(n, 9, 17);
      expect(v % 10).toBe(7);
      expect(v).toBeGreaterThanOrEqual(17);
    }
  });
});

describe('card', () => {
  it('real mode shows real stats in the chosen slots', () => {
    const p = previewCard(input());
    expect(p.bottom).toBe('129M tokens today · 1.48B this week');
    expect(p.hover).toBe('1 session · 5 agents live');
    expect(BUILTIN_STYLES.find((s) => s.id === 'doomer')!.lines).toContain(p.top);
    expect(p.hidden).toBeNull();
  });

  it('larp mode: every stat number ends in 7 and lines come from the larp pool', () => {
    const settings = { ...classic(), larp: true };
    const values = statValues(input({ settings }));
    for (const text of Object.values(values)) {
      if (!text) continue;
      const digits = text.match(/\d/g)!;
      expect(digits[digits.length - 1]).toBe('7');
    }
    expect(LARP_LINES).toContain(previewCard(input({ settings })).top);
  });

  it('hides token stats when privacy says so', () => {
    const settings = mergeSettings(classic(), { privacy: { showTokens: false } });
    expect(previewCard(input({ settings })).bottom).toBe('Just getting started');
  });

  it('adds the project to the hover only when allowed', () => {
    expect(previewCard(input()).hover).not.toContain('Gelert');
    const settings = mergeSettings(classic(), { privacy: { showProject: true } });
    expect(previewCard(input({ settings })).hover).toContain('In Gelert');
  });

  it('returns no card when paused, in quiet hours, or with no sessions', () => {
    expect(buildCard(input({ settings: { ...classic(), pausedUntil: NOW + 1000 } }))).toBeNull();
    const quiet = mergeSettings(classic(), {
      privacy: { quietHours: true, quietStart: 14, quietEnd: 16 },
    });
    expect(buildCard(input({ settings: quiet }))).toBeNull();
    expect(buildCard(input({ sessions: [] }))).toBeNull();
    expect(buildCard(input())).not.toBeNull();
  });

  it('quiet hours wrap past midnight', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { privacy: { quietStart: 23, quietEnd: 7 } });
    expect(inQuietHours(2, s)).toBe(true);
    expect(inQuietHours(23, s)).toBe(true);
    expect(inQuietHours(12, s)).toBe(false);
  });

  it('slides rotate one stat at a time, every N seconds', () => {
    const settings = mergeSettings(classic(), {
      slides: { enabled: true, seconds: 30 },
      stats: { cost: 'bottom', streak: 'bottom' },
    });
    const p = previewCard(input({ settings }));
    expect(p.slides).toEqual([
      '129M tokens today',
      '1.48B this week',
      '$48.30 API value today',
      '12-day streak',
    ]);
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++)
      seen.add(previewCard(input({ settings, now: NOW + i * 30_000 })).bottom);
    expect(seen.size).toBe(4);
    expect(previewCard(input({ settings, now: NOW + 10_000 })).bottom).toBe(
      previewCard(input({ settings, now: NOW })).bottom,
    );
  });

  it('larp slides mix fake stats into the rotation', () => {
    const settings = mergeSettings(classic(), {
      larp: true,
      slides: { enabled: true, seconds: 20 },
    });
    const p = previewCard(input({ settings }));
    expect(p.slides.some((s) => LARP_SLIDES.includes(s))).toBe(true);
    for (const s of LARP_SLIDES) expect(s).toMatch(/7/);
  });

  it('shows new stats only when there is something to show', () => {
    const v = statValues(input());
    expect(v.commits).toBe('4 commits today');
    expect(v.lines).toBe('+1,204 / -330 lines today');
    expect(v.github).toBe('1,204 GitHub followers');
    expect(v.youtube).toBeNull();
    expect(v.record).toBe('Record: 2.1B in a day');
    expect(v.score).toMatch(/^Clout \d/);
    const none = statValues(
      input({ git: undefined, usage: { ...USAGE, costToday: 0, streak: 0, best: null } }),
    );
    expect(none.commits).toBeNull();
    expect(none.cost).toBeNull();
    expect(none.streak).toBeNull();
  });

  it('links the card to the Clout site', () => {
    expect(buildCard(input())!.url).toBe('https://clout-agx.pages.dev');
  });

  it('adds up to two buttons to the card', () => {
    const settings = mergeSettings(classic(), {
      buttons: [{ label: 'My site', url: 'https://example.com' }],
    });
    expect(buildCard(input({ settings }))!.buttons).toEqual([
      { label: 'My site', url: 'https://example.com' },
    ]);
    expect(buildCard(input())!.buttons).toBeUndefined();
    expect(
      SettingsPatchSchema.safeParse({ buttons: [{ label: 'x', url: 'http://insecure.example' }] })
        .success,
    ).toBe(false);
  });

  it('every card field fits Discord limits', () => {
    for (const style of BUILTIN_STYLES) {
      const card = buildCard(input({ style, settings: DEFAULT_SETTINGS }))!;
      for (const f of [card.details, card.state, card.largeImageText]) {
        expect(f.length).toBeGreaterThanOrEqual(2);
        expect(f.length).toBeLessThanOrEqual(128);
      }
    }
  });
});

describe('styles', () => {
  it('all built-in styles are valid style files', () => {
    for (const s of BUILTIN_STYLES) expect(StyleFileSchema.safeParse(s).success).toBe(true);
    expect(new Set(BUILTIN_STYLES.map((s) => s.id)).size).toBe(BUILTIN_STYLES.length);
  });

  it('saves, lists and deletes custom styles, skipping broken files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'styles-'));
    try {
      writeFileSync(join(dir, 'broken.json'), '{nope');
      const id = saveCustomStyle(
        { name: 'Peaky Grafters!', lines: ['By order of the main branch'] },
        dir,
      );
      expect(id).toBe('custom-peaky-grafters');
      const list = loadCustomStyles(dir);
      expect(list.map((s) => s.id)).toEqual(['custom-peaky-grafters']);
      expect(getStyle(id, dir).name).toBe('Peaky Grafters!');
      expect(deleteCustomStyle(id, dir)).toBe(true);
      expect(loadCustomStyles(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects lines over 128 characters', () => {
    expect(StyleFileSchema.safeParse({ name: 'x', lines: ['a'.repeat(129)] }).success).toBe(false);
  });
});

describe('settings', () => {
  it('round-trips and ignores junk on disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'settings-'));
    const file = join(dir, 'settings.json');
    try {
      saveSettings(
        mergeSettings(DEFAULT_SETTINGS, { style: 'villain', stats: { edits: 'bottom' } }),
        file,
      );
      const loaded = loadSettings(file);
      expect(loaded.style).toBe('villain');
      expect(loaded.stats.edits).toBe('bottom');
      expect(loaded.stats.today).toBe('bottom');
      writeFileSync(file, '{"style": 5}');
      expect(loadSettings(file)).toEqual(DEFAULT_SETTINGS);
      // settings saved by Presence v3 still load, with the new stats filled in
      writeFileSync(file, JSON.stringify({ style: 'doomer', stats: { today: 'hover' } }));
      expect(loadSettings(file).stats.today).toBe('hover');
      expect(loadSettings(file).stats.cost).toBe('bottom');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never sends keys and secrets to the page', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, {
      connect: {
        youtube: { channelId: 'UC123', apiKey: 'secret-key' },
        twitch: { clientSecret: 'shh' },
      },
    });
    const pub = publicSettings(s);
    expect(JSON.stringify(pub)).not.toContain('secret-key');
    expect(JSON.stringify(pub)).not.toContain('shh');
    expect(pub.secretsSet).toEqual({ youtube: true, twitch: true });
    expect(pub.connect.youtube.channelId).toBe('UC123');
  });

  it('patch schema refuses unknown keys', () => {
    expect(SettingsPatchSchema.safeParse({ evil: true }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ stats: { today: 'hover' } }).success).toBe(true);
  });
});

describe('usage tracker', () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'projects-'));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const line = (o: unknown) => JSON.stringify(o) + '\n';

  it('counts tokens once per message, edits once per tool call, incrementally', () => {
    const now = Date.now();
    const ts = new Date(now).toISOString();
    const proj = join(root, 'proj');
    mkdirSync(join(proj, 'sess', 'subagents'), { recursive: true });
    const file = join(proj, 'sess.jsonl');
    const usage = {
      input_tokens: 10,
      output_tokens: 20,
      cache_creation_input_tokens: 30,
      cache_read_input_tokens: 40,
    };
    writeFileSync(
      file,
      line({
        timestamp: ts,
        requestId: 'r1',
        message: { id: 'm1', usage, content: [{ type: 'tool_use', id: 't1', name: 'Edit' }] },
      }) +
        // same message streamed again: must not double count
        line({
          timestamp: ts,
          requestId: 'r1',
          message: { id: 'm1', usage, content: [{ type: 'tool_use', id: 't1', name: 'Edit' }] },
        }) +
        line({
          timestamp: ts,
          requestId: 'r2',
          message: { id: 'm2', usage, content: [{ type: 'tool_use', id: 't2', name: 'Bash' }] },
        }),
    );
    writeFileSync(join(proj, 'sess', 'subagents', 'agent-1.jsonl'), line({ timestamp: ts }));

    const t = new UsageTracker({ claudeDir: root, codexDirs: [], geminiDir: join(root, 'none') });
    t.scan(now);
    const snap = t.snapshot(now);
    expect(snap).toMatchObject({ tokensToday: 200, tokensWeek: 200, editsToday: 1, agentsLive: 1 });
    expect(snap.sourcesToday).toEqual({ claude: 200, codex: 0, gemini: 0 });

    // half-written line is held back until it is complete
    appendFileSync(
      file,
      '{"timestamp":"' + ts + '","requestId":"r3","message":{"id":"m3","usage":{"output_tokens":5}',
    );
    t.scan(now);
    expect(t.snapshot(now).tokensToday).toBe(200);
    appendFileSync(file, '}}\n');
    t.scan(now);
    expect(t.snapshot(now).tokensToday).toBe(205);
    expect(readFileSync(file, 'utf-8').length).toBeGreaterThan(0);
  });

  it('backfills history once, then streaks and records span old and new days', async () => {
    const now = new Date('2026-12-08T15:00:00').getTime();
    const day = (n: number) => new Date(now - n * 86_400_000).toISOString();
    const dir = mkdtempSync(join(tmpdir(), 'hist-'));
    const proj = join(dir, 'p');
    mkdirSync(proj, { recursive: true });
    const lines = [0, 1, 2, 9, 10, 11, 30]
      .map((n, i) =>
        line({
          timestamp: day(n),
          requestId: `r${i}`,
          message: {
            id: `m${i}`,
            model: 'claude-opus-5-5',
            usage: { output_tokens: n === 30 ? 1_000_000 : 1000 },
          },
        }),
      )
      .join('');
    writeFileSync(join(proj, 's.jsonl'), lines);
    const historyFile = join(dir, 'history.json');
    try {
      const t = new UsageTracker({
        claudeDir: dir,
        codexDirs: [],
        geminiDir: join(dir, 'none'),
        historyFile,
      });
      t.scan(now);
      await t.backfill(now);
      const s = t.snapshot(now);
      expect(s.historyReady).toBe(true);
      expect(s.streak).toBe(3);
      expect(s.best).toEqual({ day: dayKey(now - 30 * 86_400_000), tokens: 1_000_000 });
      expect(s.tokensAll).toBe(1_006_000);
      expect(s.costToday).toBeCloseTo((1000 * 20) / 1e6);

      // a restart reads the history file instead of the old logs
      const again = new UsageTracker({
        claudeDir: dir,
        codexDirs: [],
        geminiDir: join(dir, 'none'),
        historyFile,
      });
      again.scan(now);
      await again.backfill(now);
      expect(again.snapshot(now).tokensAll).toBe(1_006_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('other tools and pricing', () => {
  function collect() {
    const days = new Map<string, Partial<DayStats>>();
    const add = (d: string, part: Partial<DayStats>) => {
      const prev = days.get(d) ?? {};
      days.set(d, {
        tokens: (prev.tokens ?? 0) + (part.tokens ?? 0),
        cost: (prev.cost ?? 0) + (part.cost ?? 0),
      });
    };
    return { days, add };
  }

  it('prices Claude usage per model, cache writes and reads included', () => {
    expect(claudeCost('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6 })).toBeCloseTo(
      24,
    );
    expect(claudeCost('claude-sonnet-5-5', { cache_read_input_tokens: 1e6 })).toBeCloseTo(0.1);
    expect(
      claudeCost('claude-opus-5-5', {
        cache_creation_input_tokens: 2e6,
        cache_creation: { ephemeral_5m_input_tokens: 1e6, ephemeral_1h_input_tokens: 1e6 },
      }),
    ).toBeCloseTo(13);
    expect(claudeCost('sonnet', { output_tokens: 1e6 })).toBeCloseTo(10);
    expect(claudeCost('some-other-model', { output_tokens: 1e6 })).toBeNull();
  });

  it('reads Codex token events once each', () => {
    const { days, add } = collect();
    const state = { lastTotal: -1 };
    const ev = (total: number, last: number) =>
      JSON.stringify({
        timestamp: '2026-12-08T10:00:00Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { total_tokens: total },
            last_token_usage: { input_tokens: last - 10, output_tokens: 10, total_tokens: last },
          },
        },
      });
    codexLine(
      JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
      state,
      undefined,
      add,
    );
    codexLine(ev(100, 100), state, undefined, add);
    codexLine(ev(100, 100), state, undefined, add); // duplicate event
    codexLine(ev(250, 150), state, { 'gpt-5': { input: 1, output: 10 } }, add);
    const d = days.get('2026-12-08')!;
    expect(d.tokens).toBe(250);
    expect(d.cost).toBeCloseTo((140 * 1 + 10 * 10) / 1e6);
  });

  it('reads Gemini session files in both shapes without double counting cache', () => {
    const msg = {
      timestamp: '2026-12-08T10:00:00Z',
      tokens: { input: 100, cached: 60, output: 20, total: 120 },
    };
    for (const text of [
      JSON.stringify({ messages: [msg, { type: 'user' }] }),
      JSON.stringify([msg]),
      JSON.stringify(msg),
    ]) {
      const { days, add } = collect();
      geminiFile(text, undefined, add);
      expect(days.get('2026-12-08')!.tokens).toBe(120);
    }
    expect(
      customCost({ gemini: { input: 1, output: 2, cachedInput: 0.5 } }, 'gemini-3-pro', {
        input: 100,
        output: 20,
        cached: 60,
      }),
    ).toBeCloseTo((40 + 30 + 40) / 1e6);
  });

  it('parses git numstat output', () => {
    const out = '@abc\n10\t2\tsrc/a.ts\n-\t-\timg.png\n\n@def\n3\t0\tREADME.md\n';
    expect(parseNumstat(out)).toEqual({ commits: 2, added: 13, removed: 2 });
  });
});

describe('settings API lock', () => {
  let server: Server;
  let port = 0;
  const token = 'secret-token';
  const ui: UiController = {
    html: () => '<html>__PRESENCE_TOKEN__</html>',
    token,
    port: 0,
    getState: () => ({ ok: true }),
    patchSettings: () => ({ ok: true }),
    saveStyle: () => ({ ok: true, id: 'custom-x' }),
    deleteStyle: () => true,
  };

  beforeAll(async () => {
    server = createDaemonServer(
      new SessionRegistry(),
      () => ({ connected: true, uptime: 1, version: 't' }),
      ui,
    );
    await new Promise<void>((r) =>
      server.listen(0, '127.0.0.1', () => {
        const a = server.address();
        if (a && typeof a === 'object') port = a.port;
        r();
      }),
    );
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  function call(
    path: string,
    headers: Record<string, string> = {},
    method = 'GET',
  ): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: { host: `127.0.0.1:${port}`, ...headers },
        },
        (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on('error', reject);
      req.end();
    });
  }

  it('serves the page with the token filled in', async () => {
    const r = await call('/');
    expect(r.status).toBe(200);
    expect(r.body).toContain(token);
  });

  it('refuses the API without the token', async () => {
    expect((await call('/api/state')).status).toBe(403);
    expect((await call('/api/state', { 'x-presence-token': token })).status).toBe(200);
  });

  it('refuses other hostnames (DNS rebinding) and other websites', async () => {
    expect((await call('/', { host: 'evil.example:80' })).status).toBe(403);
    expect(
      (await call('/api/state', { 'x-presence-token': token, origin: 'https://evil.example' }))
        .status,
    ).toBe(403);
    expect((await call('/health', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('/health', { origin: `http://localhost:${port}` })).status).toBe(200);
  });
});

describe('card title', () => {
  it('fills in the tool and defaults to "Claude Code · Clout"', async () => {
    const { cardTitle } = await import('../../src/daemon/card.js');
    const { DEFAULT_SETTINGS } = await import('../../src/shared/settings.js');
    expect(cardTitle(DEFAULT_SETTINGS.title)).toBe('Claude Code · Clout');
    expect(cardTitle('Clout - using {tool} now', 'Codex')).toBe('Clout - using Codex now');
  });

  it('old settings files without a title still load', async () => {
    const { mergeSettings, SettingsSchema, DEFAULT_SETTINGS } =
      await import('../../src/shared/settings.js');
    const merged = mergeSettings(DEFAULT_SETTINGS, { style: 'doomer' });
    expect(SettingsSchema.safeParse(merged).success).toBe(true);
    expect(merged.title).toBe('{tool} · Clout');
  });
});
