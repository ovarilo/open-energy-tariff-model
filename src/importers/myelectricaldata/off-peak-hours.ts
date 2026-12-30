import type { TimeWindow } from '../../domain/pivot-common.ts';

/** Off-peak hours the supplier sets for an offer, and the peak hours left, as windows of one day. */
export interface OfferHours {
  readonly offPeak: readonly TimeWindow[];
  readonly peak: readonly TimeWindow[];
}

const TIME = /^(?:([01]\d|2[0-3]):([0-5]\d)|24:00)$/;
const DAY = 24 * 60;

/**
 * Reads off-peak windows such as `[{ start: '23:00', end: '06:00' }]`, where
 * one may run over midnight. `undefined` when they are malformed, overlap, or
 * leave no peak hour.
 */
export function offerHours(windows: unknown): OfferHours | undefined {
  if (!Array.isArray(windows) || windows.length === 0) return undefined;
  const isOffPeak = Array.from({ length: DAY }, () => false);
  for (const window of windows as readonly unknown[]) {
    const { start, end } = (window ?? {}) as Record<string, unknown>;
    const [from, to] = [minutes(start), minutes(end)];
    if (from === undefined || to === undefined || from === DAY || from === to) return undefined;
    const length = to > from ? to - from : to + DAY - from;
    for (let offset = 0; offset < length; offset++) {
      const minute = (from + offset) % DAY;
      if (isOffPeak[minute]) return undefined;
      isOffPeak[minute] = true;
    }
  }
  const peak = windowsWhere(isOffPeak, false);
  return peak.length === 0 ? undefined : { offPeak: windowsWhere(isOffPeak, true), peak };
}

function windowsWhere(isOffPeak: readonly boolean[], band: boolean): TimeWindow[] {
  const windows: TimeWindow[] = [];
  let start: number | undefined;
  for (let minute = 0; minute <= DAY; minute++) {
    const isIn = minute < DAY && isOffPeak[minute] === band;
    if (isIn) start ??= minute;
    else if (start !== undefined) {
      windows.push({ start: clock(start), end: clock(minute) });
      start = undefined;
    }
  }
  return windows;
}

function minutes(time: unknown): number | undefined {
  if (typeof time !== 'string' || !TIME.test(time)) return undefined;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function clock(minute: number): string {
  return [Math.floor(minute / 60), minute % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}
