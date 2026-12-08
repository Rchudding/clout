export type SessionStatus = 'active' | 'idle';

export interface ActivityCounts {
  edits: number;
  commands: number;
  searches: number;
  reads: number;
  thinks: number;
}

export function emptyActivityCounts(): ActivityCounts {
  return { edits: 0, commands: 0, searches: 0, reads: 0, thinks: 0 };
}

export interface Session {
  sessionId: string;
  pid: number;
  projectPath: string;
  projectName: string;
  details: string;
  smallImageKey: string;
  smallImageText: string;
  startedAt: number;
  lastActivityAt: number;
  status: SessionStatus;
  activityCounts: ActivityCounts;
}

export interface SessionStartRequest {
  pid: number;
  projectPath: string;
}

export interface SessionActivityRequest {
  details?: string | null;
  smallImageKey?: string;
  smallImageText?: string;
}

export interface DiscordButton {
  label: string;
  url: string;
}

export interface DiscordActivity {
  /** The bold title on the card. Discord shows the app's name when it's left out. */
  name?: string;
  details: string;
  state: string;
  largeImageKey: string;
  largeImageText: string;
  smallImageKey?: string;
  smallImageText?: string;
  startTimestamp: number;
  buttons?: DiscordButton[];
  /** Clicking the card's lines or picture opens this. */
  url?: string;
}

export interface AppConfig {
  discordClientId: string;
  daemonPort: number;
  staleCheckInterval: number;
  idleTimeout: number;
  removeTimeout: number;
  updateCheck: boolean;
  preset: string;
}

export interface HealthResponse {
  connected: boolean;
  sessions: number;
  uptime: number;
  version: string;
  latestVersion?: string;
  updateAvailable?: boolean;
}

export interface UpdateCheckResult {
  latestVersion: string;
  currentVersion: string;
  updateAvailable: boolean;
  checkedAt: number;
}
