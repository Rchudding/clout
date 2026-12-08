import {
  readdirSync,
  statSync,
  openSync,
  readSync,
  closeSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  createReadStream,
  existsSync,
} from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, sep, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { claudeCost, customCost, type ClaudeUsage, type CustomPrices } from './pricing.js';

export const PROJECTS_DIR = join(homedir(), '.claude', 'projects');
export const CODEX_DIRS = [
  join(homedir(), '.codex', 'sessions'),
  join(homedir(), '.codex', 'archived_sessions'),
];
export const GEMINI_DIR = join(homedir(), '.gemini', 'tmp');

const LIVE_DAYS = 8; // today plus the 7 before it
const DAY_MS = 86_400_000;
const AGENT_LIVE_MS = 90_000;
const MAX_SEEN = 400_000;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export type Source = 'claude' | 'codex' | 'gemini';

export interface DayStats {
  tokens: number;
  cost: number;
  edits: number;
  claude: number;
  codex: number;
  gemini: number;
}

export interface UsageSnapshot {
  tokensToday: number;
  tokensWeek: number;
  editsToday: number;
  agentsLive: number;
  costToday: number;
  costWeek: number;
  costAll: number;
  tokensAll: number;
  sourcesToday: Record<Source, number>;
  /** Days in a row with any tokens. Today counts once it has some. */
  streak: number;
  best: { day: string; tokens: number } | null;
  /** false while the first full history pass is still running */
  historyReady: boolean;
}

export const EMPTY_USAGE: UsageSnapshot = {
  tokensToday: 0,
  tokensWeek: 0,
  editsToday: 0,
  agentsLive: 0,
  costToday: 0,
  costWeek: 0,
  costAll: 0,
  tokensAll: 0,
  sourcesToday: { claude: 0, codex: 0, gemini: 0 },
  streak: 0,
  best: null,
  historyReady: false,
};

interface History {
  version: 1;
  /** last closed day included, or null before the first backfill */
  through: string | null;
  days: Record<string, DayStats>;
}

export interface TrackerOptions {
  claudeDir?: string;
  codexDirs?: string[];
  geminiDir?: string;
  historyFile?: string;
  prices?: CustomPrices;
}

/** What a log line adds to a day. */
type Add = (day: string, part: Partial<DayStats>) => void;

interface CodexFileState {
  lastTotal: number;
  model?: string;
}

interface Dedupe {
  messages: Set<string>;
  tools: Set<string>;
}

/**
 * Reads the local logs of Claude Code, Codex and Gemini CLI and keeps daily totals of
 * tokens, API value and edits. Recent days are read incrementally from the logs; older
 * days live in a small history file so a restart doesn't re-read gigabytes of logs.
 * Nothing read here ever leaves the machine.
 *
 * Token totals include cache reads and writes, the same figure the APIs bill on.
 */
export class UsageTracker {
  private readonly claudeDir: string;
  private readonly codexDirs: string[];
  private readonly geminiDir: string;
  private readonly historyFile: string | null;
  private prices: CustomPrices | undefined;

  private live = new Map<string, DayStats>();
  private gemini = new Map<string, { mtime: number; days: Map<string, DayStats> }>();
  private offsets = new Map<string, number>();
  private codexState = new Map<string, CodexFileState>();
  private dedupe: Dedupe = { messages: new Set(), tools: new Set() };
  private history: History = { version: 1, through: null, days: {} };
  private agentsLive = 0;
  private backfilling = false;
  private ready = false;

  constructor(opts: TrackerOptions | string = {}) {
    const o = typeof opts === 'string' ? { claudeDir: opts } : opts;
    this.claudeDir = o.claudeDir ?? PROJECTS_DIR;
    this.codexDirs = o.codexDirs ?? CODEX_DIRS;
    this.geminiDir = o.geminiDir ?? GEMINI_DIR;
    this.historyFile = o.historyFile ?? null;
    this.prices = o.prices;
    this.loadHistory();
  }

