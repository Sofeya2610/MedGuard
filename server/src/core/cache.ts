import { systemClock, type Clock } from './clock.js';

export class TtlCache<V = unknown> {
  private readonly m = new Map<string, { v: V; exp: number }>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly clock: Clock;
  constructor(o: { ttlMs: number; maxEntries: number; clock?: Clock }) {
    this.ttlMs = o.ttlMs;
    this.maxEntries = o.maxEntries;
    this.clock = o.clock ?? systemClock;
  }
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (e.exp <= this.clock.now().getTime()) {
      this.m.delete(k);
      return undefined;
    }
    return e.v;
  }
  set(k: string, v: V, ttlMs?: number): void {
    this.m.delete(k);
    this.m.set(k, { v, exp: this.clock.now().getTime() + (ttlMs ?? this.ttlMs) });
    while (this.m.size > this.maxEntries) {
      const oldest = this.m.keys().next().value as string;
      this.m.delete(oldest);
    }
  }
  clear(): void {
    this.m.clear();
  }
  size(): number {
    return this.m.size;
  }
}
