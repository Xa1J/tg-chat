import { useEffect, useState } from 'react';
import { fileUrl } from '../api';
import { colorFor, initials } from '../util';

interface Props {
  id: number;
  name: string;
  size?: number;
  url?: string | null;          // profile picture path; falls back to coloured initials
  onClick?: () => void;
}

export default function Avatar({ id, name, size = 48, url, onClick }: Props) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);
  const cls = `avatar ${onClick ? 'clickable' : ''}`;
  const style = { width: size, height: size };
  const click = onClick ? (e: React.MouseEvent) => { e.stopPropagation(); onClick(); } : undefined;

  if (url && !broken) {
    return <img className={`${cls} avatar-img`} src={fileUrl(url)} alt={name} style={style}
      draggable={false} onError={() => setBroken(true)} onClick={click} />;
  }
  return (
    <div className={cls} style={{ ...style, background: colorFor(id), fontSize: size * 0.38 }} onClick={click}>
      {initials(name)}
    </div>
  );
}
