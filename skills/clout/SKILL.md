---
name: clout-setup
description: Install Clout (a Discord status card for Claude Code, Codex and Gemini CLI) and connect its optional extras - GitHub, YouTube or Twitch follower counts, link buttons, or the user's own Discord app. Use when the user asks to set up Clout, show followers on their Discord card, or change the card's title.
---

# Setting up Clout

Clout runs on the user's computer. It reads local AI coding logs and git history and shows a card on their Discord profile. You help them install it and connect extras. The user signs in to every website themselves: never type a password, and never paste keys anywhere except the `clout` commands below.

## Install

Needs Node.js 18 or newer and the Discord desktop app.

```bash
npm install -g github:Rchudding/clout
clout setup
```

`clout setup` asks one question (whether to use their own Discord app; the default is fine), adds hooks to Claude Code, starts the background service and opens the settings app in the browser. Sessions that were already open need a restart before they show.

Check it's working with `clout status`.

## Follower counts

Each one is optional. After connecting, the user turns the stat on in the settings app (Lines tab).

- **GitHub**: no key. `clout connect github <username>`
- **YouTube**: needs a YouTube Data API key and the channel ID. Walk the user through docs/guides/youtube.md in the browser: create a Google Cloud project, enable YouTube Data API v3, create an API key restricted to that API, copy the channel ID from youtube.com/account_advanced. Then `clout connect youtube <channelId> <apiKey>`.
- **Twitch**: needs a Twitch app. Walk them through docs/guides/twitch.md: register an app at dev.twitch.tv/console/apps (redirect URL http://localhost, Confidential), copy the client ID, make a new secret. Then `clout connect twitch <username> <clientId> <clientSecret>`.

Run `clout status` afterwards: it lists the numbers and any error from each service.

## Their own Discord app

By default the card is titled "Claude Code". To change it, follow docs/guides/discord-app.md: create an application at discord.com/developers/applications named what the card should say, upload art named `claude-code`, `starting`, `thinking`, `coding`, `terminal`, `reading`, `searching`, `idle` and `multi-session`, then run `clout app <applicationId>`.

## Buttons

Up to two link buttons, set in the settings app (Connect tab). Links must start with https://. Discord doesn't show the buttons to the user on their own profile, only to other people.
