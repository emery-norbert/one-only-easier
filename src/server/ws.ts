import type { Server as HttpServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  SESSION_COOKIE_NAME,
  canUserAccessChat,
  canUserAccessJob,
  parseCookies,
  resolveUserFromToken,
  sanitizeJobCardForUser,
  type AuthUser,
} from './auth.ts';
import { db } from './db.ts';

interface ConnectedClient {
  ws: WebSocket;
  user: AuthUser;
  lastPongAt: number;
}

const clients = new Set<ConnectedClient>();
const userSocketCounts = new Map<string, number>();

function presenceKey(companyId: string, userId: string): string {
  return `${companyId}:${userId}`;
}

export function isUserOnline(companyId: string, userId: string): boolean {
  return (userSocketCounts.get(presenceKey(companyId, userId)) || 0) > 0;
}

export function getOnlineUserIds(companyId: string): string[] {
  const prefix = `${companyId}:`;
  const ids: string[] = [];
  for (const [key, count] of userSocketCounts.entries()) {
    if (key.startsWith(prefix) && count > 0) {
      ids.push(key.slice(prefix.length));
    }
  }
  return ids;
}

function broadcastPresenceChange(user: AuthUser, isOnline: boolean, lastSeenAt: number): void {
  const payload = JSON.stringify({
    type: 'presence:update',
    userId: user.id,
    role: user.role,
    isOnline,
    lastSeenAt,
  });
  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.user.company_id !== user.company_id) continue;
    if (client.user.role === 'client') {
      // Clients only receive receptionist availability indicator updates, never internal staff directory
      if (user.role !== 'receptionist') continue;
    }
    client.ws.send(payload);
  }
}

function removeClientSocket(client: ConnectedClient): void {
  if (!clients.has(client)) return;
  clients.delete(client);
  const key = presenceKey(client.user.company_id, client.user.id);
  const current = userSocketCounts.get(key) || 0;
  const next = Math.max(0, current - 1);
  if (next === 0) {
    userSocketCounts.delete(key);
    const now = Date.now();
    try {
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, client.user.id);
    } catch {
      // ignore on shutdown
    }
    broadcastPresenceChange(client.user, false, now);
  } else {
    userSocketCounts.set(key, next);
  }
}

export function initWebSocketServer(httpServer: HttpServer): void {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  // Server heartbeat to prune dead connections & emit real offline updates
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const client of clients) {
      if (now - client.lastPongAt > 65000) {
        try {
          client.ws.terminate();
        } catch {
          // ignore
        }
        removeClientSocket(client);
        continue;
      }
      if (client.ws.readyState === WebSocket.OPEN) {
        try {
          client.ws.send(JSON.stringify({ type: 'ping' }));
        } catch {
          // ignore
        }
      }
    }
  }, 25000);

  wss.on('close', () => clearInterval(heartbeat));

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', 'http://localhost:3000');
    const cookies = parseCookies(req.headers.cookie);
    const token = url.searchParams.get('token') || cookies[SESSION_COOKIE_NAME] || null;
    const user = resolveUserFromToken(token);

    if (!user) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    const client: ConnectedClient = { ws, user, lastPongAt: Date.now() };
    clients.add(client);

    const key = presenceKey(user.company_id, user.id);
    const prevCount = userSocketCounts.get(key) || 0;
    userSocketCounts.set(key, prevCount + 1);

    const now = Date.now();
    try {
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);
    } catch {
      // ignore
    }

    const onlineUserIds =
      user.role === 'client'
        ? []
        : getOnlineUserIds(user.company_id);

    ws.send(
      JSON.stringify({
        type: 'connected',
        userId: user.id,
        role: user.role,
        onlineUserIds,
      })
    );

    if (prevCount === 0) {
      broadcastPresenceChange(user, true, now);
    }

    ws.on('message', (raw) => {
      client.lastPongAt = Date.now();
      try {
        const data = JSON.parse(raw.toString());
        if (data?.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
        } else if (data?.type === 'pong') {
          // heartbeat ack
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      removeClientSocket(client);
    });

    ws.on('error', () => {
      removeClientSocket(client);
    });
  });
}

export function broadcastChatEvent(
  companyId: string,
  chatId: string,
  eventType: string,
  payload: Record<string, unknown>
): void {
  const msg = JSON.stringify({ type: eventType, chatId, ...payload });
  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.user.company_id !== companyId) continue;
    if (!canUserAccessChat(client.user, chatId)) continue;
    client.ws.send(msg);
  }
}

export function broadcastJobEvent(
  companyId: string,
  job: Record<string, unknown> & { company_id: string; client_id?: string | null; assigned_worker_id?: string | null },
  eventType: string
): void {
  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.user.company_id !== companyId) continue;
    if (!canUserAccessJob(client.user, job)) continue;
    client.ws.send(
      JSON.stringify({
        type: eventType,
        job: sanitizeJobCardForUser(job, client.user),
      })
    );
  }
}

export function broadcastToUsers(
  companyId: string,
  userIds: string[],
  eventType: string,
  payload: Record<string, unknown>
): void {
  const targetSet = new Set(userIds);
  const msg = JSON.stringify({ type: eventType, ...payload });
  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.user.company_id !== companyId) continue;
    if (targetSet.has(client.user.id)) {
      client.ws.send(msg);
    }
  }
}

export function broadcastToStaff(
  companyId: string,
  eventType: string,
  payloadBuilder: (user: AuthUser) => Record<string, unknown> | null
): void {
  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.user.company_id !== companyId) continue;
    if (client.user.role === 'client') continue;
    const payload = payloadBuilder(client.user);
    if (!payload) continue;
    client.ws.send(JSON.stringify({ type: eventType, ...payload }));
  }
}
