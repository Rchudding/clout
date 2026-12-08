# Clout

Your Discord status, but for your AI coding.

Tokens burned, what they'd cost at API prices, your streak, your commits. On your profile, in a voice you pick. Or flip on Larp mode and let them think you're cooking.

```
USING AN APP
Claude Code · Clout
Draining Africa's wells
212M tokens today          <- the bottom line flips through your stats every 30s
```

Works with **Claude Code**. Counts **Codex CLI** and **Gemini CLI** tokens too.

---

## Install

You need Node.js 18+ and the Discord desktop app.

```bash
npm install -g github:Rchudding/clout
clout setup
```

Setup adds hooks to Claude Code, starts a small background service and opens the settings app in your browser. A short tutorial walks you through the rest. Start a new Claude Code session and your card shows up within seconds.

In Discord, check **Settings → Activity Privacy → Share your detected activities with others** is on, or nobody sees anything.

Come back to the settings any time with `/clout` in Claude Code, or `clout ui`.

**As a Claude Code plugin:** `/plugin marketplace add Rchudding/clout`, then `/plugin install clout@clout`. That adds `/clout` and a setup skill your agent can follow; it still installs the command above.

## Larp mode

One switch. Your card starts saying "Briefing the Pentagon" and "1,047 H100s spinning", and every number gets inflated.

**Every Larp number ends in 7.** That's the tell. People who know Clout can spot it, nobody else can. Use it on your mates, not on investors.

## Styles

Fourteen built in: Quiet, Doomer, Villain, Heist, Mission Control, Vigilante, Hustle Bro, Corporate, Cult Leader, Nature Doc, Conspiracy, Speedrun, Commentary, Unhinged. Make your own in the app, ask Claude (`/clout make me a pirate style`), or grab one from [`styles/community`](styles/community). Writing one: [STYLES.md](STYLES.md).

## What it can show

The top line is your style's message. The bottom line and the hover text show whichever stats you pick:

| Stat | Example | Where it comes from |
|---|---|---|
| Tokens today / this week | `205M tokens today` | Claude Code, Codex and Gemini CLI logs on your computer |
| API value | `$82.83 API value today` | Those tokens at list API prices |
| Streak | `8-day streak` | Days in a row with any tokens |
| Best day | `Record: 271M in a day` | Your whole log history |
| Clout Score | `Clout 540` | Tokens this week, streak, commits and edits |
| Commits / lines | `4 commits today`, `+1,204 / -330 lines today` | Your git history in the repos you're working in |
| Sessions, agents, edits, time | `5 agents live` | Live from Claude Code |
| Followers | `1,204 GitHub followers` | GitHub, YouTube, Twitch (you connect them) |

**Slides.** Discord only takes a status change every few seconds, so a scrolling ticker isn't possible. Instead the bottom line shows one stat at a time and flips every 20 to 120 seconds (you choose; 20 is the floor).

**API value** is what your tokens would have cost at pay-as-you-go prices, cache reads and writes included. On a subscription you pay a flat fee, so it's a value, not a bill. Claude models are priced from Anthropic's list prices (December 2026). Codex and Gemini tokens count towards your totals but aren't priced unless you add rates yourself (see [Custom prices](#custom-prices)).

## Optional extras

None of these are set up for you. Each guide has a prompt you can paste into your AI agent so it walks you through, or you can follow the steps yourself. The same prompts are in the app's **Connect** tab.

- [GitHub followers](docs/guides/github.md): no key needed
- [YouTube subscribers](docs/guides/youtube.md): free API key
- [Twitch followers](docs/guides/twitch.md): free Twitch app
- [Your own Discord app](docs/guides/discord-app.md): put your own name and art on the card
- **Buttons**: up to two links under your card, set in the Connect tab. Other people can click them; Discord doesn't show them to you.

## Privacy

- Clout reads your AI coding logs (`~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/tmp`) and your local git history. It never uploads them.
- What leaves your computer: the card text, to Discord. If you connect them, a follower lookup to GitHub, YouTube or Twitch every 15 minutes.
- Project names are off the card by default.
- Quiet hours, a one-hour pause, and a switch to hide all token numbers are in the Privacy tab.
- To hide the card from one server, like work: right-click the server → **Privacy Settings** → turn off **Activity Status**.
- Keys you add are stored in `~/.clout/settings.json` and are never shown back in the settings page.

## Commands

```
clout setup            Install hooks, start the service, open the app
clout ui               Open the settings app
clout status           Service status and your numbers
clout connect ...      github <user> | youtube <channelId> <key> | twitch <user> <id> <secret> | <service> off
clout app <id>         Use your own Discord app
clout start [-d]       Start the service (-d in the background)
clout stop             Stop it
clout doctor [--fix]   Find and fix problems
clout uninstall        Remove hooks and config
```

## Custom prices

To price Codex or Gemini tokens, add your own rates (dollars per million tokens) to `~/.clout/settings.json`. Keys match the start of the model name; the longest match wins.

```json
"prices": {
  "gpt-5": { "input": 1.25, "output": 10, "cachedInput": 0.125 },
  "gemini-2.5-pro": { "input": 1.25, "output": 10, "cachedInput": 0.31 }
}
```

Those numbers are an example of the format, not a price list. Check the provider's pricing page.

## How it works

Claude Code hooks tell a small local service (`127.0.0.1:19452`) what each session is doing. The service reads your logs every minute, keeps a daily history in `~/.clout/history.json` so restarts are quick, and sends the card to the Discord app over its local connection. The first start reads your whole log history once to work out streaks and records, which can take a few minutes if you've used Claude Code a lot.

The settings app is served by the same service and locked to your machine: it rejects other websites and other hostnames, and every change needs a token that's created fresh each time the service starts.

## Known gaps

- macOS and Linux use a bash hook (needs `jq`) and are less tested than Windows.
- Codex and Gemini CLI change their log formats now and then. If your counts look off, open an issue with your CLI version.
- Codex logs compressed as `.jsonl.zst` aren't read yet.

## Licence

MIT. See [LICENSE](LICENSE).
