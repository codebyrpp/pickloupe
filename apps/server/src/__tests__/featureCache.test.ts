import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PhotoItem } from '@pickloupe/shared';
import { FeatureCache } from '../services/clustering/featureCache.js';
import { ImagePipeline } from '../services/imagePipeline.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pickloupe-feat-'));
  tempDirs.push(dir);
  return dir;
}

function makePhoto(id: string, mtimeMs = 1000, sizeBytes = 500): PhotoItem {
  return {
    id,
    filename: `${id}.jpg`,
    relativePath: `${id}.jpg`,
    subfolder: '',
    extension: '.jpg',
    sizeBytes,
    mtimeMs,
    exif: {},
    status: 'unreviewed',
    rotation: 0,
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

describe('FeatureCache', () => {
  it('round-trips float32 embeddings and detects deltas by mtime/size/modelId', async () => {
    const cacheDir = await makeTempDir();
    const cache = new FeatureCache(cacheDir);

    const p1 = makePhoto('p1', 1000, 500);
    const p2 = makePhoto('p2', 2000, 600);
    const vec1 = Float32Array.from([0.1, 0.2, 0.3, 0.4]);
    const vec2 = Float32Array.from([0.5, 0.6, 0.7, 0.8]);

    await cache.saveEmbeddings(
      'sess1',
      'model-a',
      4,
      [p1, p2],
      new Map([
        ['p1', vec1],
        ['p2', vec2],
      ])
    );

    const hit = await cache.loadEmbeddings('sess1', 'model-a', [p1, p2]);
    expect(hit.missing).toHaveLength(0);
    expect(hit.dim).toBe(4);
    expect(hit.cached.get('p1')?.[2]).toBeCloseTo(0.3, 5);
    expect(hit.cached.get('p2')?.[3]).toBeCloseTo(0.8, 5);

    // Mutate p2 mtimeMs and add p3 -> only p2 and p3 are missing
    const p2Modified = makePhoto('p2', 2001, 600);
    const p3 = makePhoto('p3', 3000, 700);
    const delta = await cache.loadEmbeddings('sess1', 'model-a', [p1, p2Modified, p3]);
    expect(delta.cached.has('p1')).toBe(true);
    expect(delta.missing.map((p) => p.id)).toEqual(['p2', 'p3']);

    // Switching model invalidates everything
    const wrongModel = await cache.loadEmbeddings('sess1', 'model-b', [p1, p2]);
    expect(wrongModel.cached.size).toBe(0);
    expect(wrongModel.missing).toHaveLength(2);
  });

  it('recovers gracefully from truncated/corrupt embeddings.f32', async () => {
    const cacheDir = await makeTempDir();
    const cache = new FeatureCache(cacheDir);
    const p1 = makePhoto('p1');

    await cache.saveEmbeddings('sess2', 'model-a', 4, [p1], new Map([['p1', new Float32Array([1, 0, 0, 0])]]));
    await fs.writeFile(path.join(cache.getFeaturesDir('sess2'), 'embeddings.f32'), Buffer.from([1, 2, 3]));

    const loaded = await cache.loadEmbeddings('sess2', 'model-a', [p1]);
    expect(loaded.cached.size).toBe(0);
    expect(loaded.missing).toHaveLength(1);
  });

  it('saves clusters.json and is removed by ImagePipeline.clearSessionCache', async () => {
    const cacheDir = await makeTempDir();
    const cache = new FeatureCache(cacheDir);
    const pipeline = new ImagePipeline(cacheDir);

    await cache.saveClusters('sess3', 'model-a', 'balanced', [
      {
        id: 'c1',
        source: 'dinov2',
        subfolder: '',
        photoIds: ['p1', 'p2'],
        representativePhotoId: 'p1',
      },
    ]);

    const loaded = await cache.loadClusters('sess3', 'model-a');
    expect(loaded?.sensitivity).toBe('balanced');
    expect(loaded?.clusters).toHaveLength(1);

    await pipeline.clearSessionCache('sess3');
    expect(await cache.loadClusters('sess3', 'model-a')).toBeNull();
  });
});
