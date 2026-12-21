import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Message, REACTIONS } from '../api';

export type MenuAction = 'reply' | 'copy' | 'edit' | 'delete';

interface Props {
  msg: Message;
  x: number;               // where it was opened (click / long-press point)
  y: number;
  myReaction?: string;
  canEdit: boolean;
  canDelete: boolean;
  onReact: (emoji: string) => void;
  onAction: (a: MenuAction) => void;
  onClose: () => void;
}

/** Telegram-style context menu: a row of reactions on top, actions below. */
export default function MessageMenu({ msg, x, y, myReaction, canEdit, canDelete, onReact, onAction, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // keep the menu fully on screen
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // offsetWidth/Height ignore the opening animation's scale, unlike getBoundingClientRect
    const width = el.offsetWidth, height = el.offsetHeight;
    const pad = 8;
    setPos({
      left: Math.max(pad, Math.min(x, window.innerWidth - width - pad)),
      top: Math.max(pad, Math.min(y, window.innerHeight - height - pad)),
    });
  }, [x, y]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    window.addEventListener('resize', onClose);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('resize', onClose); };
  }, [onClose]);

  const item = (a: MenuAction, label: string, icon: string, danger = false) => (
    <button className={`menu-item ${danger ? 'danger' : ''}`} onClick={() => { onAction(a); onClose(); }}>
      <span className="menu-icon">{icon}</span>{label}
    </button>
  );

  return (
    <div className="msg-menu-bg" onClick={onClose} onContextMenu={e => { e.preventDefault(); onClose(); }}>
      <div className="msg-menu" ref={ref} style={pos} onClick={e => e.stopPropagation()} role="menu">
        {!msg.pending && (
          <div className="reaction-picker">
            {REACTIONS.map(e => (
              <button key={e} className={e === myReaction ? 'picked' : ''} onClick={() => { onReact(e); onClose(); }}
                aria-label={`React ${e}`}>{e}</button>
            ))}
          </div>
        )}
        <div className="menu-items">
          {!msg.pending && item('reply', 'Reply', '↩︎')}
          {msg.text && item('copy', 'Copy text', '⧉')}
          {canEdit && item('edit', 'Edit', '✎')}
          {canDelete && item('delete', 'Delete', '🗑', true)}
        </div>
      </div>
    </div>
  );
}
