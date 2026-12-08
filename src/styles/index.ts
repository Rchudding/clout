import {
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { CONFIG_DIR } from '../shared/constants.js';
import { BUILTIN_STYLES, QUIET_ID } from './builtin.js';
import { StyleFileSchema, type Style, type StyleFile } from './types.js';

export { BUILTIN_STYLES, LARP_LINES, LARP_SLIDES, QUIET_ID } from './builtin.js';
export type { Style, StyleFile, ActivityKey } from './types.js';
export { StyleFileSchema } from './types.js';

export const STYLES_DIR = join(CONFIG_DIR, 'styles');

/** Turns a style name into a file-safe id: "Peaky Grafters!" -> "peaky-grafters". */
export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'style'
  );
}

export function loadCustomStyles(dir: string = STYLES_DIR): Style[] {
  if (!existsSync(dir)) return [];
  const out: Style[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const parsed = StyleFileSchema.safeParse(JSON.parse(readFileSync(join(dir, name), 'utf-8')));
      if (!parsed.success) continue;
      const id = `custom-${slugify(name.replace(/\.json$/, ''))}`;
      out.push({ ...parsed.data, id, custom: true });
    } catch {
      // A broken file is skipped, never fatal
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function listStyles(dir: string = STYLES_DIR): Style[] {
  return [...BUILTIN_STYLES, ...loadCustomStyles(dir)];
}

export function getStyle(id: string, dir: string = STYLES_DIR): Style {
  return listStyles(dir).find((s) => s.id === id) ?? BUILTIN_STYLES.find((s) => s.id === QUIET_ID)!;
}

/** Saves a custom style and returns its id. Overwrites a style of the same name. */
export function saveCustomStyle(style: StyleFile, dir: string = STYLES_DIR): string {
  const parsed = StyleFileSchema.parse(style);
  mkdirSync(dir, { recursive: true });
  const slug = slugify(parsed.name);
  writeFileSync(join(dir, `${slug}.json`), JSON.stringify(parsed, null, 2), 'utf-8');
  return `custom-${slug}`;
}

export function deleteCustomStyle(id: string, dir: string = STYLES_DIR): boolean {
  if (!id.startsWith('custom-')) return false;
  const file = join(dir, `${slugify(id.slice('custom-'.length))}.json`);
  if (!existsSync(file)) return false;
  unlinkSync(file);
  return true;
}
