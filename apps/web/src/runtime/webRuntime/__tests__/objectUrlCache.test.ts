import { describe, expect, it } from 'vitest';
import { ObjectUrlCache } from '../objectUrlCache';

describe('ObjectUrlCache', () => {
  it('evicts least-recently-used entries and revokes evicted URLs', () => {
    let seq = 0;
    const revoked: string[] = [];
    const cache = new ObjectUrlCache(8, {
      create: () => `blob:test-${++seq}`,
      revoke: (url) => revoked.push(url),
    });

    for (let i = 1; i <= 8; i++) {
      cache.set(`k${i}`, new Blob(['x']));
    }
    // Touch k1 so k2 becomes oldest
    expect(cache.get('k1')).toBe('blob:test-1');

    // Adding k9 evicts k2
    cache.set('k9', new Blob(['y']));
    expect(cache.get('k2')).toBeNull();
    expect(cache.get('k1')).toBe('blob:test-1');
    expect(revoked).toEqual(['blob:test-2']);

    cache.clearPrefix('k');
    expect(cache.size()).toBe(0);
    expect(revoked.length).toBe(9);
  });
});
