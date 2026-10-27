import { useState } from 'react';
import { api, getServer, session, setServer, User } from '../api';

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
    setError(''); setBusy(true);
    try {
      setServer(server);
      const res = mode === 'login'
        ? await api.login(username, password)
        : await api.register(username, password, displayName || undefined);
      session.save(res.token, res.user);
      onLogin(res.user);
    } catch (err: any) {
      setError(err.message === 'Failed to fetch' ? `Can't reach server at ${server}` : err.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">
          <svg viewBox="0 0 24 24" width="44" height="44"><path fill="currentColor" d="M2.5 11.3 20.6 4.1c.9-.3 1.6.2 1.3 1.5l-3.1 14.5c-.2 1-.9 1.3-1.7.8l-4.6-3.4-2.2 2.1c-.3.3-.5.4-.9.4l.3-4.7 8.6-7.8c.4-.3-.1-.5-.6-.2L7.1 14l-4.6-1.4c-1-.3-1-1 .1-1.3z"/></svg>
        </div>
        <h1>TG Chat</h1>
        <p className="muted">{mode === 'login' ? 'Sign in to continue' : 'Create an account'}</p>

        <label>Username<input value={username} onChange={e => setUsername(e.target.value)} autoComplete="username" required minLength={3} pattern="[A-Za-z0-9_]+" /></label>
        {mode === 'register' && (
          <label>Display name<input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="optional" /></label>
        )}
        <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={6} /></label>
        <details className="server-box">
          <summary>Server: {server}</summary>
          <label>Server URL<input value={server} onChange={e => setSrv(e.target.value)} placeholder="http://192.168.1.10" /></label>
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
