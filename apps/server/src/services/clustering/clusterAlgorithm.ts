import crypto from 'node:crypto';
import type { PhotoCluster } from '@pickloupe/shared';

export interface ClusterInputItem {
  id: string;
  subfolder: string;
  sortIndex: number;
}

function isValidVector(embeddings: Float32Array, offset: number, dim: number): boolean {
  let normSq = 0;
  for (let d = 0; d < dim; d++) {
    const v = embeddings[offset + d];
    if (!Number.isFinite(v)) return false;
    normSq += v * v;
  }
  return normSq > 1e-12;
}

function normalizeInto(src: Float32Array, srcOffset: number, dst: Float32Array, dstOffset: number, dim: number): void {
  let normSq = 0;
  for (let d = 0; d < dim; d++) {
    const v = src[srcOffset + d];
    normSq += v * v;
  }
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 0;
  for (let d = 0; d < dim; d++) {
    dst[dstOffset + d] = src[srcOffset + d] * invNorm;
  }
}

function dot(vecs: Float32Array, a: number, b: number, dim: number): number {
  const oa = a * dim;
  const ob = b * dim;
  let sum = 0;
  for (let d = 0; d < dim; d++) {
    sum += vecs[oa + d] * vecs[ob + d];
  }
  return sum;
}

function compareNumberArrays(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/**
 * Deterministic Complete-Linkage clustering over a thresholded cosine graph.
 * Every pair of photos inside an emitted cluster is guaranteed to have cosine >= threshold.
 */
export function computeCompleteLinkageClusters(
  items: ClusterInputItem[],
  embeddings: Float32Array,
  dim: number,
  threshold: number
): PhotoCluster[] {
  const n = items.length;
  if (n < 2 || dim <= 0 || embeddings.length < n * dim) {
    return [];
  }

  // Filter out invalid/zero vectors while preserving original item references
  const validIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (isValidVector(embeddings, i * dim, dim)) {
      validIndices.push(i);
    }
  }
  const m = validIndices.length;
  if (m < 2) return [];

  // Copy into a L2-normalized contiguous buffer for accurate dot products
  const normVecs = new Float32Array(m * dim);
  for (let i = 0; i < m; i++) {
    normalizeInto(embeddings, validIndices[i] * dim, normVecs, i * dim, dim);
  }

  // Build thresholded adjacency graph & connected components via union-find
  const parent = new Int32Array(m);
  const rank = new Int32Array(m);
  for (let i = 0; i < m; i++) parent[i] = i;

  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const next = parent[x];
      parent[x] = r;
      x = next;
    }
    return r;
  };

  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) {
      parent[ra] = rb;
    } else if (rank[ra] > rank[rb]) {
      parent[rb] = ra;
    } else {
      parent[rb] = ra;
      rank[ra] += 1;
    }
  };

  const degree = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      if (dot(normVecs, i, j, dim) >= threshold) {
        union(i, j);
        degree[i] += 1;
        degree[j] += 1;
      }
    }
  }

  // Collect connected components of size >= 2
  const compMap = new Map<number, number[]>();
  for (let i = 0; i < m; i++) {
    if (degree[i] === 0) continue;
    const root = find(i);
    const list = compMap.get(root);
    if (list) list.push(i);
    else compMap.set(root, [i]);
  }

  const emitted: Array<{ earliestSort: number; cluster: PhotoCluster }> = [];

  for (const comp of compMap.values()) {
    const k = comp.length;
    if (k < 2) continue;

    // Sort component deterministically by item sortIndex then id
    comp.sort((a, b) => {
      const ia = items[validIndices[a]];
      const ib = items[validIndices[b]];
      if (ia.sortIndex !== ib.sortIndex) return ia.sortIndex - ib.sortIndex;
      return ia.id.localeCompare(ib.id);
    });

    // Precompute full pairwise similarity matrix for this component
    const sim = new Float32Array(k * k);
    for (let i = 0; i < k; i++) {
      sim[i * k + i] = 1;
      for (let j = i + 1; j < k; j++) {
        const s = dot(normVecs, comp[i], comp[j], dim);
        sim[i * k + j] = s;
        sim[j * k + i] = s;
      }
    }

    // Complete-linkage agglomerative clustering
    const active = new Array<boolean>(k).fill(true);
    const members: number[][] = Array.from({ length: k }, (_, i) => [i]);
    // Current min pairwise similarity between cluster i and cluster j
    const linkSim = new Float32Array(sim);

    while (true) {
      let bestI = -1;
      let bestJ = -1;
      let bestSim = -Infinity;

      for (let i = 0; i < k; i++) {
        if (!active[i]) continue;
        for (let j = i + 1; j < k; j++) {
          if (!active[j]) continue;
          const s = linkSim[i * k + j];
          if (s < threshold) continue;
          if (
            s > bestSim + 1e-12 ||
            (Math.abs(s - bestSim) <= 1e-12 &&
              bestI !== -1 &&
              (compareNumberArrays(members[i], members[bestI]) < 0 ||
                (compareNumberArrays(members[i], members[bestI]) === 0 &&
                  compareNumberArrays(members[j], members[bestJ]) < 0)))
          ) {
            bestSim = s;
            bestI = i;
            bestJ = j;
          }
        }
      }

      if (bestI === -1 || bestJ === -1) break;

      // Merge bestJ into bestI; complete-linkage updates min similarity across all other clusters
      members[bestI] = members[bestI].concat(members[bestJ]).sort((a, b) => a - b);
      members[bestJ] = [];
      active[bestJ] = false;

      for (let u = 0; u < k; u++) {
        if (!active[u] || u === bestI) continue;
        const minS = Math.min(linkSim[bestI * k + u], linkSim[bestJ * k + u]);
        linkSim[bestI * k + u] = minS;
        linkSim[u * k + bestI] = minS;
      }
    }

    for (let i = 0; i < k; i++) {
      if (!active[i] || members[i].length < 2) continue;

      const localIdxs = members[i];
      // Chronological order by sortIndex (then id)
      const clusterItems = localIdxs
        .map((li) => ({ li, item: items[validIndices[comp[li]]] }))
        .sort((a, b) => {
          if (a.item.sortIndex !== b.item.sortIndex) return a.item.sortIndex - b.item.sortIndex;
          return a.item.id.localeCompare(b.item.id);
        });

      // Compute pairwise stats & medoid (highest mean similarity to peers)
      let bestMedoidItem = clusterItems[0].item;
      let bestMedoidMean = -Infinity;
      let pairCount = 0;
      let pairSum = 0;
      let pairMin = Infinity;

      for (let a = 0; a < clusterItems.length; a++) {
        const liA = clusterItems[a].li;
        let peerSum = 0;
        for (let b = 0; b < clusterItems.length; b++) {
          if (a === b) continue;
          const s = sim[liA * k + clusterItems[b].li];
          peerSum += s;
          if (b > a) {
            pairSum += s;
            pairCount += 1;
            if (s < pairMin) pairMin = s;
          }
        }
        const mean = peerSum / (clusterItems.length - 1);
        if (mean > bestMedoidMean + 1e-12) {
          bestMedoidMean = mean;
          bestMedoidItem = clusterItems[a].item;
        }
      }

      const photoIds = clusterItems.map((ci) => ci.item.id);
      const sortedIds = [...photoIds].sort();
      const id = crypto
        .createHash('sha1')
        .update(`dinov2:${sortedIds.join(',')}`)
        .digest('hex')
        .slice(0, 12);

      const firstSubfolder = clusterItems[0].item.subfolder;
      const allSameSubfolder = clusterItems.every((ci) => ci.item.subfolder === firstSubfolder);

      emitted.push({
        earliestSort: clusterItems[0].item.sortIndex,
        cluster: {
          id,
          source: 'dinov2',
          subfolder: allSameSubfolder ? firstSubfolder : bestMedoidItem.subfolder,
          photoIds,
          representativePhotoId: bestMedoidItem.id,
          avgSimilarity: pairCount > 0 ? Number((pairSum / pairCount).toFixed(4)) : 1,
          minSimilarity: pairCount > 0 ? Number(pairMin.toFixed(4)) : 1,
        },
      });
    }
  }

  emitted.sort((a, b) => {
    if (a.earliestSort !== b.earliestSort) return a.earliestSort - b.earliestSort;
    return a.cluster.id.localeCompare(b.cluster.id);
  });

  return emitted.map((e) => e.cluster);
}