  setPrices(prices: CustomPrices | undefined): void {
    this.prices = prices;
  }

  get historyReady(): boolean {
    return this.ready;
  }

  /** Reads what's new in recent logs. Cheap enough to run every minute. */
  scan(now: number = Date.now()): void {
    const liveStart = dayKey(now - (LIVE_DAYS - 1) * DAY_MS);
    const cutoffMs = startOfDay(now - (LIVE_DAYS - 1) * DAY_MS);
    const add = this.adder(this.live, (d) => d >= liveStart);
    let agents = 0;

    for (const file of listFiles(this.claudeDir, '.jsonl')) {
      const st = safeStat(file);
      if (!st || st.mtimeMs < cutoffMs) continue;
      if (file.includes(`${sep}subagents${sep}`) && now - st.mtimeMs < AGENT_LIVE_MS) agents++;
      this.readNew(file, st.size, (line) => claudeLine(line, this.dedupe, add));
    }
    for (const dir of this.codexDirs) {
      for (const file of listFiles(dir, '.jsonl')) {
        const st = safeStat(file);
        if (!st || st.mtimeMs < cutoffMs) continue;
        const state = this.codexState.get(file) ?? { lastTotal: -1 };
        this.codexState.set(file, state);
        this.readNew(file, st.size, (line) => codexLine(line, state, this.prices, add));
      }
    }
    for (const file of listFiles(this.geminiDir, '.json', 'chats')) {
      const st = safeStat(file);
      if (!st || st.mtimeMs < cutoffMs) continue;
      const known = this.gemini.get(file);
      if (known && known.mtime === st.mtimeMs) continue;
      const days = new Map<string, DayStats>();
      try {
        geminiFile(
          readFileSync(file, 'utf-8'),
          this.prices,
          this.adder(days, (d) => d >= liveStart),
        );
      } catch {
        continue;
      }
      this.gemini.set(file, { mtime: st.mtimeMs, days });
    }

    this.agentsLive = agents;
    this.roll(liveStart);
  }

  /**
   * Fills the history file with every closed day the logs still hold. Runs once on the
   * first start, and again after the daemon has been off for a while, without blocking.
   */
  async backfill(now: number = Date.now()): Promise<void> {
    if (this.backfilling) return;
    const liveStart = dayKey(now - (LIVE_DAYS - 1) * DAY_MS);
    const from = this.history.through;
    if (from && nextDay(from) >= liveStart) {
      this.ready = true;
      return;
    }
    this.backfilling = true;
    const days = new Map<string, DayStats>();
    const add = this.adder(days, (d) => d < liveStart && (!from || d > from));
    const minMtime = from ? startOfDay(Date.parse(`${nextDay(from)}T12:00:00`)) : 0;
    const dedupe: Dedupe = { messages: new Set(), tools: new Set() };

    try {
      for (const file of listFiles(this.claudeDir, '.jsonl')) {
        if (!(await newerThan(file, minMtime))) continue;
        await eachLine(file, (line) => claudeLine(line, dedupe, add));
      }
      for (const dir of this.codexDirs) {
        for (const file of listFiles(dir, '.jsonl')) {
          if (!(await newerThan(file, minMtime))) continue;
          const state: CodexFileState = { lastTotal: -1 };
          await eachLine(file, (line) => codexLine(line, state, this.prices, add));
        }
      }
      for (const file of listFiles(this.geminiDir, '.json', 'chats')) {
        if (!(await newerThan(file, minMtime))) continue;
        try {
          geminiFile(await readFile(file, 'utf-8'), this.prices, add);
        } catch {
          // skip unreadable session files
        }
      }
      for (const [day, s] of days) this.history.days[day] = sumStats(this.history.days[day], s);
      this.history.through = prevDay(liveStart);
      this.saveHistory();
    } finally {
      this.backfilling = false;
      this.ready = true;
    }
  }

