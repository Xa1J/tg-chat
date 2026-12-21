import { useState } from 'react';
import { api, getServer, isInstalledApp, isMobileApp, session, setServer, User } from '../api';

export default function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [server, setSrv] = useState(getServer());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!server.trim()) { setError('Enter the server address, e.g. http://192.168.1.23:8080'); return; }
    setBusy(true);
    try {
      setServer(server);
      const res = mode === 'login'
        ? await api.login(username, password)
        : await api.register(username, password, displayName || undefined);
      session.save(res.token, res.user);
      onLogin(res.user);
    } catch (err: any) {
      // "Failed to fetch" (Chrome/Electron) or "Load failed" (Safari/iPhone) = server not reachable
      setError(err instanceof TypeError
        ? `Can't reach the server at ${server}. Check the address${isMobileApp() ? ' and that the phone is on the same Wi-Fi as the computer' : ' and that Docker is running'}.`
        : err.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">
          <svg viewBox="0 0 24 24" width="48" height="48"><path fill="currentColor" d="M12 3C6.5 3 2 6.9 2 11.7c0 2.5 1.2 4.7 3.2 6.3L4.4 21.5l4.1-2.1c1.1.3 2.3.5 3.5.5 5.5 0 10-3.9 10-8.7S17.5 3 12 3zm-4.5 10.2a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm4.5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm4.5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z"/></svg>
        </div>
        <h1>TG Chat</h1>
        <p className="muted">{mode === 'login' ? 'Sign in to continue' : 'Create an account'}</p>

        <label>Username<input value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" required minLength={3} pattern="[A-Za-z0-9_]+" /></label>
        {mode === 'register' && (
          <label>Display name<input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="optional" /></label>
        )}
        <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={6} /></label>
        {/* In the Mac/iPhone apps the server address matters, so show the box open */}
        <details className="server-box" open={isInstalledApp() || !server}>
          <summary>Server: {server || 'not set'}</summary>
          <label>Server address
            <input value={server} onChange={e => setSrv(e.target.value)} inputMode="url" autoCapitalize="off" autoCorrect="off"
              placeholder="http://192.168.1.23:8080" />
          </label>
          {isMobileApp() && <span className="hint">Your Mac’s IP and port 8080. Find the IP with <code>ipconfig getifaddr en0</code>.</span>}
        </details>

        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>{busy ? '…' : mode === 'login' ? 'Sign in' : 'Sign up'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? "No account? Sign up" : 'Have an account? Sign in'}
        </button>
      </form>
    </div>
  );
}
