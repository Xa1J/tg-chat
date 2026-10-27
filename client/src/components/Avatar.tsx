import { colorFor, initials } from '../util';

export default function Avatar({ id, name, size = 48 }: { id: number; name: string; size?: number }) {
  return (
    <div className="avatar" style={{ width: size, height: size, background: colorFor(id), fontSize: size * 0.38 }}>
      {initials(name)}
    </div>
  );
}