  snapshot(now: number = Date.now()): UsageSnapshot {
    const today = dayKey(now);
    const t = this.dayStats(today);

    let tokensWeek = 0;
    let costWeek = 0;
    for (let i = 0; i < 7; i++) {
      const s = this.dayStats(dayKey(now - i * DAY_MS));
      tokensWeek += s.tokens;
      costWeek += s.cost;
    }

    const all = this.allDays(now);
    let tokensAll = 0;
    let costAll = 0;
    let best: UsageSnapshot['best'] = null;
    for (const [d, s] of all) {
      tokensAll += s.tokens;
      costAll += s.cost;
      if (s.tokens > 0 && (!best || s.tokens > best.tokens)) best = { day: d, tokens: s.tokens };
    }

    let streak = 0;
    for (let i = t.tokens > 0 ? 0 : 1; i < 3650; i++) {
      if ((all.get(dayKey(now - i * DAY_MS))?.tokens ?? 0) > 0) streak++;
      else break;
    }

    return {
      tokensToday: t.tokens,
      tokensWeek,
      editsToday: t.edits,
      agentsLive: this.agentsLive,
      costToday: t.cost,
      costWeek,
      costAll,
      tokensAll,
      sourcesToday: { claude: t.claude, codex: t.codex, gemini: t.gemini },
      streak,
      best,
      historyReady: this.ready,
    };
  }

