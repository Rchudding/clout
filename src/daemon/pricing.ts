/**
 * List prices in US dollars per million tokens, used for the "API value" meter:
 * what the tokens you used would have cost at pay-as-you-go API rates. Subscription
 * users pay a flat fee, so this is a value, not a bill.
 *
 * Claude prices are Anthropic's first-party list prices (checked December 2026).
 * Other tools are left unpriced unless you add your own rates in settings.json
 * under "prices" (see README).
 */
export interface Price {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
}

const p = (input: number, output: number, w5: number, w1: number, read: number): Price => ({
  input,
  output,
  cacheWrite5m: w5,
  cacheWrite1h: w1,
  cacheRead: read,
});

// Order matters: the first prefix that matches wins, so specific ids come first.
const CLAUDE_PRICES: Array<[string, Price]> = [
  ['claude-fable-5-2', p(8, 40, 10, 16, 0.2)],
  ['claude-mythos-5-2', p(8, 40, 10, 16, 0.2)],
  ['claude-fable-5-1', p(10, 50, 12.5, 20, 0.25)],
  ['claude-mythos-5-1', p(10, 50, 12.5, 20, 0.25)],
  ['claude-fable-5', p(10, 50, 12.5, 20, 1)],
  ['claude-mythos-5', p(10, 50, 12.5, 20, 1)],
  ['claude-opus-5-5', p(4, 20, 5, 8, 0.2)],
  ['claude-opus-5', p(5, 25, 6.25, 10, 0.5)],
  ['claude-opus-4-8', p(5, 25, 6.25, 10, 0.5)],
  ['claude-opus-4-7', p(5, 25, 6.25, 10, 0.5)],
  ['claude-opus-4-6', p(5, 25, 6.25, 10, 0.5)],
  ['claude-opus-4-5', p(5, 25, 6.25, 10, 0.5)],
  ['claude-opus-4', p(15, 75, 18.75, 30, 1.5)],
  ['claude-sonnet-5-5', p(2, 10, 2.5, 4, 0.1)],
  ['claude-sonnet-5', p(2, 10, 2.5, 4, 0.2)],
  ['claude-sonnet-4', p(3, 15, 3.75, 6, 0.3)],
  ['claude-haiku-5-5', p(0.1, 0.5, 0.125, 0.2, 0.01)],
  ['claude-haiku-4-5', p(1, 5, 1.25, 2, 0.1)],
];

// Aliases such as "sonnet" or "opus" in older logs fall back to the current model of that family.
const FAMILY_FALLBACK: Array<[string, string]> = [
  ['fable', 'claude-fable-5-2'],
  ['mythos', 'claude-mythos-5-2'],
  ['opus', 'claude-opus-5-5'],
  ['sonnet', 'claude-sonnet-5-5'],
  ['haiku', 'claude-haiku-5-5'],
];

export type CustomPrices = Record<string, { input: number; output: number; cachedInput?: number }>;

export function claudePrice(model: string | undefined): Price | null {
  if (!model) return null;
  const m = model.toLowerCase();
  for (const [prefix, price] of CLAUDE_PRICES) if (m.startsWith(prefix)) return price;
  for (const [word, id] of FAMILY_FALLBACK) {
    if (m.includes(word)) return CLAUDE_PRICES.find(([prefix]) => prefix === id)![1];
  }
  return null;
}

export interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
}

/** Dollar value of one Claude API response, or null when the model is unknown. */
export function claudeCost(model: string | undefined, u: ClaudeUsage): number | null {
  const price = claudePrice(model);
  if (!price) return null;
  const created = u.cache_creation_input_tokens ?? 0;
  const oneHour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const fiveMin = u.cache_creation ? (u.cache_creation.ephemeral_5m_input_tokens ?? 0) : created;
  return (
    ((u.input_tokens ?? 0) * price.input +
      (u.output_tokens ?? 0) * price.output +
      fiveMin * price.cacheWrite5m +
      oneHour * price.cacheWrite1h +
      (u.cache_read_input_tokens ?? 0) * price.cacheRead) /
    1e6
  );
}

/** Prices Codex or Gemini usage from the user's own table; null when no rate is set. */
export function customCost(
  prices: CustomPrices | undefined,
  model: string | undefined,
  tokens: { input: number; output: number; cached: number },
): number | null {
  if (!prices || !model) return null;
  const m = model.toLowerCase();
  const key = Object.keys(prices)
    .filter((k) => m.startsWith(k.toLowerCase()))
    .sort((a, b) => b.length - a.length)[0];
  if (!key) return null;
  const rate = prices[key]!;
  const uncached = Math.max(0, tokens.input - tokens.cached);
  return (
    (uncached * rate.input +
      tokens.cached * (rate.cachedInput ?? rate.input) +
      tokens.output * rate.output) /
    1e6
  );
}
