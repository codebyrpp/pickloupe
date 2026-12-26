import { describe, expect, it } from 'vitest';
import { sha1Hex } from '../sha1.js';

describe('sha1Hex', () => {
  it('matches standard FIPS 180-4 / Node crypto SHA-1 test vectors', () => {
    expect(sha1Hex('')).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
    expect(sha1Hex('abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(
      sha1Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')
    ).toBe('84983e441c3bd26ebaae4aa1f95129e5e54670f1');
    expect(sha1Hex('Day1/shot_001.jpg')).toBe('df65d67bd32a5ec8b2dd7b85582d6ffa42d13a78');
    // UTF-8 multi-byte characters (including emoji surrogate pair)
    expect(sha1Hex('café/📸.jpg')).toBe('819b31a38866e93a8c05c21602a40a9e7ff5a5e3');
  });
});
