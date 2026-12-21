import { useState } from 'react';
import { Channel, User } from '../api';
import { previewText, shortTime } from '../util';
import Avatar from './Avatar';

interface Props {
  me: User;
  channels: Channel[];
  activeId: number | null;
  status: string;
  query: string;
  onQuery: (q: string) => void;
  onOpen: (c: Channel) => void;
  onCreate: (title: string, description: string) => Promise<void>;
  onLogout: () => void;
  onProfile: () => void;
}

export default function ChannelList(p: Props) {
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [menu, setMenu] = useState(false);

  const joined = p.channels.filter(c => c.is_member);
  const others = p.channels.filter(c => !c.is_member);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    await p.onCreate(title.trim(), desc.trim());
    setTitle(''); setDesc(''); setCreating(false);
  }

  const row = (c: Channel) => (
    <button key={c.id} className={`chan ${c.id === p.activeId ? 'active' : ''}`} onClick={() => p.onOpen(c)}>
      <Avatar id={c.id} name={c.title} size={52} />
      <div className="chan-body">
        <div className="chan-top">
          <span className="chan-title">{c.title}</span>
          {c.last_message && <span className="chan-time">{shortTime(c.last_message.created_at)}</span>}
        </div>
        <div className="chan-bottom">
          <span className="chan-preview">
            {c.last_message
              ? <><span className="chan-author">{c.last_message.author_id === p.me.id ? 'You' : c.last_message.author_name}: </span>{previewText(c.last_message)}</>
              : <span className="muted">{c.is_member ? 'No messages yet' : `${c.members} member${c.members === 1 ? '' : 's'}`}</span>}
          </span>
          {c.unread > 0 && <span className="badge">{c.unread > 999 ? '999+' : c.unread}</span>}
        </div>
      </div>
    </button>
  );

  return (
    <aside className="sidebar">
      <header className="side-head">
        <button className="icon" onClick={() => setMenu(!menu)} aria-label="Menu">
          <svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z"/></svg>
        </button>
        <input className="search" placeholder="Search" value={p.query} onChange={e => p.onQuery(e.target.value)} />
        {menu && (
          <div className="menu" onClick={() => setMenu(false)}>
            <button className="menu-user" onClick={p.onProfile}>
              <Avatar id={p.me.id} name={p.me.display_name} url={p.me.avatar_url} size={40} />
              <div><b>{p.me.display_name}</b><div className="muted">@{p.me.username}</div></div>
            </button>
            <button onClick={p.onProfile}>My profile</button>
            <button onClick={() => setCreating(true)}>New channel</button>
            <button onClick={p.onLogout}>Log out</button>
          </div>
        )}
      </header>
      {p.status !== 'online' && <div className="conn">{p.status === 'connecting' ? 'Connecting…' : 'Waiting for network…'}</div>}

      <div className="chan-list">
        {joined.map(row)}
        {others.length > 0 && <div className="section">{p.query ? 'Global search' : 'Discover channels'}</div>}
        {others.map(row)}
        {p.channels.length === 0 && <div className="empty">No channels yet. Create the first one.</div>}
      </div>

      <button className="fab" onClick={() => setCreating(true)} aria-label="New channel">
        <svg viewBox="0 0 24 24" width="26" height="26"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z"/></svg>
      </button>

      {creating && (
        <div className="modal-bg" onClick={() => setCreating(false)}>
          <form className="modal" onClick={e => e.stopPropagation()} onSubmit={create}>
            <h3>New channel</h3>
            <label>Name<input autoFocus value={title} onChange={e => setTitle(e.target.value)} maxLength={128} required /></label>
            <label>Description<input value={desc} onChange={e => setDesc(e.target.value)} maxLength={512} placeholder="optional" /></label>
            <div className="modal-actions">
              <button type="button" className="link" onClick={() => setCreating(false)}>Cancel</button>
              <button className="primary">Create</button>
            </div>
          </form>
        </div>
      )}
    </aside>
  );
}
