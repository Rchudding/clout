import type { Session, DiscordActivity } from '../shared/types.js';
import type { Settings, StatId } from '../shared/settings.js';
import { STAT_IDS, TOKEN_STATS } from '../shared/settings.js';
import { LARGE_IMAGE_KEY, LARGE_IMAGE_TEXT, SITE_URL } from '../shared/constants.js';
import { LARP_LINES, LARP_SLIDES, type Style, type ActivityKey } from '../styles/index.js';
import type { UsageSnapshot } from './usage.js';
import { getMostRecentSession, stablePick } from './resolver.js';

const MAX_FIELD = 128;
const SEP = ' · ';

export interface GitStats {
  commits: number;
  added: number;
  removed: number;
}

export interface SocialStats {
  github?: number;
  youtube?: number;
  twitch?: number;
}

/** Everything needed to draw the card, so the settings page can preview it too. */
export interface CardInput {
  sessions: Session[];
  settings: Settings;
  style: Style;
  usage: UsageSnapshot;
  git?: GitStats;
  social?: SocialStats;
  now: number;
}

export interface CardPreview {
  /** the bold title line */
  title: string;
  top: string;
  bottom: string;
  hover: string;
  /** every bottom-line slide in rotation order; one item when slides are off */
  slides: string[];
  slideIndex: number;
  hidden: 'paused' | 'quiet-hours' | 'no-sessions' | null;
}

export function isHidden(
  settings: Settings,
  sessions: Session[],
  now: number,
): CardPreview['hidden'] {
  if (settings.pausedUntil > now) return 'paused';
  if (settings.privacy.quietHours && inQuietHours(new Date(now).getHours(), settings)) {
    return 'quiet-hours';
  }
  if (sessions.length === 0) return 'no-sessions';
  return null;
}

export function inQuietHours(hour: number, settings: Settings): boolean {
  const { quietStart: s, quietEnd: e } = settings.privacy;
  if (s === e) return false;
  return s < e ? hour >= s && hour < e : hour >= s || hour < e;
}

/** Text for the card. Works with zero sessions so the preview always shows. */
export function previewCard(input: CardInput): CardPreview {
  const { sessions, settings, style, now } = input;
  const recent = getMostRecentSession(sessions);
  const seed = sessions.length ? Math.min(...sessions.map((s) => s.startedAt)) : 0;

  let pool: string[];
  if (settings.larp) pool = LARP_LINES;
  else {
    const key = (recent?.smallImageKey ?? 'thinking') as ActivityKey;
    pool = style.activity?.[key] ?? style.lines;
  }
  const top = stablePick(pool, seed, now);

  const values = statValues(input);
  const slot = (place: string) =>
    STAT_IDS.filter((id) => settings.stats[id] === place)
      .filter((id) => settings.privacy.showTokens || !TOKEN_STATS.includes(id))
      .map((id) => values[id])
      .filter((v): v is string => !!v);

  const bottomStats = slot('bottom');
  let slides: string[];
  if (settings.slides.enabled) {
    slides = settings.larp ? interleave(bottomStats, LARP_SLIDES) : bottomStats;
  } else {
    slides = [packLine(bottomStats)];
  }
  if (slides.length === 0 || !slides[0]) slides = ['Just getting started'];
  const slideIndex = Math.floor(now / (settings.slides.seconds * 1000)) % slides.length;

  const hoverParts = slot('hover');
  if (settings.privacy.showProject && recent) hoverParts.unshift(`In ${recent.projectName}`);

  return {
    title: cardTitle(settings.title),
    top: fit(top),
    bottom: fit(slides[slideIndex]!),
    hover: fit(packLine(hoverParts) || LARGE_IMAGE_TEXT),
    slides: slides.map(fit),
    slideIndex,
    hidden: isHidden(settings, sessions, now),
  };
}

export function buildCard(input: CardInput): DiscordActivity | null {
  const preview = previewCard(input);
  if (preview.hidden) return null;
  const recent = getMostRecentSession(input.sessions)!;
  const startedAt = Math.min(...input.sessions.map((s) => s.startedAt));
  return {
    name: preview.title,
    details: preview.top,
    state: preview.bottom,
    largeImageKey: LARGE_IMAGE_KEY,
    largeImageText: preview.hover,
    smallImageKey: recent.smallImageKey,
    smallImageText: fit(recent.smallImageText || 'Working'),
    startTimestamp: startedAt,
    buttons: input.settings.buttons.length ? input.settings.buttons.slice(0, 2) : undefined,
    url: SITE_URL,
  };
}

/** The card's bold title, with {tool} filled in. Only Claude Code sessions show a card for now. */
export function cardTitle(template: string, tool = 'Claude Code'): string {
  return fit(template.replaceAll('{tool}', tool));
}

/** The Clout Score: a single number that goes up with tokens, streak, commits and edits. */
export function cloutScore(usage: UsageSnapshot, git?: GitStats): number {
  return Math.floor(
    Math.sqrt(usage.tokensWeek / 1e6) * 10 +
      usage.streak * 15 +
      (git?.commits ?? 0) * 5 +
      usage.editsToday,
  );
}

