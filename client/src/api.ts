export interface User { id: number; username: string; display_name: string }
export interface Attachment { url: string; name: string; kind: 'image' | 'video' | 'audio' | 'file'; size: number }
export interface Message {
  id: number; channel_id: number; author_id: number; author_name: string;
  text: string; created_at: string; attachment?: Attachment | null;
  // client-only fields for messages that are still being sent
  pending?: boolean; client_id?: string; progress?: number; localUrl?: string;
}
export interface Channel {
  id: number; title: string; description: string; owner_id: number;
  is_member: boolean; members: number; unread: number; last_message: Message | null;
}

const SERVER_KEY = 'tgchat.server';
const TOKEN_KEY = 'tgchat.token';
const USER_KEY = 'tgchat.user';

/** Server URL. In the browser served by nginx it's the same origin; in Electron/mobile the user types it. */
export function defaultServer(): string {
  const env = import.meta.env.VITE_API_URL as string | undefined;
  if (env) return env;
  // Served over http(s): nginx in prod, or the Vite dev proxy in dev -> same origin.
  // Capacitor serves from http://localhost too, so exclude it (no server there).
  const isCapacitor = !!(window as any).Capacitor?.isNativePlatform?.();
  if (location.protocol.startsWith('http') && !isCapacitor) return location.origin;
  return 'http://localhost:8000';
}
export const getServer = () => localStorage.getItem(SERVER_KEY) || defaultServer();
export const setServer = (url: string) => localStorage.setItem(SERVER_KEY, url.replace(/\/+$/, ''));

export const session = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  get user(): User | null { const u = localStorage.getItem(USER_KEY); return u ? JSON.parse(u) : null; },
  save(token: string, user: User) { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); },
  clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); },
};

async function req<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetch(getServer() + '/api' + path, {
    ...opts,
    headers: {
      'content-type': 'application/json',
      ...(session.token ? { authorization: `Bearer ${session.token}` } : {}),
      ...opts.headers,
    },
  });
  if (res.status === 401 && session.token) { session.clear(); location.reload(); }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const d = body.detail;
    throw new Error(typeof d === 'string' ? d : Array.isArray(d) ? d[0]?.msg : `HTTP ${res.status}`);
  }
  return res.json();
}

export const api = {
  register: (username: string, password: string, display_name?: string) =>
    req<{ token: string; user: User }>('/auth/register', { method: 'POST', body: JSON.stringify({ username, password, display_name }) }),
  login: (username: string, password: string) =>
    req<{ token: string; user: User }>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  channels: (q = '') => req<Channel[]>(`/channels${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  createChannel: (title: string, description = '') =>
    req<Channel>('/channels', { method: 'POST', body: JSON.stringify({ title, description }) }),
  join: (id: number) => req(`/channels/${id}/join`, { method: 'POST' }),
  leave: (id: number) => req(`/channels/${id}/leave`, { method: 'POST' }),
  messages: (id: number, before?: number) =>
    req<Message[]>(`/channels/${id}/messages?limit=50${before ? `&before=${before}` : ''}`),
  send: (id: number, text: string) =>
    req<Message>(`/channels/${id}/messages`, { method: 'POST', body: JSON.stringify({ text }) }),
  /** Upload a photo/video/file with an optional caption. Reports progress 0..1. */
  sendMedia: (id: number, file: File, text: string, onProgress?: (p: number) => void) =>
    new Promise<Message>((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      form.append('text', text);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${getServer()}/api/channels/${id}/media`);
      if (session.token) xhr.setRequestHeader('authorization', `Bearer ${session.token}`);
      xhr.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let body: any = {};
        try { body = JSON.parse(xhr.responseText); } catch { /* not json */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new Error(xhr.status === 413 ? 'File is too large' : body.detail || `Upload failed (HTTP ${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error('Upload failed: network error'));
      xhr.send(form);
    }),
  markRead: (id: number, messageId: number) =>
    req(`/channels/${id}/read?message_id=${messageId}`, { method: 'POST' }),
};

/** Full URL for an attachment (the server returns paths like /api/media/abc.jpg). */
export const mediaUrl = (a: Attachment, download = false) =>
  getServer() + a.url + (download ? `?name=${encodeURIComponent(a.name)}` : '');

type Handler = (ev: any) => void;

/** One shared WebSocket with auto-reconnect and keepalive. */
export class Realtime {
  private ws?: WebSocket;
  private handlers = new Set<Handler>();
  private retry = 0;
  private closed = false;
  private ping?: number;
  status: 'connecting' | 'online' | 'offline' = 'connecting';
  onStatus?: (s: Realtime['status']) => void;

  connect() {
    this.closed = false;
    const url = getServer().replace(/^http/, 'ws') + `/ws?token=${session.token}`;
    this.setStatus('connecting');
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0; this.setStatus('online');
      this.ping = window.setInterval(() => this.raw({ type: 'ping' }), 25000);
      this.handlers.forEach(h => h({ type: 'reconnected' }));
    };
    ws.onmessage = e => { const ev = JSON.parse(e.data); this.handlers.forEach(h => h(ev)); };
    ws.onclose = () => {
      clearInterval(this.ping); this.setStatus('offline');
      if (!this.closed) setTimeout(() => this.connect(), Math.min(1000 * 2 ** this.retry++, 15000));
    };
  }
  close() { this.closed = true; this.ws?.close(); }
  on(h: Handler) { this.handlers.add(h); return () => { this.handlers.delete(h); }; }
  get open() { return this.ws?.readyState === WebSocket.OPEN; }
  raw(data: object) { if (this.open) this.ws!.send(JSON.stringify(data)); }
  send(channel_id: number, text: string, client_id: string) { this.raw({ type: 'send', channel_id, text, client_id }); }
  typing(channel_id: number) { this.raw({ type: 'typing', channel_id }); }
  private setStatus(s: Realtime['status']) { this.status = s; this.onStatus?.(s); }
}
