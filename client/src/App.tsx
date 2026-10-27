import { IonApp, setupIonicReact } from '@ionic/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, Channel, Realtime, session, User } from './api';
import ChannelList from './components/ChannelList';
import ChatView from './components/ChatView';
import Login from './pages/Login';

setupIonicReact({ mode: 'md' });

export default function App() {
  const [me, setMe] = useState<User | null>(session.token ? session.user : null);
  return <IonApp>{me ? <Messenger me={me} onLogout={() => { session.clear(); setMe(null); }} /> : <Login onLogin={setMe} />}</IonApp>;
}

function Messenger({ me, onLogout }: { me: User; onLogout: () => void }) {
  const rt = useMemo(() => new Realtime(), []);
  const [status, setStatus] = useState(rt.status);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const reload = useCallback(() => api.channels(query).then(setChannels).catch(() => {}), [query]);

  useEffect(() => { rt.onStatus = setStatus; rt.connect(); return () => rt.close(); }, [rt]);
  useEffect(() => { const t = setTimeout(reload, query ? 250 : 0); return () => clearTimeout(t); }, [reload, query]);

  // keep the channel list live: last message, unread counter, order
  useEffect(() => rt.on(ev => {
    if (ev.type === 'reconnected') { reload(); return; }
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
      />
      {active ? (
        <ChatView
          key={active.id} me={me} channel={active} rt={rt}
          onBack={() => history.back()}
          onJoined={afterMembershipChange}
          onLeft={async () => { setActiveId(null); await afterMembershipChange(); }}
          onRead={id => setChannels(prev => prev.map(c => (c.id === id && c.unread ? { ...c, unread: 0 } : c)))}
        />
      ) : (
        <div className="placeholder"><span>Select a channel to start messaging</span></div>
      )}
    </div>
  );
}
