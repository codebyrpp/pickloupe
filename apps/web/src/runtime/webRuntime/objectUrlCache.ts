export class ObjectUrlCache {
  private readonly maxEntries: number;
  private readonly map = new Map<string, string>();
  private readonly revoke: (url: string) => void;
  private readonly create: (blob: Blob) => string;

  constructor(
    maxEntries = 240,
    options?: {
      create?: (blob: Blob) => string;
      revoke?: (url: string) => void;
    }
  ) {
    this.maxEntries = Math.max(8, maxEntries);
    this.create = options?.create ?? ((blob) => URL.createObjectURL(blob));
    this.revoke = options?.revoke ?? ((url) => URL.revokeObjectURL(url));
  }

  get(key: string): string | null {
    const existing = this.map.get(key);
    if (!existing) return null;
    // Move to most-recently-used position
    this.map.delete(key);
    this.map.set(key, existing);
    return existing;
  }

  set(key: string, blob: Blob): string {
    const existing = this.map.get(key);
    if (existing) {
      this.map.delete(key);
      this.map.set(key, existing);
      return existing;
    }
    const url = this.create(blob);
    this.map.set(key, url);
    this.evictIfNeeded();
    return url;
  }

  clearPrefix(prefix: string): void {
    for (const [key, url] of Array.from(this.map.entries())) {
      if (key.startsWith(prefix)) {
        this.map.delete(key);
        this.revoke(url);
      }
    }
  }

  clear(): void {
    for (const url of this.map.values()) {
      this.revoke(url);
    }
    this.map.clear();
  }

  size(): number {
    return this.map.size;
  }

  private evictIfNeeded(): void {
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const url = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (url) this.revoke(url);
    }
  }
}
