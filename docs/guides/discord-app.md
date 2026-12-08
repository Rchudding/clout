# Your own Discord app

Out of the box, Clout borrows the Discord app from the project it's built on, so your card is titled **Claude Code**. Make your own app and the title becomes whatever you name it: Clout, your company, anything. It takes about five minutes and it's free.

## Do it with your AI agent

Paste this into Claude, Codex, Gemini or any agent that can use your browser and terminal:

```text
Help me create my own Discord application for Clout, a Discord status tool running on my computer, so my card shows my own app name instead of "Claude Code".

Walk me through it in my browser, one step at a time:
1. Open https://discord.com/developers/applications and click New Application. Name it what I want my card to say (for example "Clout"). I'll sign in myself; never type my password.
2. Copy the Application ID from General Information.
3. Under Rich Presence > Art Assets, upload images with exactly these names: claude-code (the big picture), starting, thinking, coding, terminal, reading, searching, idle, multi-session. Square PNGs of at least 512px. Make simple icons if I don't have any.
4. Run this in my terminal with the ID from step 2: clout app <APPLICATION_ID>
5. Tell me to restart Discord if the card doesn't change within a minute.
```

## Do it yourself

1. Go to [discord.com/developers/applications](https://discord.com/developers/applications) and click **New Application**. The name you give it is the title on your card.
2. On **General Information**, copy the **Application ID**.
3. Open **Rich Presence → Art Assets** and upload square PNGs (512px or bigger) named exactly:
   - `claude-code`: the big picture on the card
   - `starting`, `thinking`, `coding`, `terminal`, `reading`, `searching`, `idle`, `multi-session`: the small badge for each activity
4. Run:

   ```bash
   clout app <APPLICATION_ID>
   ```

Discord can take a few minutes to show new art. Restart Discord if the title hasn't changed.

To go back to the default app, run `clout app 1579829722752221356`.
