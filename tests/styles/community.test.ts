import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StyleFileSchema, BUILTIN_STYLES } from '../../src/styles/index.js';

const DIR = join(__dirname, '..', '..', 'styles', 'community');
const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));

describe('community styles', () => {
  it('has the template and at least one style', () => {
    expect(files).toContain('_template.json');
    expect(files.length).toBeGreaterThan(1);
  });

  for (const file of files) {
    it(`${file} is a valid style`, () => {
      const raw = JSON.parse(readFileSync(join(DIR, file), 'utf-8')) as unknown;
      const parsed = StyleFileSchema.safeParse(raw);
      if (!parsed.success)
        throw new Error(
          `${file}: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`,
        );
      if (file === '_template.json') return;
      const name = parsed.data.name.toLowerCase();
      expect(
        BUILTIN_STYLES.some((s) => s.name.toLowerCase() === name),
        `${file}: name clashes with a built-in style`,
      ).toBe(false);
      expect(new Set(parsed.data.lines).size, `${file}: repeated lines`).toBe(
        parsed.data.lines.length,
      );
    });
  }

  it('no two community styles share a name', () => {
    const names = files
      .filter((f) => f !== '_template.json')
      .map((f) =>
        (JSON.parse(readFileSync(join(DIR, f), 'utf-8')) as { name: string }).name.toLowerCase(),
      );
    expect(new Set(names).size).toBe(names.length);
  });
});
