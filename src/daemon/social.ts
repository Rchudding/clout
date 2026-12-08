import type { Connect } from '../shared/settings.js';
import type { SocialStats } from './card.js';

const TIMEOUT_MS = 10_000;
const UA = 'clout-discord-status';

export interface SocialStatus {
  github?: string;
  youtube?: string;
  twitch?: string;
}

async function getJson(url: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(url, {
    ...init,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`.trim());
  return res.json();
}

/** Public follower count; GitHub allows 60 of these an hour without a key. */
export async function githubFollowers(username: string): Promise<number> {
  const body = (await getJson(`https://api.github.com/users/${encodeURIComponent(username)}`)) as {
    followers?: number;
  };
  if (typeof body.followers !== 'number') throw new Error('No follower count in the reply');
  return body.followers;
}

export async function youtubeSubscribers(channelId: string, apiKey: string): Promise<number> {
  const url =
    'https://www.googleapis.com/youtube/v3/channels?part=statistics' +
    `&id=${encodeURIComponent(channelId)}&key=${encodeURIComponent(apiKey)}`;
  const body = (await getJson(url)) as {
    items?: Array<{ statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }>;
  };
  const stats = body.items?.[0]?.statistics;
  if (!stats) throw new Error('Channel not found. Check the channel ID');
  if (stats.hiddenSubscriberCount) throw new Error('This channel hides its subscriber count');
  return Number(stats.subscriberCount ?? 0);
}

export async function twitchFollowers(
  login: string,
  clientId: string,
  clientSecret: string,
): Promise<number> {
  const tokenUrl =
    'https://id.twitch.tv/oauth2/token' +
    `?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}` +
    '&grant_type=client_credentials';
  const token = (await getJson(tokenUrl, { method: 'POST' })) as { access_token?: string };
  if (!token.access_token) throw new Error('Twitch refused the client ID or secret');
  const headers = { 'Client-Id': clientId, Authorization: `Bearer ${token.access_token}` };
  const users = (await getJson(
    `https://api.twitch.tv/helix/users?login=${encodeURIComponent(login)}`,
    {
      headers,
    },
  )) as { data?: Array<{ id: string }> };
  const id = users.data?.[0]?.id;
  if (!id) throw new Error('Twitch channel not found. Check the username');
  const followers = (await getJson(
    `https://api.twitch.tv/helix/channels/followers?broadcaster_id=${encodeURIComponent(id)}`,
    { headers },
  )) as { total?: number };
  return followers.total ?? 0;
}

/**
 * Fetches follower counts for whatever the user has connected. Each service is
 * independent: one failing leaves the others, and its last good number, in place.
 */
export class SocialTracker {
  private counts: SocialStats = {};
  private errors: SocialStatus = {};

  get current(): SocialStats {
    return this.counts;
  }

  get status(): SocialStatus {
    return this.errors;
  }

  async refresh(c: Connect): Promise<SocialStats> {
    const jobs: Array<Promise<void>> = [];
    const run = (key: keyof SocialStats, enabled: boolean, fetcher: () => Promise<number>) => {
      if (!enabled) {
        delete this.counts[key];
        delete this.errors[key];
        return;
      }
      jobs.push(
        fetcher().then(
          (n) => {
            this.counts[key] = n;
            delete this.errors[key];
          },
          (err: Error) => {
            this.errors[key] = err.message;
          },
        ),
      );
    };
    run('github', !!c.github.username, () => githubFollowers(c.github.username));
    run('youtube', !!(c.youtube.channelId && c.youtube.apiKey), () =>
      youtubeSubscribers(c.youtube.channelId, c.youtube.apiKey),
    );
    run('twitch', !!(c.twitch.login && c.twitch.clientId && c.twitch.clientSecret), () =>
      twitchFollowers(c.twitch.login, c.twitch.clientId, c.twitch.clientSecret),
    );
    await Promise.all(jobs);
    return this.counts;
  }
}
