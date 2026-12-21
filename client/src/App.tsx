import { IonApp, setupIonicReact } from '@ionic/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, Channel, Realtime, session, User } from './api';
import ChannelList from './components/ChannelList';
import ChatView from './components/ChatView';
import Profile from './components/Profile';
import Login from './pages/Login';

setupIonicReact({ mode: 'md' });

export default function App() {
  const [me, setMe] = useState<User | null>(session.token ? session.user : null);
  const updateMe = useCallback((u: User) => { if (session.token) session.save(session.token, u); setMe(u); }, []);
  return (
    <IonApp>
      {me
        ? <Messenger me={me} onMe={updateMe} onLogout={() => { session.clear(); setMe(null); }} />
        : <Login onLogin={setMe} />}
    </IonApp>
  );
}

function Messenger({ me, onMe, onLogout }: { me: User; onMe: (u: User) => void; onLogout: () => void }) {
  const rt = useMemo(() => new Realtime(), []);
  const [status, setStatus] = useState(rt.status);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  // ---- names & profile pictures, cached for everyone we see in chats ----
  const [users, setUsers] = useState<Record<number, User>>(() => ({ [me.id]: me }));
  const [profileId, setProfileId] = useState<number | null>(null);
  const usersRef = useRef(users); usersRef.current = users;
  const requested = useRef(new Set<number>());
  const queue = useRef(new Set<number>());
  const flush = useRef<number | undefined>(undefined);

  /** Fetch any users we don't know yet, batched into one request. */
  const ensureUsers = useCallback((ids: number[]) => {
    for (const id of ids) if (!usersRef.current[id] && !requested.current.has(id)) queue.current.add(id);
    if (!queue.current.size || flush.current) return;
    flush.current = window.setTimeout(async () => {
      const batch = [...queue.current].slice(0, 200);
      batch.forEach(id => { queue.current.delete(id); requested.current.add(id); });
      flush.current = undefined;
      try {
        const list = await api.users(batch);
        setUsers(u => ({ ...u, ...Object.fromEntries(list.map(x => [x.id, x])) }));
      } catch { batch.forEach(id => requested.current.delete(id)); }
      if (queue.current.size) ensureUsers([]);
    }, 30);
  }, []);

  const saveUser = useCallback((u: User) => {
    setUsers(prev => ({ ...prev, [u.id]: u }));
    if (u.id === me.id) onMe(u);
  }, [me.id, onMe]);

  // someone (maybe us, on another device) changed their name or photo
  useEffect(() => rt.on(ev => { if (ev.type === 'profile') saveUser(ev.user); }), [rt, saveUser]);
  // after a reconnect, refresh what we have cached (we may have missed changes)
  useEffect(() => rt.on(ev => {
    if (ev.type !== 'reconnected') return;
    const ids = Object.keys(usersRef.current).map(Number);
    if (ids.length) api.users(ids.slice(0, 200)).then(list => setUsers(u => ({ ...u, ...Object.fromEntries(list.map(x => [x.id, x])) }))).catch(() => {});
  }), [rt]);

  const reload = useCallback(() => api.channels(query).then(setChannels).catch(() => {}), [query]);

  useEffect(() => { rt.onStatus = setStatus; rt.connect(); return () => rt.close(); }, [rt]);
  useEffect(() => { const t = setTimeout(reload, query ? 250 : 0); return () => clearTimeout(t); }, [reload, query]);

  // keep the channel list live: last message, unread counter, order
  useEffect(() => rt.on(ev => {
    if (ev.type === 'reconnected') { reload(); return; }
    // an edit or delete can change a channel's last-message preview
    if (ev.type === 'edited' || ev.type === 'deleted') { reload(); return; }
    if (ev.type !== 'message') return;
    const m = ev.message;
    setChannels(prev => {
      const i = prev.findIndex(c => c.id === m.channel_id);
      if (i < 0) { reload(); return prev; }
      const c = prev[i];
      const isOpen = activeRef.current === c.id && document.hasFocus();
      const updated = { ...c, last_message: m, unread: m.author_id === me.id || isOpen ? c.unread : c.unread + 1 };
      return [updated, ...prev.slice(0, i), ...prev.slice(i + 1)];
    });
  }), [rt, reload, me.id]);

  // the server subscribes/unsubscribes our live socket on join/leave, so a list refresh is enough
  const afterMembershipChange = async () => { await reload(); };

  const active = channels.find(c => c.id === activeId) || null;

  // Android hardware back / browser back closes the chat on mobile
  useEffect(() => {
    if (activeId === null) return;
    history.pushState({ chat: activeId }, '');
    const onPop = () => setActiveId(null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [activeId]);

  return (
    <div className={`layout ${active ? 'has-chat' : ''}`}>
      <ChannelList
        me={me} channels={channels} activeId={activeId} status={status}
        query={query} onQuery={setQuery}
        onOpen={c => setActiveId(c.id)}
        onCreate={async (t, d) => { const c = await api.createChannel(t, d); await afterMembershipChange(); setActiveId(c.id); }}
        onLogout={() => { rt.close(); onLogout(); }}
        onProfile={() => setProfileId(me.id)}
      />
      {active ? (
        <ChatView
          key={active.id} me={me} channel={active} rt={rt}
          users={users} ensureUsers={ensureUsers} onShowUser={setProfileId}
          onBack={() => history.back()}
          onJoined={afterMembershipChange}
          onLeft={async () => { setActiveId(null); await afterMembershipChange(); }}
          onRead={id => setChannels(prev => prev.map(c => (c.id === id && c.unread ? { ...c, unread: 0 } : c)))}
        />
      ) : (
        <div className="placeholder"><span>Select a channel to start messaging</span></div>
      )}
      {profileId !== null && users[profileId] && (
        <Profile user={users[profileId]} editable={profileId === me.id}
          onSaved={saveUser} onClose={() => setProfileId(null)} />
      )}
    </div>
  );
}
