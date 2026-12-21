import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, Channel, Message, Realtime, ReplyPreview, User } from '../api';
import { clock, colorFor, copyText, dayLabel, fileSize, kindOfFile, replySnippet } from '../util';
import Avatar from './Avatar';
import Media, { Lightbox } from './Media';
import MessageMenu, { MenuAction } from './MessageMenu';

const toPreview = (m: Message): ReplyPreview => ({
  id: m.id, author_id: m.author_id, author_name: m.author_name, text: m.text, kind: m.attachment?.kind ?? null,
});

const MAX_UPLOAD_MB = 50;

interface Props {
  me: User;
  channel: Channel;
  rt: Realtime;
  onBack: () => void;
  onJoined: () => void;
  onLeft: () => void;
  onRead: (channelId: number) => void;
  users: Record<number, User>;                 // names & profile pictures
  ensureUsers: (ids: number[]) => void;
  onShowUser: (id: number) => void;
}

export default function ChatView({ me, channel, rt, onBack, onJoined, onLeft, onRead, users, ensureUsers, onShowUser }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);
  const [typing, setTyping] = useState<Record<number, { name: string; until: number }>>({});
  const [error, setError] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const prevHeight = useRef<number | null>(null);
  const lastTypingSent = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);          // attachment waiting for a caption
  const [filePreview, setFilePreview] = useState<string>('');
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [menu, setMenu] = useState<{ msg: Message; x: number; y: number } | null>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [othersRead, setOthersRead] = useState(channel.others_read_id || 0);
  const longPress = useRef<number | undefined>(undefined);

  useEffect(() => { setOthersRead(r => Math.max(r, channel.others_read_id || 0)); }, [channel.others_read_id]);

  // preview thumbnail for the selected file
  useEffect(() => {
    if (!file || kindOfFile(file) !== 'image') { setFilePreview(''); return; }
    const url = URL.createObjectURL(file);
    setFilePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // initial load
  useEffect(() => {
    setMessages([]); setHasMore(true); setTyping({}); setError(''); setReplyTo(null); setEditing(null);
    if (!channel.is_member) { setLoading(false); return; }
    setLoading(true); stickToBottom.current = true;
    let cancelled = false;
    api.messages(channel.id).then(ms => {
      if (cancelled) return;
      setMessages(ms); setHasMore(ms.length === 50); setLoading(false);
    }).catch(e => { setError(e.message); setLoading(false); });
    inputRef.current?.focus();
    return () => { cancelled = true; };
  }, [channel.id, channel.is_member]);

  // realtime events
  useEffect(() => rt.on(ev => {
    if (ev.type === 'message' && ev.message.channel_id === channel.id) {
      const m: Message = ev.message;
      setMessages(prev => {
        if (prev.some(x => x.id === m.id)) return prev;
        let next = prev;
        if (m.author_id === me.id) {
          // match our optimistic text message (media uploads are matched by their HTTP response)
          const i = m.attachment ? -1 : prev.findIndex(x => x.pending && !x.attachment && x.text === m.text);
          if (i >= 0) next = [...prev.slice(0, i), ...prev.slice(i + 1)];
        }
        return [...next, m];
      });
      setTyping(t => { const { [m.author_id]: _, ...rest } = t; return rest; });
    } else if (ev.type === 'edited' && ev.message.channel_id === channel.id) {
      const m: Message = ev.message;
      setMessages(prev => prev.map(x => {
        if (x.id === m.id) return { ...m, reactions: x.reactions };
        if (x.reply_to && x.reply_to.id === m.id) return { ...x, reply_to: { ...x.reply_to, text: m.text } };
        return x;
      }));
    } else if (ev.type === 'deleted' && ev.channel_id === channel.id) {
      setMessages(prev => prev.filter(x => x.id !== ev.id).map(x =>
        x.reply_to && x.reply_to.id === ev.id ? { ...x, reply_to: { ...x.reply_to, deleted: true } } : x));
      setReplyTo(r => (r?.id === ev.id ? null : r));
      setEditing(e => { if (e?.id === ev.id) { setText(''); return null; } return e; });
      setMenu(mn => (mn?.msg.id === ev.id ? null : mn));
    } else if (ev.type === 'reactions' && ev.channel_id === channel.id) {
      setMessages(prev => prev.map(x => (x.id === ev.message_id ? { ...x, reactions: ev.reactions } : x)));
    } else if (ev.type === 'read' && ev.channel_id === channel.id && ev.user_id !== me.id) {
      setOthersRead(r => Math.max(r, ev.message_id));
    } else if (ev.type === 'typing' && ev.channel_id === channel.id && ev.user_id !== me.id) {
      setTyping(t => ({ ...t, [ev.user_id]: { name: ev.name, until: Date.now() + 4000 } }));
    } else if (ev.type === 'reconnected' && channel.is_member) {
      // catch up on anything missed while offline
      api.messages(channel.id).then(ms => setMessages(prev => {
        const ids = new Set(prev.map(x => x.id));
        return [...prev, ...ms.filter(x => !ids.has(x.id))].sort((a, b) => (a.pending ? 1e15 : a.id) - (b.pending ? 1e15 : b.id));
      }));
    }
  }), [rt, channel.id, channel.is_member, me.id]);

  // expire typing indicators
  useEffect(() => {
    const t = setInterval(() => setTyping(cur => {
      const now = Date.now();
      const next = Object.fromEntries(Object.entries(cur).filter(([, v]) => v.until > now));
      return Object.keys(next).length === Object.keys(cur).length ? cur : next;
    }), 1000);
    return () => clearInterval(t);
  }, []);

  // scroll handling: stay at bottom for new messages, keep position when loading older
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevHeight.current !== null) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
      prevHeight.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  // photos and videos change height when they finish loading: stay pinned to the bottom
  useEffect(() => {
    if (!inner.current) return;
    const ro = new ResizeObserver(() => {
      const el = scroller.current;
      if (el && stickToBottom.current && prevHeight.current === null) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);

  // load names/photos for everyone in view
  useEffect(() => {
    ensureUsers([...new Set(messages.flatMap(m => (m.reply_to ? [m.author_id, m.reply_to.author_id] : [m.author_id])))]);
  }, [messages, ensureUsers]);
  const nameOf = (id: number, fallback: string) => users[id]?.display_name ?? fallback;

  // mark read
  useEffect(() => {
    const last = [...messages].reverse().find(m => !m.pending);
    if (last && channel.is_member && document.hasFocus()) {
      api.markRead(channel.id, last.id).catch(() => {});
      onRead(channel.id);
    }
  }, [messages, channel.id, channel.is_member]); // eslint-disable-line

  async function onScroll() {
    const el = scroller.current!;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 200 && hasMore && !loading && messages.length) {
      setLoading(true);
      const first = messages.find(m => !m.pending);
      const older = await api.messages(channel.id, first?.id);
      prevHeight.current = el.scrollHeight;
      setMessages(prev => [...older, ...prev]);
      setHasMore(older.length === 50);
      setLoading(false);
    }
  }

  /** Pick files: one file waits for a caption, several are sent right away. */
  function pickFiles(list: FileList | File[] | null) {
    const files = Array.from(list || []);
    if (!files.length) return;
    if (files.length === 1) { setFile(files[0]); inputRef.current?.focus(); return; }
    files.forEach(f => sendFile(f, ''));
  }

  async function sendFile(f: File, caption: string, reply?: Message | null) {
    if (f.size > MAX_UPLOAD_MB * 1024 * 1024) { setError(`“${f.name}” is larger than ${MAX_UPLOAD_MB} MB`); return; }
    stickToBottom.current = true;
    const client_id = Math.random().toString(36).slice(2);
    const localUrl = URL.createObjectURL(f);
    const temp: Message = { id: -Date.now(), channel_id: channel.id, author_id: me.id, author_name: me.display_name,
      text: caption, created_at: new Date().toISOString(), pending: true, client_id, progress: 0, localUrl,
      attachment: { url: '', name: f.name, kind: kindOfFile(f), size: f.size },
      reply_to: reply ? toPreview(reply) : null };
    setMessages(prev => [...prev, temp]);
    try {
      const m = await api.sendMedia(channel.id, f, caption, p =>
        setMessages(prev => prev.map(x => (x.client_id === client_id ? { ...x, progress: p } : x))), reply?.id);
      // the WebSocket may have delivered it already; either way keep exactly one copy, in server order
      setMessages(prev => (prev.some(x => x.id === m.id)
        ? prev.filter(x => x.client_id !== client_id)
        : prev.map(x => (x.client_id === client_id ? m : x))
      ).sort((x, y) => (x.pending ? 1e15 : x.id) - (y.pending ? 1e15 : y.id)));
    } catch (e: any) {
      setError(`${f.name}: ${e.message}`);
      setMessages(prev => prev.filter(x => x.client_id !== client_id));
    } finally {
      setTimeout(() => URL.revokeObjectURL(localUrl), 5000);
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const files = Array.from(e.clipboardData.files);
    if (files.length) { e.preventDefault(); pickFiles(files); }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault(); setDragging(false);
    if (channel.is_member) pickFiles(e.dataTransfer.files);
  }

  async function send() {
    const t = text.trim();
    if (editing) return saveEdit();
    const reply = replyTo;
    if (file) {
      const f = file;
      setFile(null); setText(''); setReplyTo(null);
      await sendFile(f, t, reply);
      return;
    }
    if (!t) return;
    setText(''); setReplyTo(null);
    stickToBottom.current = true;
    const client_id = Math.random().toString(36).slice(2);
    const temp: Message = { id: -Date.now(), channel_id: channel.id, author_id: me.id, author_name: me.display_name,
      text: t, created_at: new Date().toISOString(), pending: true, client_id,
      reply_to: reply ? toPreview(reply) : null };
    setMessages(prev => [...prev, temp]);
    if (rt.open) rt.send(channel.id, t, client_id, reply?.id);
    else {
      try {
        const m = await api.send(channel.id, t, reply?.id);
        setMessages(prev => prev.some(x => x.id === m.id)
          ? prev.filter(x => x.client_id !== client_id)
          : prev.map(x => (x.client_id === client_id ? m : x)));
      } catch (e: any) { setError(e.message); setMessages(prev => prev.filter(x => x.client_id !== client_id)); }
    }
  }

  async function saveEdit() {
    const m = editing!;
    const t = text.trim();
    setEditing(null); setText('');
    if (t === m.text) return;
    if (!t && !m.attachment) return remove(m);   // emptied a text message = delete it, like Telegram
    const before = m.text;
    setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, text: t, edited_at: new Date().toISOString() } : x)));
    try { await api.edit(channel.id, m.id, t); }
    catch (err: any) {
      setError(err.message);
      setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, text: before } : x)));
    }
  }

  async function remove(m: Message) {
    if (!confirm('Delete this message for everyone?')) return;
    try { await api.remove(channel.id, m.id); }   // the 'deleted' event removes it everywhere
    catch (err: any) { setError(err.message); }
  }

  async function toggleReaction(m: Message, emoji: string) {
    // optimistic: one reaction per person; the same emoji again removes it
    const apply = (rs: Record<string, number[]> = {}) => {
      const had = rs[emoji]?.includes(me.id);
      const next: Record<string, number[]> = {};
      for (const [e, ids] of Object.entries(rs)) {
        const left = ids.filter(id => id !== me.id);
        if (left.length) next[e] = left;
      }
      if (!had) next[emoji] = [...(next[emoji] || []), me.id];
      return next;
    };
    setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, reactions: apply(x.reactions) } : x)));
    try {
      const { reactions } = await api.react(channel.id, m.id, emoji);
      setMessages(prev => prev.map(x => (x.id === m.id ? { ...x, reactions } : x)));
    } catch (err: any) { setError(err.message); }
  }

  function startReply(m: Message) {
    setEditing(null); setReplyTo(m); inputRef.current?.focus();
  }

  function startEdit(m: Message) {
    setReplyTo(null); setFile(null); setEditing(m); setText(m.text);
    setTimeout(() => { const el = inputRef.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  }

  function onMenuAction(m: Message, a: MenuAction) {
    if (a === 'reply') startReply(m);
    else if (a === 'copy') copyText(m.text);
    else if (a === 'edit') startEdit(m);
    else if (a === 'delete') remove(m);
  }

  const openMenu = useCallback((m: Message, x: number, y: number) => {
    if (!channel.is_member) return;
    navigator.vibrate?.(10);
    setMenu({ msg: m, x, y });
  }, [channel.is_member]);

  /** Tap a reply quote: jump to the original and flash it. */
  function jumpTo(id: number) {
    const el = scroller.current?.querySelector(`[data-mid="${id}"]`);
    if (!el) { setError('The original message is further up — scroll up to load it.'); return; }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlight(id);
    setTimeout(() => setHighlight(h => (h === id ? null : h)), 1500);
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); return; }
    if (e.key === 'Escape') {
      if (file) { setFile(null); return; }
      if (editing) { setEditing(null); setText(''); return; }
      if (replyTo) { setReplyTo(null); return; }
    }
    // ↑ in an empty box edits your last message (Telegram shortcut)
    if (e.key === 'ArrowUp' && !text && !file && !editing) {
      const last = [...messages].reverse().find(m => m.author_id === me.id && !m.pending);
      if (last) { e.preventDefault(); startEdit(last); return; }
    }
    if (Date.now() - lastTypingSent.current > 2500) { rt.typing(channel.id); lastTypingSent.current = Date.now(); }
  }

  async function join() { await api.join(channel.id); onJoined(); }
  async function leave() { if (confirm(`Leave “${channel.title}”?`)) { await api.leave(channel.id); onLeft(); } }

  const typers = Object.values(typing).map(t => t.name);
  const subtitle = typers.length
    ? `${typers.slice(0, 2).join(', ')}${typers.length > 2 ? ` and ${typers.length - 2} more` : ''} typing…`
    : `${channel.members} member${channel.members === 1 ? '' : 's'}`;

  return (
    <section className={`chat ${dragging ? 'dragging' : ''}`}
      onDragOver={e => { if (channel.is_member && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={onDrop}>
      {dragging && <div className="drop-hint" onDragLeave={() => setDragging(false)}><span>Drop files to send</span></div>}
      {lightbox && <Lightbox src={lightbox} onClose={() => setLightbox(null)} />}
      {menu && (
        <MessageMenu msg={menu.msg} x={menu.x} y={menu.y}
          myReaction={Object.entries(menu.msg.reactions || {}).find(([, ids]) => ids.includes(me.id))?.[0]}
          canEdit={menu.msg.author_id === me.id && !menu.msg.pending}
          canDelete={!menu.msg.pending && (menu.msg.author_id === me.id || channel.owner_id === me.id)}
          onReact={e => toggleReaction(menu.msg, e)}
          onAction={a => onMenuAction(menu.msg, a)}
          onClose={() => setMenu(null)} />
      )}
      <header className="chat-head">
        <button className="icon back" onClick={onBack} aria-label="Back">
          <svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z"/></svg>
        </button>
        <Avatar id={channel.id} name={channel.title} size={40} />
        <div className="chat-title">
          <b>{channel.title}</b>
          <span className={typers.length ? 'accent' : 'muted'}>{subtitle}</span>
        </div>
        {channel.is_member && channel.owner_id !== me.id && (
          <button className="link small" onClick={leave}>Leave</button>
        )}
      </header>

      <div className="messages" ref={scroller} onScroll={onScroll}>
       <div className="messages-inner" ref={inner}>
        {loading && <div className="loader">Loading…</div>}
        {!channel.is_member && (
          <div className="empty">{channel.description || 'This channel has no description.'}</div>
        )}
        {channel.is_member && !loading && messages.length === 0 && <div className="empty">No messages here yet. Say hi!</div>}
        {messages.map((m, i) => {
          const prev = messages[i - 1], next = messages[i + 1];
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
          const mine = m.author_id === me.id;
          const firstInGroup = newDay || !prev || prev.author_id !== m.author_id;
          const lastInGroup = !next || next.author_id !== m.author_id
            || new Date(next.created_at).toDateString() !== new Date(m.created_at).toDateString();
          return (
            <div key={m.client_id || m.id}>
              {newDay && <div className="day"><span>{dayLabel(m.created_at)}</span></div>}
              <div className={`row ${mine ? 'mine' : ''} ${lastInGroup ? 'tail' : ''} ${highlight === m.id ? 'flash' : ''}`}
                data-mid={m.pending ? undefined : m.id}>
                {!mine && (lastInGroup
                  ? <Avatar id={m.author_id} name={nameOf(m.author_id, m.author_name)} url={users[m.author_id]?.avatar_url} size={34}
                      onClick={() => onShowUser(m.author_id)} />
                  : <div style={{ width: 34, flex: 'none' }} />)}
                <div className={`bubble ${m.attachment ? `has-media ${m.text ? '' : 'no-caption'}` : ''} ${editing?.id === m.id ? 'being-edited' : ''}`}
                  onContextMenu={e => { e.preventDefault(); openMenu(m, e.clientX, e.clientY); }}
                  onDoubleClick={e => { if (!m.pending && channel.is_member && !(e.target as HTMLElement).closest('a,video,audio,img')) { window.getSelection()?.removeAllRanges(); startReply(m); } }}
                  onTouchStart={e => {
                    const t = e.touches[0];
                    longPress.current = window.setTimeout(() => openMenu(m, t.clientX, t.clientY), 450);
                  }}
                  onTouchMove={() => clearTimeout(longPress.current)}
                  onTouchEnd={() => clearTimeout(longPress.current)}>
                  {!mine && firstInGroup && (
                    <div className="author" style={{ color: colorFor(m.author_id) }} onClick={() => onShowUser(m.author_id)}>
                      {nameOf(m.author_id, m.author_name)}
                    </div>
                  )}
                  {m.reply_to && (
                    <button className="reply-quote" style={{ borderColor: colorFor(m.reply_to.author_id) }}
                      onClick={() => !m.reply_to!.deleted && jumpTo(m.reply_to!.id)}>
                      <b style={{ color: colorFor(m.reply_to.author_id) }}>{nameOf(m.reply_to.author_id, m.reply_to.author_name)}</b>
                      <span className={m.reply_to.deleted ? 'muted' : ''}>{replySnippet(m.reply_to)}</span>
                    </button>
                  )}
                  {m.attachment && (
                    <Media att={m.attachment} localUrl={m.localUrl} progress={m.pending ? m.progress : undefined} onOpenImage={setLightbox} />
                  )}
                  {m.text && <span className="text">{m.text}</span>}
                  {m.reactions && Object.keys(m.reactions).length > 0 && (
                    <div className="reactions">
                      {Object.entries(m.reactions).map(([emoji, ids]) => (
                        <button key={emoji} className={`reaction ${ids.includes(me.id) ? 'mine' : ''}`}
                          onClick={() => toggleReaction(m, emoji)} title={`${ids.length} reaction${ids.length === 1 ? '' : 's'}`}>
                          <span>{emoji}</span><span className="count">{ids.length}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <span className="meta">
                    {m.edited_at && <span className="edited">edited </span>}
                    {clock(m.created_at)}
                    {mine && <span className={`tick ${!m.pending && m.id <= othersRead ? 'read' : ''}`}>
                      {m.pending ? ' 🕓' : m.id <= othersRead ? ' ✓✓' : ' ✓'}</span>}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
       </div>
      </div>

      {error && <div className="error inline" onClick={() => setError('')}>{error}</div>}

      {channel.is_member ? (
        <footer className="composer">
          {(replyTo || editing) && (
            <div className="compose-context">
              <span className="ctx-icon">{editing ? '✎' : '↩︎'}</span>
              <div className="ctx-body" onClick={() => jumpTo((editing || replyTo)!.id)}>
                <b>{editing ? 'Edit message' : `Reply to ${replyTo!.author_name}`}</b>
                <span>{replySnippet(toPreview((editing || replyTo)!))}</span>
              </div>
              <button className="icon" aria-label="Cancel"
                onClick={() => { if (editing) setText(''); setEditing(null); setReplyTo(null); }}>✕</button>
            </div>
          )}
          {file && (
            <div className="attach-preview">
              {filePreview
                ? <img src={filePreview} alt="" />
                : <span className="file-icon small">{kindOfFile(file) === 'video' ? '🎬' : kindOfFile(file) === 'audio' ? '🎵' : '📄'}</span>}
              <div className="attach-info">
                <b>{file.name}</b>
                <span className="muted">{fileSize(file.size)} · add a caption or press Enter</span>
              </div>
              <button className="icon" onClick={() => setFile(null)} aria-label="Remove attachment">✕</button>
            </div>
          )}
          <button className="icon attach" onClick={() => fileInput.current?.click()} aria-label="Attach photo, video or file" disabled={!!editing}>
            <svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M16.5 6v11.5a4 4 0 0 1-8 0V5a2.5 2.5 0 0 1 5 0v10.5a1 1 0 0 1-2 0V6H10v9.5a2.5 2.5 0 0 0 5 0V5a4 4 0 0 0-8 0v12.5a5.5 5.5 0 0 0 11 0V6z"/></svg>
          </button>
          <input ref={fileInput} type="file" multiple hidden
            onChange={e => { pickFiles(e.target.files); e.target.value = ''; }} />
          <textarea ref={inputRef} rows={1} value={text} placeholder={editing ? 'Edit message' : file ? 'Add a caption…' : 'Message'}
            onChange={e => setText(e.target.value)} onKeyDown={onKey} onPaste={onPaste} maxLength={4096} />
          <button className="send" onClick={send} disabled={!editing && !text.trim() && !file} aria-label={editing ? 'Save' : 'Send'}>
            {editing
              ? <svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>
              : <svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/></svg>}
          </button>
        </footer>
      ) : (
        <footer className="composer join"><button className="primary wide" onClick={join}>Join channel</button></footer>
      )}
    </section>
  );
}
