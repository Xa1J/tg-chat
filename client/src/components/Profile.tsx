import { useRef, useState } from 'react';
import { api, fileUrl, User } from '../api';
import Avatar from './Avatar';
import { Lightbox } from './Media';

interface Props {
  user: User;
  editable: boolean;            // your own profile
  onSaved: (u: User) => void;
  onClose: () => void;
}

/** Your profile (change photo and name) or someone else's (view only). */
export default function Profile({ user, editable, onSaved, onClose }: Props) {
  const [name, setName] = useState(user.display_name);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function run(label: string, fn: () => Promise<User>) {
    setBusy(label); setError('');
    try { onSaved(await fn()); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  }

  const changed = name.trim() && name.trim() !== user.display_name;

  return (
    <div className="modal-bg" onClick={onClose}>
      {viewing && user.avatar_url && <Lightbox src={fileUrl(user.avatar_url)} onClose={() => setViewing(false)} />}
      <div className="modal profile" onClick={e => e.stopPropagation()}>
        <button className="icon profile-close" onClick={onClose} aria-label="Close">✕</button>
        <div className="profile-photo">
          <Avatar id={user.id} name={user.display_name} url={user.avatar_url} size={120}
            onClick={user.avatar_url ? () => setViewing(true) : editable ? () => fileInput.current?.click() : undefined} />
          {busy === 'photo' && <div className="profile-busy">Uploading…</div>}
        </div>
        <div className="profile-name">
          <h3>{user.display_name}</h3>
          <span className="muted">@{user.username}</span>
        </div>

        {editable && (
          <>
            <div className="profile-actions">
              <button className="primary" disabled={!!busy} onClick={() => fileInput.current?.click()}>
                {user.avatar_url ? 'Change photo' : 'Set profile photo'}
              </button>
              {user.avatar_url && (
                <button className="link danger" disabled={!!busy} onClick={() => run('remove', api.removeAvatar)}>Remove photo</button>
              )}
            </div>
            <input ref={fileInput} type="file" accept="image/*" hidden
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run('photo', () => api.uploadAvatar(f)); }} />
            <form className="profile-form" onSubmit={e => { e.preventDefault(); if (changed) run('name', () => api.updateProfile(name.trim())); }}>
              <label>Display name
                <input value={name} onChange={e => setName(e.target.value)} maxLength={64} />
              </label>
              <button className="primary" disabled={!changed || !!busy}>{busy === 'name' ? 'Saving…' : 'Save name'}</button>
            </form>
          </>
        )}
        {error && <div className="error">{error}</div>}
      </div>
    </div>
  );
}
