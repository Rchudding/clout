import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { CONFIG_DIR } from './constants.js';

export const SETTINGS_FILE = join(CONFIG_DIR, 'settings.json');

export const STAT_IDS = [
  'today',
  'week',
  'cost',
  'streak',
  'record',
  'score',
  'sessions',
  'agents',
  'edits',
  'hours',
  'commits',
  'lines',
  'github',
  'youtube',
  'twitch',
] as const;
export type StatId = (typeof STAT_IDS)[number];
export type StatPlace = 'bottom' | 'hover' | 'off';

/** Stats that come from token counts, hidden together by the "show tokens" privacy switch. */
export const TOKEN_STATS: StatId[] = ['today', 'week', 'cost', 'record', 'score'];

const Place = z.enum(['bottom', 'hover', 'off']);

const StatsSchema = z.object(
  Object.fromEntries(STAT_IDS.map((id) => [id, Place])) as Record<StatId, typeof Place>,
);

export const MIN_SLIDE_SECONDS = 20;

const ButtonSchema = z.object({
  label: z.string().trim().min(1).max(32),
  url: z
    .string()
    .trim()
    .max(512)
    .url()
    .refine((u) => u.startsWith('https://'), 'Links must start with https://'),
});

const ConnectSchema = z.object({
  github: z.object({
    username: z
      .string()
      .trim()
      .max(39)
      .regex(/^[A-Za-z0-9-]*$/),
  }),
  youtube: z.object({
    channelId: z
      .string()
      .trim()
      .max(64)
      .regex(/^[A-Za-z0-9_-]*$/),
    apiKey: z.string().trim().max(128),
  }),
  twitch: z.object({
    login: z
      .string()
      .trim()
      .max(25)
      .regex(/^[A-Za-z0-9_]*$/),
    clientId: z.string().trim().max(64),
    clientSecret: z.string().trim().max(128),
  }),
});

const PricesSchema = z.record(
  z.string().min(1).max(64),
  z.object({
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
    cachedInput: z.number().nonnegative().optional(),
  }),
);

export const DEFAULT_TITLE = '{tool} · Clout';

export const SettingsSchema = z.object({
  onboarded: z.boolean(),
  style: z.string().min(1).max(64),
  larp: z.boolean(),
  /** The card's bold title. {tool} becomes the tool in use, e.g. "Claude Code". */
  title: z.string().trim().min(2).max(64),
  stats: StatsSchema,
  slides: z.object({
    enabled: z.boolean(),
    seconds: z.number().int().min(MIN_SLIDE_SECONDS).max(600),
  }),
  buttons: z.array(ButtonSchema).max(2),
  connect: ConnectSchema,
  prices: PricesSchema,
  privacy: z.object({
    showProject: z.boolean(),
    showTokens: z.boolean(),
    quietHours: z.boolean(),
    quietStart: z.number().int().min(0).max(23),
    quietEnd: z.number().int().min(0).max(23),
  }),
  pausedUntil: z.number().int().nonnegative(),
});

export type Settings = z.infer<typeof SettingsSchema>;
export type Connect = Settings['connect'];

export const DEFAULT_SETTINGS: Settings = {
  onboarded: false,
  style: 'quiet',
  larp: false,
  title: DEFAULT_TITLE,
  stats: {
    today: 'bottom',
    week: 'bottom',
    cost: 'bottom',
    streak: 'bottom',
    record: 'off',
    score: 'hover',
    sessions: 'hover',
    agents: 'hover',
    edits: 'off',
    hours: 'off',
    commits: 'bottom',
    lines: 'off',
    github: 'off',
    youtube: 'off',
    twitch: 'off',
  },
  slides: { enabled: true, seconds: 30 },
  buttons: [],
  connect: {
    github: { username: '' },
    youtube: { channelId: '', apiKey: '' },
    twitch: { login: '', clientId: '', clientSecret: '' },
  },
  prices: {},
  privacy: {
    showProject: false,
    showTokens: true,
    quietHours: false,
    quietStart: 1,
    quietEnd: 7,
  },
  pausedUntil: 0,
};

/** Partial update shape accepted from the settings page. */
export const SettingsPatchSchema = z
  .object({
    onboarded: z.boolean(),
    style: z.string().min(1).max(64),
    larp: z.boolean(),
    title: SettingsSchema.shape.title,
    stats: StatsSchema.partial(),
    slides: SettingsSchema.shape.slides.partial(),
    buttons: SettingsSchema.shape.buttons,
    connect: z
      .object({
        github: ConnectSchema.shape.github.partial(),
        youtube: ConnectSchema.shape.youtube.partial(),
        twitch: ConnectSchema.shape.twitch.partial(),
      })
      .partial(),
    prices: PricesSchema,
    privacy: SettingsSchema.shape.privacy.partial(),
    pausedUntil: z.number().int().nonnegative(),
  })
  .partial()
  .strict();

export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

export function loadSettings(file: string = SETTINGS_FILE): Settings {
  if (!existsSync(file)) return structuredClone(DEFAULT_SETTINGS);
  try {
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Record<string, unknown>;
    const merged = mergeSettings(DEFAULT_SETTINGS, raw as SettingsPatch);
    const parsed = SettingsSchema.safeParse(merged);
    return parsed.success ? parsed.data : structuredClone(DEFAULT_SETTINGS);
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function mergeSettings(base: Settings, patch: SettingsPatch): Settings {
  const c = patch.connect ?? {};
  return {
    ...base,
    ...stripUndefined(patch),
    stats: { ...base.stats, ...stripUndefined(patch.stats ?? {}) },
    slides: { ...base.slides, ...stripUndefined(patch.slides ?? {}) },
    connect: {
      github: { ...base.connect.github, ...stripUndefined(c.github ?? {}) },
      youtube: { ...base.connect.youtube, ...stripUndefined(c.youtube ?? {}) },
      twitch: { ...base.connect.twitch, ...stripUndefined(c.twitch ?? {}) },
    },
    privacy: { ...base.privacy, ...stripUndefined(patch.privacy ?? {}) },
  } as Settings;
}

/** A copy safe to show in the browser: keys and secrets are blanked, with a flag saying they're set. */
export function publicSettings(
  s: Settings,
): Settings & { secretsSet: { youtube: boolean; twitch: boolean } } {
  const copy = structuredClone(s);
  copy.connect.youtube.apiKey = '';
  copy.connect.twitch.clientSecret = '';
  return {
    ...copy,
    secretsSet: { youtube: !!s.connect.youtube.apiKey, twitch: !!s.connect.twitch.clientSecret },
  };
}

export function saveSettings(settings: Settings, file: string = SETTINGS_FILE): void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf-8');
  renameSync(tmp, file);
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
