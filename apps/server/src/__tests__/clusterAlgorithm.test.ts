import { describe, expect, it } from 'vitest';
import { CLUSTER_SENSITIVITY_THRESHOLDS } from '@pickloupe/shared';
import {
  computeCompleteLinkageClusters,
  type ClusterInputItem,
} from '../services/clustering/clusterAlgorithm.js';

function packVectors(vecs: number[][]): Float32Array {
  const dim = vecs[0]?.length ?? 0;
  const out = new Float32Array(vecs.length * dim);
  for (let i = 0; i < vecs.length; i++) {
    out.set(vecs[i], i * dim);
  }
  return out;
}

function unitVec2D(angleRad: number): number[] {
  return [Math.cos(angleRad), Math.sin(angleRad)];
}

describe('computeCompleteLinkageClusters', () => {
  it('returns empty for fewer than 2 items or zero vectors', () => {
    expect(computeCompleteLinkageClusters([], new Float32Array(0), 4, 0.9)).toEqual([]);
    expect(
      computeCompleteLinkageClusters(
        [{ id: 'a', subfolder: '', sortIndex: 0 }],
        new Float32Array([1, 0, 0, 0]),
        4,
        0.9
      )
    ).toEqual([]);
    expect(
      computeCompleteLinkageClusters(
        [
          { id: 'a', subfolder: '', sortIndex: 0 },
          { id: 'b', subfolder: '', sortIndex: 1 },
        ],
        new Float32Array([0, 0, 0, 0]),
        2,
        0.9
      )
    ).toEqual([]);
  });

  it('prevents chaining and guarantees every intra-cluster pair meets threshold', () => {
    // Three vectors along an arc: cos(A, B) = cos(0.35) ≈ 0.939, cos(B, C) ≈ 0.939, cos(A, C) = cos(0.7) ≈ 0.765
    const items: ClusterInputItem[] = [
      { id: 'a', subfolder: 'S1', sortIndex: 0 },
      { id: 'b', subfolder: 'S1', sortIndex: 1 },
      { id: 'c', subfolder: 'S1', sortIndex: 2 },
    ];
    const vecs = [unitVec2D(0), unitVec2D(0.35), unitVec2D(0.7)];
    const threshold = 0.93;

    const clusters = computeCompleteLinkageClusters(items, packVectors(vecs), 2, threshold);
    // Single-linkage would put all 3 together; complete-linkage must NOT include A and C in the same cluster
    expect(clusters).toHaveLength(1);
    expect(clusters[0].photoIds).toHaveLength(2);
    expect(clusters[0].minSimilarity).toBeGreaterThanOrEqual(threshold);
    expect(clusters[0].source).toBe('dinov2');
  });

  it('selects medoid as representative, orders chronologically, and produces deterministic IDs', () => {
    const items: ClusterInputItem[] = [
      { id: 'p2', subfolder: 'Day1', sortIndex: 2 },
      { id: 'p0', subfolder: 'Day1', sortIndex: 0 },
      { id: 'p1', subfolder: 'Day1', sortIndex: 1 },
      { id: 'outlier', subfolder: 'Day1', sortIndex: 3 },
    ];
    // p1 sits strictly in the middle of p0 and p2 -> highest average similarity to peers -> medoid
    const vecs = [
      unitVec2D(0.1),  // p2
      unitVec2D(-0.1), // p0
      unitVec2D(0.0),  // p1 (medoid)
      [0, 1],          // outlier
    ];

    const c1 = computeCompleteLinkageClusters(items, packVectors(vecs), 2, 0.95);
    const c2 = computeCompleteLinkageClusters(items, packVectors(vecs), 2, 0.95);

    expect(c1).toHaveLength(1);
    expect(c1[0].photoIds).toEqual(['p0', 'p1', 'p2']);
    expect(c1[0].representativePhotoId).toBe('p1');
    expect(c1[0].subfolder).toBe('Day1');
    expect(c1[0].id).toBe(c2[0].id);
    expect(c1[0].avgSimilarity).toBeGreaterThan(c1[0].minSimilarity!);
  });

  it('respects strict/balanced/loose preset ordering', () => {
    const items: ClusterInputItem[] = [
      { id: 'a', subfolder: '', sortIndex: 0 },
      { id: 'b', subfolder: '', sortIndex: 1 },
    ];
    // cos(0.42) ≈ 0.913 -> grouped under loose (0.885), NOT under balanced (0.915) or strict (0.935)
    const vecs = [unitVec2D(0), unitVec2D(0.42)];

    const strictClusters = computeCompleteLinkageClusters(
      items,
      packVectors(vecs),
      2,
      CLUSTER_SENSITIVITY_THRESHOLDS.strict
    );
    const balancedClusters = computeCompleteLinkageClusters(
      items,
      packVectors(vecs),
      2,
      CLUSTER_SENSITIVITY_THRESHOLDS.balanced
    );
    const looseClusters = computeCompleteLinkageClusters(
      items,
      packVectors(vecs),
      2,
      CLUSTER_SENSITIVITY_THRESHOLDS.loose
    );

    expect(strictClusters).toHaveLength(0);
    expect(balancedClusters).toHaveLength(0);
    expect(looseClusters).toHaveLength(1);
  });
});
