export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };

/** Test/e2e clock that can be set and advanced. */
export class FakeClock implements Clock {
  private t: number;
  constructor(start: Date | string = '2027-01-15T08:00:00.000Z') {
    this.t = new Date(start).getTime();
  }
  now(): Date {
    return new Date(this.t);
  }
  set(d: Date | string): void {
    this.t = new Date(d).getTime();
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

/** Real time plus a settable offset (used by the e2e-only clock endpoint). */
export class OffsetClock implements Clock {
  offsetMs = 0;
  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }
}
