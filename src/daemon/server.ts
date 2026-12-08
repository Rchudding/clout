import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { z } from 'zod';
import type { SessionRegistry } from './sessions.js';

const SessionStartSchema = z.object({
  pid: z.number().int().positive(),
  projectPath: z.string().min(1),
});

const SessionActivitySchema = z.object({
  details: z.string().max(128).nullable().optional(),
  smallImageKey: z.string().optional(),
  smallImageText: z.string().optional(),
});

/** What the settings page can read and change. Supplied by the daemon. */
export interface UiController {
  html: () => string;
  token: string;
  port: number;
  getState: () => unknown;
  patchSettings: (patch: unknown) => { ok: true } | { ok: false; error: string };
  saveStyle: (style: unknown) => { ok: true; id: string } | { ok: false; error: string };
  deleteStyle: (id: string) => boolean;
}

type HealthProvider = () => {
  connected: boolean;
  uptime: number;
  version: string;
  latestVersion?: string;
  updateAvailable?: boolean;
};

export function createDaemonServer(
  registry: SessionRegistry,
  healthProvider: HealthProvider,
  ui?: UiController,
): Server {
  const server = createServer(async (req, res) => {
    try {
      // Block DNS-rebinding: only answer requests addressed to this machine by name or IP.
      // Browsers send Origin on cross-site requests; hooks and the CLI send none.
      const origin = req.headers.origin;
      if (!isLocalHost(req.headers.host) || (origin && !isLocalOrigin(origin))) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      if (ui && (await handleUi(req, res, ui))) return;
      await handleRequest(req, res, registry, healthProvider);
    } catch (err) {
      sendJson(res, 500, { error: 'Internal server error' });
      console.error('Server error:', err);
    }
  });

  return server;
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  registry: SessionRegistry,
  healthProvider: HealthProvider,
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const path = url.pathname;
  const method = req.method ?? 'GET';

  // GET /health
  if (method === 'GET' && path === '/health') {
    const health = healthProvider();
    sendJson(res, 200, {
      connected: health.connected,
      sessions: registry.getSessionCount(),
      uptime: health.uptime,
      version: health.version,
      ...(health.latestVersion !== undefined && { latestVersion: health.latestVersion }),
      ...(health.updateAvailable !== undefined && { updateAvailable: health.updateAvailable }),
    });
    return;
  }

  // GET /sessions
  if (method === 'GET' && path === '/sessions') {
    sendJson(res, 200, registry.getAllSessions());
    return;
  }

  // Route: /sessions/:sessionId/*
  const sessionMatch = path.match(/^\/sessions\/([^/]+)\/(start|activity|end)$/);
  if (sessionMatch && method === 'POST') {
    const sessionId = sessionMatch[1];
    const action = sessionMatch[2];
    const body = await readBody(req);

    if (action === 'start') {
      const parsed = SessionStartSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'Invalid request body', details: parsed.error.issues });
        return;
      }
      // Deduplicate: if a session already exists for the same projectPath + pid, return it.
      // This allows two different Claude instances in the same folder while avoiding duplicates.
      const existing = registry.findSessionByProjectPath(parsed.data.projectPath);
      if (existing && existing.pid === parsed.data.pid) {
        sendJson(res, 200, { sessionId: existing.sessionId, projectName: existing.projectName });
        return;
      }
      const session = registry.startSession(sessionId, parsed.data);
      sendJson(res, 201, { sessionId: session.sessionId, projectName: session.projectName });
      return;
    }

    if (action === 'activity') {
      const parsed = SessionActivitySchema.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'Invalid request body', details: parsed.error.issues });
        return;
      }
      const session = registry.updateActivity(sessionId, parsed.data);
      if (!session) {
        sendJson(res, 404, { error: 'Session not found' });
        return;
      }
      sendJson(res, 200, { sessionId: session.sessionId, details: session.details });
      return;
    }

    if (action === 'end') {
      const existed = registry.endSession(sessionId);
      if (!existed) {
        sendJson(res, 404, { error: 'Session not found' });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }
  }

  sendJson(res, 404, { error: 'Not found' });
}

function isLocalOrigin(origin: string): boolean {
  try {
    return isLocalHost(new URL(origin).host);
  } catch {
    return false;
  }
}

function isLocalHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, '').toLowerCase();
  return name === '127.0.0.1' || name === 'localhost' || name === '[::1]';
}

/**
 * Settings page routes. The page is served with a random per-run token baked in;
 * every /api call must send it back in a custom header. Other websites can't read
 * the page to learn the token, and a custom header forces a CORS preflight that
 * this server never approves, so they can't call the API either.
 */
async function handleUi(
  req: IncomingMessage,
  res: ServerResponse,
  ui: UiController,
): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname;
  const method = req.method ?? 'GET';

  if (method === 'GET' && (path === '/' || path === '/ui')) {
    const html = ui.html().replace('__PRESENCE_TOKEN__', ui.token);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    });
    res.end(html);
    return true;
  }

  if (!path.startsWith('/api/')) return false;

  if (req.headers['x-presence-token'] !== ui.token) {
    sendJson(res, 403, { error: 'Forbidden' });
    return true;
  }

  if (method === 'GET' && path === '/api/state') {
    sendJson(res, 200, ui.getState());
    return true;
  }
  if (method === 'POST' && path === '/api/settings') {
    const result = ui.patchSettings(await readBody(req));
    sendJson(res, result.ok ? 200 : 400, result.ok ? ui.getState() : result);
    return true;
  }
  if (method === 'POST' && path === '/api/styles') {
    const result = ui.saveStyle(await readBody(req));
    sendJson(
      res,
      result.ok ? 200 : 400,
      result.ok ? { id: result.id, state: ui.getState() } : result,
    );
    return true;
  }
  const del = path.match(/^\/api\/styles\/([a-z0-9-]+)$/);
  if (method === 'DELETE' && del) {
    const ok = ui.deleteStyle(del[1]);
    sendJson(res, ok ? 200 : 404, ok ? ui.getState() : { error: 'Not found' });
    return true;
  }
  sendJson(res, 404, { error: 'Not found' });
  return true;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 256_000) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8');
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
