# Twitch followers

Needs a free Twitch app (a client ID and a client secret). Both are stored on your computer in `~/.clout/settings.json` and only ever sent to Twitch.

## With your AI agent

```text
Help me connect my Twitch follower count to Clout, a Discord status tool on my computer. It needs a Twitch app's client ID and client secret.

Walk me through it in my browser, one step at a time. I'll sign in myself; never type my password.
1. Open https://dev.twitch.tv/console/apps and click Register Your Application.
2. Name: "Clout <my username>". OAuth Redirect URL: http://localhost. Category: Application Integration. Client type: Confidential.
3. Open the app, copy the Client ID, then click New Secret and copy the Client Secret.
4. Run in my terminal: clout connect twitch <MY_TWITCH_USERNAME> <CLIENT_ID> <CLIENT_SECRET>
5. Run: clout status, and check the follower count shows.
The secret stays on my computer in ~/.clout/settings.json. Don't paste it anywhere else.
```

## Yourself

1. Go to the [Twitch developer console](https://dev.twitch.tv/console/apps) and click **Register Your Application**.
2. Any name, OAuth redirect URL `http://localhost`, category **Application Integration**, client type **Confidential**.
3. Copy the **Client ID**, click **New Secret**, copy the **Client Secret**.
4. Run:

   ```bash
   clout connect twitch <your-twitch-username> <CLIENT_ID> <CLIENT_SECRET>
   ```
