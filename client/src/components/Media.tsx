import { useEffect } from 'react';
import { Attachment, mediaUrl } from '../api';
import { fileSize } from '../util';

interface Props {
  att: Attachment;
  localUrl?: string;      // object URL while the file is still uploading
  progress?: number;      // 0..1 while uploading
  onOpenImage: (src: string) => void;
  onLoad?: () => void;    // media changed size after loading (keeps the chat scrolled to the bottom)
}

/** Shows a message attachment: photo, video player, audio player or a file card. */
export default function Media({ att, localUrl, progress, onOpenImage, onLoad }: Props) {
  const src = localUrl || mediaUrl(att);
  const uploading = progress !== undefined;

  let body;
  if (att.kind === 'image') {
    body = <img className="media-img" src={src} alt={att.name} loading="lazy" onLoad={onLoad} onClick={() => !uploading && onOpenImage(src)} />;
  } else if (att.kind === 'video') {
    body = <video className="media-video" src={src} controls={!uploading} preload="metadata" playsInline onLoadedMetadata={onLoad} />;
  } else if (att.kind === 'audio') {
    body = (
      <div className="media-audio">
        <div className="file-name">{att.name}</div>
        <audio src={src} controls={!uploading} preload="none" />
      </div>
    );
  } else {
    body = (
      <a className="media-file" href={uploading ? undefined : mediaUrl(att, true)} download={att.name}
         target="_blank" rel="noopener noreferrer">
        <span className="file-icon">
          <svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M5 20h14v-2H5v2zm14-9h-4V3H9v8H5l7 7 7-7z"/></svg>
        </span>
        <span className="file-info">
          <span className="file-name">{att.name}</span>
          <span className="file-size">{fileSize(att.size)}</span>
        </span>
      </a>
    );
  }

  return (
    <div className={`media media-${att.kind}`}>
      {body}
      {uploading && (
        <div className="upload-overlay">
          <svg viewBox="0 0 36 36" width="48" height="48">
            <circle cx="18" cy="18" r="16" fill="rgba(0,0,0,.45)" />
            <circle cx="18" cy="18" r="13" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round"
              strokeDasharray={`${Math.max(0.03, progress!) * 81.7} 81.7`} transform="rotate(-90 18 18)" />
          </svg>
          <span>{Math.round(progress! * 100)}%</span>
        </div>
      )}
    </div>
  );
}

/** Full-screen photo viewer. Closes on click or Escape. */
export function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="lightbox" onClick={onClose}>
      <img src={src} alt="" onClick={e => e.stopPropagation()} />
      <button className="lightbox-close" aria-label="Close" onClick={onClose}>✕</button>
    </div>
  );
}