/** Text for every stat. null means there's nothing to show yet (not set up, or zero). */
export function statValues(input: CardInput): Record<StatId, string | null> {
  const { sessions, usage, settings, git, social, now } = input;
  const larp = settings.larp;
  const started = sessions.length ? Math.min(...sessions.map((s) => s.startedAt)) : now;
  let minutes = Math.max(0, Math.floor((now - started) / 60_000));

  let today = usage.tokensToday;
  let week = Math.max(usage.tokensWeek, today);
  let sessionCount = sessions.length;
  let agents = usage.agentsLive;
  let edits = usage.editsToday;
  let cost = usage.costToday;
  let streak = usage.streak;
  let best = usage.best?.tokens ?? 0;
  let score = cloutScore(usage, git);
  let commits = git?.commits ?? 0;
  let added = git?.added ?? 0;
  let removed = git?.removed ?? 0;
  let gh = social?.github;
  let yt = social?.youtube;
  let tw = social?.twitch;

  if (larp) {
    today = larpNumber(today, 15, 1_000_000_000);
    week = larpNumber(week, 18, 20_000_000_000);
    sessionCount = larpNumber(sessionCount, 5, 7);
    agents = larpNumber(agents, 9, 17);
    edits = larpNumber(edits, 9, 337);
    minutes = minutes - (minutes % 10) + 7;
    cost = larpNumber(cost, 15, 1_777);
    streak = larpNumber(streak, 3, 47);
    best = larpNumber(best, 15, 5_000_000_000);
    score = larpNumber(score, 9, 9_007);
    commits = larpNumber(commits, 7, 27);
    added = larpNumber(added, 9, 4_007);
    removed = larpNumber(removed, 9, 1_207);
    if (gh !== undefined) gh = larpNumber(gh, 20, 10_007);
    if (yt !== undefined) yt = larpNumber(yt, 20, 100_007);
    if (tw !== undefined) tw = larpNumber(tw, 20, 20_007);
  }

  const tokenText = (n: number) => (larp ? sevenify(formatTokens(n, true)) : formatTokens(n));
  const count = (n: number) => n.toLocaleString('en-GB');
  const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;
  const followers = (n: number | undefined, label: string) =>
    n === undefined ? null : `${larp ? sevenify(formatCount(n, true)) : formatCount(n)} ${label}`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const priced = cost > 0;

  return {
    today: `${tokenText(today)} tokens today`,
    week: `${tokenText(week)} this week`,
    cost: priced ? `${formatMoney(cost)} API value today` : null,
    streak: streak > 0 ? `${streak}-day streak` : null,
    record: best > 0 ? `Record: ${tokenText(best)} in a day` : null,
    score: `Clout ${count(score)}`,
    sessions: plural(sessionCount, 'session', 'sessions'),
    agents: `${plural(agents, 'agent', 'agents')} live`,
    edits: `${plural(edits, 'edit', 'edits')} today`,
    hours: h > 0 ? `${h}h ${m}m deep` : `${m}m deep`,
    commits: commits > 0 ? `${plural(commits, 'commit', 'commits')} today` : null,
    lines: added + removed > 0 ? `+${count(added)} / -${count(removed)} lines today` : null,
    github: followers(gh, gh === 1 ? 'GitHub follower' : 'GitHub followers'),
    youtube: followers(yt, yt === 1 ? 'YouTube sub' : 'YouTube subs'),
    twitch: followers(tw, tw === 1 ? 'Twitch follower' : 'Twitch followers'),
  };
}

/**
 * Larp numbers: scaled up, never below a floor, and always ending in 7.
 * The 7 is the tell: anyone who knows the tool can spot a Larp card.
 */
export function larpNumber(n: number, multiplier: number, floor: number): number {
  const v = Math.max(floor, Math.round(n * multiplier));
  return v - (v % 10) + 7;
}

/** Replaces the last digit of a formatted number with 7: "1.48B" -> "1.47B". */
export function sevenify(text: string): string {
  return text.replace(/\d(?=\D*$)/, '7');
}

/** 1480000000 -> "1.48B". keepZeros keeps "2.00B" whole, so Larp can swap its last digit. */
export function formatTokens(n: number, keepZeros = false): string {
  const t = keepZeros ? (x: string) => x : trimZeros;
  if (n >= 1e9) return `${t((n / 1e9).toFixed(2))}B`;
  if (n >= 1e6) return `${t((n / 1e6).toFixed(n >= 1e8 ? 0 : 1))}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

/** Follower counts: exact under 10,000, then 12.4K / 1.2M. */
export function formatCount(n: number, keepZeros = false): string {
  if (n < 10_000) return n.toLocaleString('en-GB');
  const t = keepZeros ? (x: string) => x : trimZeros;
  if (n >= 1e6) return `${t((n / 1e6).toFixed(1))}M`;
  return `${t((n / 1e3).toFixed(1))}K`;
}

/** $4.18 under a hundred, $1,204 above. */
export function formatMoney(n: number): string {
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString('en-GB')}`;
}

function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

/** Joins as many parts as fit in one card field. */
function packLine(parts: string[]): string {
  let out = '';
  for (const part of parts) {
    const next = out ? `${out}${SEP}${part}` : part;
    if (next.length > MAX_FIELD) break;
    out = next;
  }
  return out;
}

/** Real stats first, one fake slide after every two real ones. */
function interleave(real: string[], fake: string[]): string[] {
  const out: string[] = [];
  let f = 0;
  real.forEach((r, i) => {
    out.push(r);
    if (i % 2 === 1 && f < fake.length) out.push(fake[f++]!);
  });
  while (out.length < 4 && f < fake.length) out.push(fake[f++]!);
  return out;
}

function fit(text: string): string {
  const t = text.trim();
  if (t.length < 2) return 'Working';
  return t.length > MAX_FIELD ? `${t.slice(0, MAX_FIELD - 1)}…` : t;
}
