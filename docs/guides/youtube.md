# YouTube subscribers

Needs a free YouTube Data API key and your channel ID. The key is stored on your computer in `~/.clout/settings.json` and only ever sent to Google. Clout checks once every 15 minutes, a tiny fraction of the free daily quota.

## With your AI agent

```text
Help me connect my YouTube subscriber count to Clout, a Discord status tool on my computer. It needs a YouTube Data API key and my channel ID.

Walk me through it in my browser, one step at a time. I'll sign in myself; never type my password or any payment details.
1. Open https://console.cloud.google.com/ and create a project called "Clout".
2. In APIs & Services > Library, enable "YouTube Data API v3".
3. In APIs & Services > Credentials, create an API key. Restrict it to "YouTube Data API v3".
4. Open https://www.youtube.com/account_advanced and copy my channel ID (it starts with UC).
5. Run in my terminal: clout connect youtube <CHANNEL_ID> <API_KEY>
6. Run: clout status, and check the subscriber count shows.
The key stays on my computer in ~/.clout/settings.json. Don't paste it anywhere else.
```

## Yourself

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project.
2. **APIs & Services → Library**: enable **YouTube Data API v3**.
3. **APIs & Services → Credentials → Create credentials → API key**. Restrict the key to YouTube Data API v3.
4. Find your channel ID at [youtube.com/account_advanced](https://www.youtube.com/account_advanced). It starts with `UC`.
5. Run:

   ```bash
   clout connect youtube <CHANNEL_ID> <API_KEY>
   ```

If your channel hides its subscriber count, YouTube won't give it out and Clout will say so.
