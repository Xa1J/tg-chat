export interface User { id: number; username: string; display_name: string; avatar_url?: string | null }
export interface Attachment { url: string; name: string; kind: 'image' | 'video' | 'audio' | 'file'; size: number }
export interface ReplyPreview { id: number; author_id: number; author_name: string; text: string; kind?: string | null; deleted?: boolean }
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🎉'];
export interface Message {
  id: number; channel_id: number; author_id: number; author_name: string;
  text: string; created_at: string; attachment?: Attachment | null;
  reply_to?: ReplyPreview | null;
  edited_at?: string | null;
  reactions?: Record<string, number[]>;   // emoji -> user ids
  // client-only fields for messages that are still being sent
  pending?: boolean; client_id?: string; progress?: number; localUrl?: string;
}
export interface Channel {
  id: number; title: string; description: string; owner_id: number;
  is_member: boolean; members: number; unread: number; last_message: Message | null;
  others_read_id?: number;   // furthest message another member has read (✓✓)
}

const SERVER_KEY = 'tgchat.server';
const TOKEN_KEY = 'tgchat.token';
const USER_KEY = 'tgchat.user';

/** Server URL. In the browser served by nginx it's the same origin; in Electron/mobile the user types it. */
/** True inside the iPhone/Android app (Capacitor). */
export const isMobileApp = () => !!(window as any).Capacitor?.isNativePlatform?.();
/** True inside an installed app (Mac/Windows desktop app or phone app) rather than a browser tab. */
export const isInstalledApp = () => isMobileApp() || location.protocol === 'file:';

export function defaultServer(): string {
  const env = import.meta.env.VITE_API_URL as string | undefined;
  if (env) return env;
  // In a browser the page comes from the chat server itself (nginx, or the Vite dev proxy).
  if (location.protocol.startsWith('http') && !isMobileApp()) return location.origin;
  // Desktop app on the same Mac as Docker: the backend is on port 8000.
  // Phone app: there's no server on the phone, so the user has to type the Mac's address.
  return isMobileApp() ? '' : 'http://localhost:8000';
}
export const getServer = () => localStorage.getItem(SERVER_KEY) || defaultServer();
export const setServer = (url: string) => {
  let u = url.trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = 'http://' + u;   // "192.168.1.5:8080" -> "http://192.168.1.5:8080"
  localStorage.setItem(SERVER_KEY, u);
};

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
  send: (id: number, text: string, reply_to?: number) =>
    req<Message>(`/channels/${id}/messages`, { method: 'POST', body: JSON.stringify({ text, reply_to }) }),
  edit: (id: number, messageId: number, text: string) =>
    req<Message>(`/channels/${id}/messages/${messageId}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
  remove: (id: number, messageId: number) =>
    req(`/channels/${id}/messages/${messageId}`, { method: 'DELETE' }),
  react: (id: number, messageId: number, emoji: string) =>
    req<{ reactions: Record<string, number[]> }>(`/channels/${id}/messages/${messageId}/react`,
      { method: 'POST', body: JSON.stringify({ emoji }) }),
  /** Upload a photo/video/file with an optional caption. Reports progress 0..1. */
  sendMedia: (id: number, file: File, text: string, onProgress?: (p: number) => void, reply_to?: number) =>
    new Promise<Message>((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      form.append('text', text);
      if (reply_to) form.append('reply_to', String(reply_to));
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
  // ---- profiles ----
  me: () => req<User>('/me'),
  updateProfile: (display_name: string) =>
    req<User>('/me', { method: 'PATCH', body: JSON.stringify({ display_name }) }),
  removeAvatar: () => req<User>('/me/avatar', { method: 'DELETE' }),
  users: (ids: number[]) => req<User[]>(`/users?ids=${ids.join(',')}`),
  uploadAvatar: async (file: File): Promise<User> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${getServer()}/api/me/avatar`, {   // no content-type: the browser sets the multipart boundary
      method: 'POST', body: form,
      headers: session.token ? { authorization: `Bearer ${session.token}` } : {},
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 413 ? 'Photo is larger than 10 MB' : body.detail || `Upload failed (HTTP ${res.status})`);
    return body;
  },
  markRead: (id: number, messageId: number) =>
    req(`/channels/${id}/read?message_id=${messageId}`, { method: 'POST' }),
};

/** Full URL for a server file path such as a profile picture (/api/media/av_….jpg). */
export const fileUrl = (path?: string | null) => (path ? getServer() + path : '');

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
  send(channel_id: number, text: string, client_id: string, reply_to?: number) {
    this.raw({ type: 'send', channel_id, text, client_id, reply_to });
  }
  typing(channel_id: number) { this.raw({ type: 'typing', channel_id }); }
  private setStatus(s: Realtime['status']) { this.status = s; this.onStatus?.(s); }
}
