import { z } from 'zod';

export const ACTIVITY_KEYS = [
  'starting',
  'thinking',
  'coding',
  'terminal',
  'reading',
  'searching',
  'idle',
] as const;
export type ActivityKey = (typeof ACTIVITY_KEYS)[number];

const Line = z.string().trim().min(2).max(128);

/** A style file, as written by hand or by the settings page. */
export const StyleFileSchema = z.object({
  name: z.string().trim().min(1).max(40),
  author: z.string().trim().max(40).optional(),
  vibe: z.string().trim().max(60).optional(),
  lines: z.array(Line).min(1).max(100),
  activity: z
    .object(
      Object.fromEntries(
        ACTIVITY_KEYS.map((k) => [k, z.array(Line).min(1).max(50).optional()]),
      ) as {
        [K in ActivityKey]: z.ZodOptional<z.ZodArray<typeof Line>>;
      },
    )
    .strict()
    .optional(),
});

export type StyleFile = z.infer<typeof StyleFileSchema>;

export interface Style extends StyleFile {
  id: string;
  /** true for styles the user made or installed (stored in ~/.claude-presence/styles) */
  custom?: boolean;
}
