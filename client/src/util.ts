const PALETTE = ['#e17076', '#7bc862', '#e5ca77', '#65aadd', '#a695e7', '#ee7aae', '#6ec9cb', '#faa774'];

export const colorFor = (id: number) => PALETTE[Math.abs(id) % PALETTE.length];

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?';

export function shortTime(iso: string): string {
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (now.getTime() - d.getTime() < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function dayLabel(iso: string): string {
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === new Date(now.getTime() - 864e5).toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

const KIND_LABEL: Record<string, string> = { image: '🖼 Photo', video: '🎬 Video', audio: '🎵 Audio', file: '📎 File' };

/** Short text for the channel list: caption, or "🖼 Photo" / file name when there's no caption. */
export function previewText(m: { text: string; attachment?: { kind: string; name: string } | null }): string {
  if (!m.attachment) return m.text;
  const label = m.attachment.kind === 'file' ? `📎 ${m.attachment.name}` : KIND_LABEL[m.attachment.kind];
  return m.text ? `${label.split(' ')[0]} ${m.text}` : label;
}

/** Same rules as the backend (backend/app/media.py): decided by file extension. */
export function kindOfFile(f: File): 'image' | 'video' | 'audio' | 'file' {
  const ext = f.name.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'm4a', 'ogg', 'oga', 'wav', 'aac'].includes(ext)) return 'audio';
  return 'file';
}

/** One-line text for a reply quote: "🖼 Photo", "📎 File", caption or text. */
export function replySnippet(r: { text: string; kind?: string | null; deleted?: boolean }): string {
  if (r.deleted) return 'Deleted message';
  if (!r.kind) return r.text;
  const label = KIND_LABEL[r.kind] || KIND_LABEL.file;
  return r.text ? `${label.split(' ')[0]} ${r.text}` : label;
}

/** Copy text; falls back to the old execCommand way where the Clipboard API isn't allowed. */
export async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall back */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  document.execCommand('copy'); ta.remove();
}
