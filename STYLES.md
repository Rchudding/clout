# Writing a style

A style is the voice of the top line on your card. Clout ships with 14. You can write your own in the settings app (**Create** tab), ask Claude to write one (`/clout make me a pirate style`), or share one with everyone through this repo.

## The file

```json
{
  "name": "Pirate",
  "author": "your-github-username",
  "vibe": "Plundering the seven repos",
  "lines": ["Plundering Stack Overflow", "Hoisting the main branch"]
}
```

- `name`: up to 40 characters. Can't match a built-in style.
- `author`: optional, your GitHub username.
- `vibe`: optional, one short line shown under the name in the app.
- `lines`: 1 to 100 lines, each 2 to 128 characters. Aim for 8 to 15 so it doesn't repeat too much.
- `activity`: optional. Lines for a specific moment, used instead of `lines` while it's happening. Keys: `coding`, `terminal`, `searching`, `reading`, `thinking`, `idle`, `starting`.

See [`styles/community/_template.json`](styles/community/_template.json).

## Sharing one

1. Copy your style from the app (**Share → Copy to share**).
2. Add it as `styles/community/<name>.json` in a pull request.
3. A check runs on every pull request that touches `styles/community/` and tells you if anything's wrong.

## House rules

- Funny beats edgy. Your card shows up in work servers and in front of investors.
- No slurs, no real people's private details, nothing that targets a group.
- Jokes about famous tech people and companies are fine. Lines pretending to *be* them aren't.
- No fake money claims (ARR, raises, revenue). Larp mode has its own lines for flexing.

## Larp mode

Larp mode swaps the top line for big-company lines and inflates every number, which always ends in **7**. That's the tell: anyone who knows Clout can spot a Larp card, and nobody else can.
