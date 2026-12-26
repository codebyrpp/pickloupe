import { useEffect, useMemo, useRef } from 'react';
import { Columns2, FileImage } from 'lucide-react';
import type { PhotoCluster, PhotoItem } from '@pickloupe/shared';
import { usePhotoSrc } from '../../runtime/RuntimeContext';

function FilmstripThumb({
  sessionId,
  photo,
}: {
  sessionId: string;
  photo: PhotoItem;
}) {
  const thumb = usePhotoSrc(sessionId, photo.id, 'thumb');
  if (thumb.status === 'unsupported') {
    return (
      <div
        className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-[9px] font-medium"
        style={{ color: 'var(--ink-muted)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <FileImage className="h-3.5 w-3.5 opacity-60" />
        <span>{photo.extension.replace('.', '').toUpperCase() || 'RAW'}</span>
      </div>
    );
  }
  if (!thumb.src) {
    return <div className="h-full w-full" style={{ backgroundColor: 'var(--bg-canvas)' }} />;
  }
  return (
    <img
      src={thumb.src}
      alt={photo.filename}
      loading="lazy"
      className="h-full w-full object-cover"
      style={{ transform: `rotate(${photo.rotation}deg)` }}
    />
  );
}

interface FilmstripProps {
  sessionId: string;
  photos: PhotoItem[];
  clusters: PhotoCluster[];
  clusterStackMode: boolean;
  activePhotoId: string | null;
  comparePhotoIds: string[];
  onSelect: (photoId: string) => void;
  onToggleComparePhoto: (photoId: string) => void;
  onCompareCluster: (clusterId: string) => void;
}

interface FilmstripEntry {
  key: string;
  photo: PhotoItem;
  cluster?: PhotoCluster;
  stackCount: number;
  isActive: boolean;
  inCompare: boolean;
}

export function Filmstrip({
  sessionId,
  photos,
  clusters,
  clusterStackMode,
  activePhotoId,
  comparePhotoIds,
  onSelect,
  onToggleComparePhoto,
  onCompareCluster,
}: FilmstripProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const compareSet = useMemo(() => new Set(comparePhotoIds), [comparePhotoIds]);

  const photoToCluster = useMemo(() => {
    const map = new Map<string, PhotoCluster>();
    for (const cluster of clusters) {
      for (const id of cluster.photoIds) {
        map.set(id, cluster);
      }
    }
    return map;
  }, [clusters]);

  const entries: FilmstripEntry[] = useMemo(() => {
    if (!clusterStackMode || clusters.length === 0) {
      return photos.map((photo) => ({
        key: photo.id,
        photo,
        cluster: photoToCluster.get(photo.id),
        stackCount: 1,
        isActive: photo.id === activePhotoId,
        inCompare: compareSet.has(photo.id),
      }));
    }

    const visibleById = new Map(photos.map((p) => [p.id, p]));
    const clusterVisibleMembers = new Map<string, PhotoItem[]>();
    for (const p of photos) {
      const cluster = photoToCluster.get(p.id);
      if (!cluster) continue;
      const list = clusterVisibleMembers.get(cluster.id);
      if (list) list.push(p);
      else clusterVisibleMembers.set(cluster.id, [p]);
    }

    const emittedClusters = new Set<string>();
    const result: FilmstripEntry[] = [];

    for (const p of photos) {
      const cluster = photoToCluster.get(p.id);
      if (!cluster) {
        result.push({
          key: p.id,
          photo: p,
          stackCount: 1,
          isActive: p.id === activePhotoId,
          inCompare: compareSet.has(p.id),
        });
        continue;
      }

      const members = clusterVisibleMembers.get(cluster.id) ?? [p];
      if (members.length < 2) {
        result.push({
          key: p.id,
          photo: p,
          cluster,
          stackCount: 1,
          isActive: p.id === activePhotoId,
          inCompare: compareSet.has(p.id),
        });
        continue;
      }

      if (emittedClusters.has(cluster.id)) continue;
      emittedClusters.add(cluster.id);

      const cover = visibleById.get(cluster.representativePhotoId) ?? members[0];
      const memberIds = new Set(members.map((m) => m.id));
      result.push({
        key: `cluster-${cluster.id}`,
        photo: cover,
        cluster,
        stackCount: members.length,
        isActive: activePhotoId !== null && memberIds.has(activePhotoId),
        inCompare: members.some((m) => compareSet.has(m.id)),
      });
    }

    return result;
  }, [photos, clusters, clusterStackMode, photoToCluster, activePhotoId, compareSet]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [activePhotoId]);

  if (entries.length === 0) return null;

  return (
    <div
      className="quiet-scroll flex h-[92px] shrink-0 items-center gap-2 overflow-x-auto border-t px-4 py-2"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {entries.map((entry) => {
        const { photo, cluster, stackCount, isActive, inCompare } = entry;
        const isStacked = stackCount > 1 && cluster !== undefined;
        const statusColor =
          photo.status === 'keep'
            ? 'var(--keep)'
            : photo.status === 'maybe'
              ? 'var(--maybe)'
              : photo.status === 'reject'
                ? 'var(--reject)'
                : 'transparent';

        return (
          <div key={entry.key} className="relative h-[68px] w-[68px] shrink-0">
            <button
              ref={isActive ? activeRef : null}
              type="button"
              onClick={(e) => {
                if (e.shiftKey) {
                  onToggleComparePhoto(photo.id);
                } else {
                  onSelect(photo.id);
                }
              }}
              className="relative h-full w-full overflow-hidden rounded-lg border-2 transition-transform"
              style={{
                borderColor: isActive
                  ? 'var(--accent-warm)'
                  : inCompare
                    ? 'var(--ink-primary)'
                    : 'transparent',
                opacity: photo.status === 'reject' && !isActive && !isStacked ? 0.5 : 1,
                backgroundColor: 'var(--bg-canvas)',
              }}
              title={
                isStacked
                  ? `${photo.filename} — stack of ${stackCount} similar shots`
                  : `${photo.filename} (Shift-click to add/remove in compare)`
              }
            >
              <FilmstripThumb sessionId={sessionId} photo={photo} />
              {statusColor !== 'transparent' && (
                <span
                  className="absolute inset-x-0 bottom-0 h-1"
                  style={{ backgroundColor: statusColor }}
                />
              )}
              {!isStacked && (cluster || photo.burstGroupId) && (
                <span
                  className="absolute left-1 top-1 h-2 w-2 rounded-full"
                  style={{ backgroundColor: 'var(--accent-warm)' }}
                  title={cluster ? 'Part of a similar-shot group' : 'Part of a burst group'}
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

            {isStacked && cluster && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCompareCluster(cluster.id);
                }}
                className="tabular absolute left-1 top-1 rounded px-1.5 py-0.5 text-[10px] font-bold leading-none transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'rgba(22, 21, 19, 0.88)',
                  color: 'var(--accent-warm)',
                  border: '1px solid var(--accent-warm)',
                }}
                title={`Compare all ${stackCount} shots in this group`}
              >
                ×{stackCount}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
