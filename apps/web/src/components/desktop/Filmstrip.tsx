import { useEffect, useRef } from 'react';
import { Columns2 } from 'lucide-react';
import type { PhotoItem } from '@pickloupe/shared';
import { photoUrl } from '../../api';

interface FilmstripProps {
  sessionId: string;
  photos: PhotoItem[];
  activePhotoId: string | null;
  comparePhotoIds: string[];
  onSelect: (photoId: string) => void;
  onToggleComparePhoto: (photoId: string) => void;
}

export function Filmstrip({
  sessionId,
  photos,
  activePhotoId,
  comparePhotoIds,
  onSelect,
  onToggleComparePhoto,
}: FilmstripProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const compareSet = new Set(comparePhotoIds);

  useEffect(() => {
    activeRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [activePhotoId]);

  if (photos.length === 0) return null;

  return (
    <div
      className="quiet-scroll flex h-[92px] shrink-0 items-center gap-2 overflow-x-auto border-t px-4 py-2"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {photos.map((photo) => {
        const isActive = photo.id === activePhotoId;
        const inCompare = compareSet.has(photo.id);
        const statusColor =
          photo.status === 'keep'
            ? 'var(--keep)'
            : photo.status === 'maybe'
              ? 'var(--maybe)'
              : photo.status === 'reject'
                ? 'var(--reject)'
                : 'transparent';

        return (
          <button
            key={photo.id}
            ref={isActive ? activeRef : null}
            type="button"
            onClick={(e) => {
              if (e.shiftKey) {
                onToggleComparePhoto(photo.id);
              } else {
                onSelect(photo.id);
              }
            }}
            className="relative h-[68px] w-[68px] shrink-0 overflow-hidden rounded-lg border-2 transition-transform"
            style={{
              borderColor: isActive
                ? 'var(--accent-warm)'
                : inCompare
                  ? 'var(--ink-primary)'
                  : 'transparent',
              opacity: photo.status === 'reject' && !isActive ? 0.5 : 1,
              backgroundColor: 'var(--bg-canvas)',
            }}
            title={`${photo.filename} (Shift-click to add/remove in compare)`}
          >
            <img
              src={photoUrl(sessionId, photo.id, 'thumb')}
              alt={photo.filename}
              loading="lazy"
              className="h-full w-full object-cover"
              style={{ transform: `rotate(${photo.rotation}deg)` }}
            />
            {statusColor !== 'transparent' && (
              <span
                className="absolute inset-x-0 bottom-0 h-1"
                style={{ backgroundColor: statusColor }}
              />
            )}
            {photo.burstGroupId && (
              <span
                className="absolute left-1 top-1 h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--accent-warm)' }}
                title="Part of a burst group"
              />
            )}
            {inCompare && (
              <span
                className="absolute right-1 top-1 rounded p-0.5"
                style={{ backgroundColor: 'rgba(22, 21, 19, 0.82)', color: '#F2EDE6' }}
              >
                <Columns2 className="h-2.5 w-2.5" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
