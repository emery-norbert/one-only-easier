export type WsEventHandler = (event: Record<string, unknown>) => void;
export type PresenceHandler = (onlineUserIds: Set<string>) => void;

export class RealtimeClient {
  private ws: WebSocket | null = null;
  private token: string | null = null;
  private active = false;
  private listeners = new Set<WsEventHandler>();
  private presenceListeners = new Set<PresenceHandler>();
  private onlineUserIds = new Set<string>();
  private reconnectTimer: number | null = null;
  private closedManually = false;

  connect(token: string | null = null) {
    this.token = token;
    this.active = true;
    this.closedManually = false;
    this.openSocket();
  }

  private emitPresence() {
    const snapshot = new Set(this.onlineUserIds);
    for (const fn of this.presenceListeners) {
      fn(snapshot);
    }
  }

  setInitialOnlineIds(ids: string[]) {
    this.onlineUserIds = new Set(ids);
    this.emitPresence();
  }

  getOnlineUserIds(): Set<string> {
    return new Set(this.onlineUserIds);
  }

  isOnline(userId?: string | null): boolean {
    if (!userId) return false;
    return this.onlineUserIds.has(userId);
  }

  private openSocket() {
    if (!this.active) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = this.token ? `?token=${encodeURIComponent(this.token)}` : '';
    const url = `${proto}//${window.location.host}/ws${qs}`;
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data) as Record<string, unknown>;
        if (parsed.type === 'connected' && Array.isArray(parsed.onlineUserIds)) {
          this.onlineUserIds = new Set(parsed.onlineUserIds.map(String));
          this.emitPresence();
        } else if (parsed.type === 'presence:update' && typeof parsed.userId === 'string') {
          if (parsed.isOnline) {
            this.onlineUserIds.add(parsed.userId);
          } else {
            this.onlineUserIds.delete(parsed.userId);
          }
          this.emitPresence();
        }

        for (const fn of this.listeners) {
          fn(parsed);
        }
      } catch {
        // ignore malformed frame
      }
    };

    socket.onclose = () => {
      this.ws = null;
      if (!this.closedManually && this.active) {
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), 2500);
      }
    };
  }

  subscribe(handler: WsEventHandler): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  subscribePresence(handler: PresenceHandler): () => void {
    this.presenceListeners.add(handler);
    handler(new Set(this.onlineUserIds));
    return () => {
      this.presenceListeners.delete(handler);
    };
  }

  disconnect() {
    this.closedManually = true;
    this.active = false;
    this.token = null;
    this.onlineUserIds.clear();
    this.emitPresence();
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export const realtimeClient = new RealtimeClient();