  /** Daily totals, oldest first. */
  days(now: number = Date.now()): Array<{ day: string } & DayStats> {
    return [...this.allDays(now)]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, s]) => ({ day, ...s }));
  }

  private dayStats(d: string): DayStats {
    let s = sumStats(this.live.get(d), undefined);
    for (const g of this.gemini.values()) s = sumStats(s, g.days.get(d));
    return s;
  }

  private allDays(now: number): Map<string, DayStats> {
    const liveStart = dayKey(now - (LIVE_DAYS - 1) * DAY_MS);
    const out = new Map<string, DayStats>();
    for (const [d, s] of Object.entries(this.history.days)) if (d < liveStart) out.set(d, s);
    const liveDays = new Set(this.live.keys());
    for (const g of this.gemini.values()) for (const d of g.days.keys()) liveDays.add(d);
    for (const d of liveDays) out.set(d, sumStats(out.get(d), this.dayStats(d)));
    return out;
  }

  /** Days that fall out of the live window move into the history file. */
  private roll(liveStart: string): void {
    const old = new Set<string>();
    for (const d of this.live.keys()) if (d < liveStart) old.add(d);
    for (const g of this.gemini.values())
      for (const d of g.days.keys()) if (d < liveStart) old.add(d);
    if (old.size && this.ready && !this.backfilling) {
      for (const d of old) {
        this.history.days[d] = sumStats(this.history.days[d], this.dayStats(d));
        if (!this.history.through || d > this.history.through) this.history.through = d;
        this.live.delete(d);
        for (const g of this.gemini.values()) g.days.delete(d);
      }
      this.saveHistory();
    }
    if (this.dedupe.messages.size > MAX_SEEN) this.dedupe.messages.clear();
    if (this.dedupe.tools.size > MAX_SEEN) this.dedupe.tools.clear();
  }

  private adder(target: Map<string, DayStats>, accept: (day: string) => boolean): Add {
    return (day, part) => {
      if (!accept(day)) return;
      target.set(day, sumStats(target.get(day), part));
    };
  }

  /** Feeds complete new lines to `each`; a half-written last line waits for the next scan. */
  private readNew(file: string, size: number, each: (line: string) => void): void {
    const from = this.offsets.get(file) ?? 0;
    if (size < from) {
      this.offsets.set(file, 0); // truncated or replaced: start again next scan
      return;
    }
    if (size === from) return;
    const length = size - from;
    const buf = Buffer.alloc(length);
    let fd: number;
    try {
      fd = openSync(file, 'r');
    } catch {
      return;
    }
    try {
      readSync(fd, buf, 0, length, from);
    } finally {
      closeSync(fd);
    }
    const lastNewline = buf.lastIndexOf(0x0a);
    if (lastNewline === -1) return;
    for (const line of buf.subarray(0, lastNewline).toString('utf-8').split('\n')) each(line);
    this.offsets.set(file, from + lastNewline + 1);
  }

  private loadHistory(): void {
    if (!this.historyFile || !existsSync(this.historyFile)) return;
    try {
      const h = JSON.parse(readFileSync(this.historyFile, 'utf-8')) as History;
      if (h.version === 1 && h.days && typeof h.days === 'object') this.history = h;
    } catch {
      // a broken history file is rebuilt by the next backfill
    }
  }

  private saveHistory(): void {
    if (!this.historyFile) return;
    try {
      mkdirSync(dirname(this.historyFile), { recursive: true });
      const tmp = `${this.historyFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.history));
      renameSync(tmp, this.historyFile);
    } catch {
      // history is a cache; losing a write only means a slower next start
    }
  }
}

// ---------- log formats ----------

interface ClaudeEntry {
  timestamp?: string;
  requestId?: string;
  message?: {
    id?: string;
    model?: string;
    usage?: ClaudeUsage;
    content?: Array<{ type?: string; id?: string; name?: string }> | string;
  };
}

/** One line of a Claude Code session log (~/.claude/projects/**.jsonl). */
export function claudeLine(line: string, dedupe: Dedupe, add: Add): void {
  if (!line.includes('"usage"') && !line.includes('"tool_use"')) return;
  let entry: ClaudeEntry;
  try {
    entry = JSON.parse(line) as ClaudeEntry;
  } catch {
    return;
  }
  if (!entry.timestamp || !entry.message) return;
  const ts = Date.parse(entry.timestamp);
  if (Number.isNaN(ts)) return;
  const day = dayKey(ts);

  const usage = entry.message.usage;
  const key = `${entry.message.id ?? ''}:${entry.requestId ?? ''}`;
  if (usage && key !== ':' && !dedupe.messages.has(key)) {
    dedupe.messages.add(key);
    const total =
      (usage.input_tokens ?? 0) +
      (usage.output_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0);
    if (total > 0) {
      add(day, { tokens: total, claude: total, cost: claudeCost(entry.message.model, usage) ?? 0 });
    }
  }

  const content = entry.message.content;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (block?.type !== 'tool_use' || !block.id || !block.name) continue;
      if (!EDIT_TOOLS.has(block.name) || dedupe.tools.has(block.id)) continue;
      dedupe.tools.add(block.id);
      add(day, { edits: 1 });
    }
  }
}

interface CodexEntry {
  timestamp?: string;
  type?: string;
  payload?: {
    type?: string;
    model?: string;
    info?: {
      total_token_usage?: { total_tokens?: number };
      last_token_usage?: {
        input_tokens?: number;
        cached_input_tokens?: number;
        output_tokens?: number;
        reasoning_output_tokens?: number;
        total_tokens?: number;
      };
    } | null;
  };
}

/**
 * One line of a Codex CLI rollout (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl).
 * Token counts come from "token_count" events. The same event can be written twice,
 * so an event whose running total hasn't moved is skipped.
 */
export function codexLine(
  line: string,
  state: CodexFileState,
  prices: CustomPrices | undefined,
  add: Add,
): void {
  if (!line.includes('token_count') && !line.includes('turn_context')) return;
  let entry: CodexEntry;
  try {
    entry = JSON.parse(line) as CodexEntry;
  } catch {
    return;
  }
  if (entry.type === 'turn_context' && entry.payload?.model) {
    state.model = entry.payload.model;
    return;
  }
  if (entry.type !== 'event_msg' || entry.payload?.type !== 'token_count') return;
  const info = entry.payload.info;
  const last = info?.last_token_usage;
  if (!last || !entry.timestamp) return;
  const running = info?.total_token_usage?.total_tokens;
  if (running !== undefined) {
    if (running === state.lastTotal) return;
    state.lastTotal = running;
  }
  const ts = Date.parse(entry.timestamp);
  if (Number.isNaN(ts)) return;
  const input = last.input_tokens ?? 0;
  const output = (last.output_tokens ?? 0) + (last.reasoning_output_tokens ?? 0);
  const total = last.total_tokens ?? input + output;
  if (total <= 0) return;
  const cost =
    customCost(prices, state.model, { input, output, cached: last.cached_input_tokens ?? 0 }) ?? 0;
  add(dayKey(ts), { tokens: total, codex: total, cost });
}

interface GeminiMessage {
  timestamp?: string;
  model?: string;
  tokens?: {
    input?: number;
    output?: number;
    cached?: number;
    thoughts?: number;
    tool?: number;
    total?: number;
  };
}

/**
 * One Gemini CLI session file (~/.gemini/tmp/<project>/chats/session-*.json). Newer
 * builds write one JSON object with a messages array; older ones a plain array or JSONL.
 * "cached" is part of "input", so it is never added on top.
 */
export function geminiFile(text: string, prices: CustomPrices | undefined, add: Add): void {
  let messages: GeminiMessage[] = [];
  const trimmed = text.trim();
  try {
    const parsed = JSON.parse(trimmed) as
      | ({ messages?: GeminiMessage[] } & GeminiMessage)
      | GeminiMessage[];
    if (Array.isArray(parsed)) messages = parsed;
    else if (Array.isArray(parsed.messages)) messages = parsed.messages;
    else messages = [parsed]; // a one-line JSONL file
  } catch {
    for (const line of trimmed.split('\n')) {
      try {
        messages.push(JSON.parse(line) as GeminiMessage);
      } catch {
        // skip
      }
    }
  }
  for (const m of messages) {
    const t = m?.tokens;
    if (!t || !m.timestamp) continue;
    const ts = Date.parse(m.timestamp);
    if (Number.isNaN(ts)) continue;
    const input = t.input ?? 0;
    const output = (t.output ?? 0) + (t.thoughts ?? 0);
    const total = t.total ?? input + output + (t.tool ?? 0);
    if (total <= 0) continue;
    const cost = customCost(prices, m.model, { input, output, cached: t.cached ?? 0 }) ?? 0;
    add(dayKey(ts), { tokens: total, gemini: total, cost });
  }
}

// ---------- helpers ----------

function sumStats(a: Partial<DayStats> | undefined, b: Partial<DayStats> | undefined): DayStats {
  return {
    tokens: (a?.tokens ?? 0) + (b?.tokens ?? 0),
    cost: (a?.cost ?? 0) + (b?.cost ?? 0),
    edits: (a?.edits ?? 0) + (b?.edits ?? 0),
    claude: (a?.claude ?? 0) + (b?.claude ?? 0),
    codex: (a?.codex ?? 0) + (b?.codex ?? 0),
    gemini: (a?.gemini ?? 0) + (b?.gemini ?? 0),
  };
}

function safeStat(file: string): { size: number; mtimeMs: number } | null {
  try {
    const st = statSync(file);
    return { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

async function newerThan(file: string, minMtime: number): Promise<boolean> {
  if (minMtime <= 0) return true;
  try {
    return (await stat(file)).mtimeMs >= minMtime;
  } catch {
    return false;
  }
}

async function eachLine(file: string, each: (line: string) => void): Promise<void> {
  try {
    const rl = createInterface({
      input: createReadStream(file, { encoding: 'utf-8' }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) each(line);
  } catch {
    // unreadable file: skip it
  }
}

/** Lists files with an extension under dir. With `parent`, only files in a folder of that name. */
function listFiles(dir: string, ext: string, parent?: string): string[] {
  const out: string[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(full, ext, parent));
    else if (e.isFile() && e.name.endsWith(ext) && (!parent || basename(dir) === parent))
      out.push(full);
  }
  return out;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function nextDay(day: string): string {
  return dayKey(Date.parse(`${day}T12:00:00`) + DAY_MS);
}

function prevDay(day: string): string {
  return dayKey(Date.parse(`${day}T12:00:00`) - DAY_MS);
}

/** Local calendar day as YYYY-MM-DD, so days sort as text. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}
