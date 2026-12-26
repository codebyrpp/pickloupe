import fs from 'node:fs/promises';
import path from 'node:path';
import type { ClusterSensitivity, PhotoCluster, PhotoItem } from '@pickloupe/shared';

const CACHE_VERSION = 1;

interface FeatureManifestEntry {
  mtimeMs: number;
  sizeBytes: number;
  offset: number;
}

interface FeatureManifest {
  version: number;
  modelId: string;
  dim: number;
  entries: Record<string, FeatureManifestEntry>;
}

interface CachedClustersFile {
  version: number;
  modelId: string;
  sensitivity: ClusterSensitivity;
  clusters: PhotoCluster[];
}

export interface LoadedFeatures {
  cached: Map<string, Float32Array>;
  missing: PhotoItem[];
  dim: number | null;
}

async function atomicWriteFile(filePath: string, data: Buffer | Uint8Array | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, filePath);
}

function isValidSensitivity(value: unknown): value is ClusterSensitivity {
  return value === 'strict' || value === 'balanced' || value === 'loose';
}

export class FeatureCache {
  private readonly cacheDir: string;

  constructor(cacheDir: string) {
    this.cacheDir = cacheDir;
  }

  getFeaturesDir(sessionId: string): string {
    return path.join(this.cacheDir, sessionId, 'features');
  }

  private manifestPath(sessionId: string): string {
    return path.join(this.getFeaturesDir(sessionId), 'manifest.json');
  }

  private embeddingsPath(sessionId: string): string {
    return path.join(this.getFeaturesDir(sessionId), 'embeddings.f32');
  }

  private clustersPath(sessionId: string): string {
    return path.join(this.getFeaturesDir(sessionId), 'clusters.json');
  }

  async loadEmbeddings(
    sessionId: string,
    modelId: string,
    photos: PhotoItem[]
  ): Promise<LoadedFeatures> {
    const cached = new Map<string, Float32Array>();

    let manifest: FeatureManifest | null = null;
    try {
      const raw = await fs.readFile(this.manifestPath(sessionId), 'utf8');
      const parsed = JSON.parse(raw) as Partial<FeatureManifest>;
      if (
        parsed &&
        parsed.version === CACHE_VERSION &&
        parsed.modelId === modelId &&
        typeof parsed.dim === 'number' &&
        Number.isInteger(parsed.dim) &&
        parsed.dim > 0 &&
        parsed.entries &&
        typeof parsed.entries === 'object'
      ) {
        manifest = parsed as FeatureManifest;
      }
    } catch {
      manifest = null;
    }

    if (!manifest) {
      return { cached, missing: [...photos], dim: null };
    }

    let rawBytes: Buffer;
    try {
      rawBytes = await fs.readFile(this.embeddingsPath(sessionId));
    } catch {
      return { cached, missing: [...photos], dim: null };
    }

    if (rawBytes.byteLength % 4 !== 0) {
      return { cached, missing: [...photos], dim: null };
    }

    // Copy into an aligned ArrayBuffer view before wrapping as Float32Array
    const totalFloats = rawBytes.byteLength / 4;
    const alignedCopy = new ArrayBuffer(rawBytes.byteLength);
    new Uint8Array(alignedCopy).set(rawBytes);
    const floats = new Float32Array(alignedCopy);

    const dim = manifest.dim;
    const missing: PhotoItem[] = [];

    for (const photo of photos) {
      const entry = manifest.entries[photo.id];
      if (
        !entry ||
        entry.mtimeMs !== photo.mtimeMs ||
        entry.sizeBytes !== photo.sizeBytes ||
        typeof entry.offset !== 'number' ||
        !Number.isInteger(entry.offset) ||
        entry.offset < 0 ||
        (entry.offset + 1) * dim > totalFloats
      ) {
        missing.push(photo);
        continue;
      }
      const start = entry.offset * dim;
      cached.set(photo.id, floats.slice(start, start + dim));
    }

    return {
      cached,
      missing,
      dim: cached.size > 0 ? dim : null,
    };
  }

  async saveEmbeddings(
    sessionId: string,
    modelId: string,
    dim: number,
    photos: PhotoItem[],
    embeddingMap: Map<string, Float32Array>
  ): Promise<void> {
    const validPhotos = photos.filter((p) => {
      const vec = embeddingMap.get(p.id);
      return vec !== undefined && vec.length === dim;
    });

    const packed = new Float32Array(validPhotos.length * dim);
    const entries: Record<string, FeatureManifestEntry> = {};

    for (let i = 0; i < validPhotos.length; i++) {
      const photo = validPhotos[i];
      const vec = embeddingMap.get(photo.id)!;
      packed.set(vec, i * dim);
      entries[photo.id] = {
        mtimeMs: photo.mtimeMs,
        sizeBytes: photo.sizeBytes,
        offset: i,
      };
    }

    const manifest: FeatureManifest = {
      version: CACHE_VERSION,
      modelId,
      dim,
      entries,
    };

    const rawBytes = Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength);
    await atomicWriteFile(this.embeddingsPath(sessionId), rawBytes);
    await atomicWriteFile(this.manifestPath(sessionId), JSON.stringify(manifest, null, 2));
  }

  async loadClusters(
    sessionId: string,
    modelId: string
  ): Promise<{ sensitivity: ClusterSensitivity; clusters: PhotoCluster[] } | null> {
    try {
      const raw = await fs.readFile(this.clustersPath(sessionId), 'utf8');
      const parsed = JSON.parse(raw) as Partial<CachedClustersFile>;
      if (
        parsed &&
        parsed.version === CACHE_VERSION &&
        parsed.modelId === modelId &&
        isValidSensitivity(parsed.sensitivity) &&
        Array.isArray(parsed.clusters)
      ) {
        return {
          sensitivity: parsed.sensitivity,
          clusters: parsed.clusters,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  async saveClusters(
    sessionId: string,
    modelId: string,
    sensitivity: ClusterSensitivity,
    clusters: PhotoCluster[]
  ): Promise<void> {
    const payload: CachedClustersFile = {
      version: CACHE_VERSION,
      modelId,
      sensitivity,
      clusters,
    };
    await atomicWriteFile(this.clustersPath(sessionId), JSON.stringify(payload, null, 2));
  }

  async clear(sessionId: string): Promise<void> {
    await fs.rm(this.getFeaturesDir(sessionId), { recursive: true, force: true });
  }
}
