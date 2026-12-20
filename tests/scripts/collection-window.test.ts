import { describe, expect, test } from 'vite-plus/test';
import {
  nextRefreshDelayMs,
  parseCollectionWindow,
  RTE_PUBLICATION_WINDOW,
} from '../../scripts/tempo-cli-common.ts';

const at = (zoned: string) => Temporal.ZonedDateTime.from(zoned).toInstant().toString();
const seconds = (ms: number) => ms / 1000;

describe('parseCollectionWindow', () => {
  test('reads HH:MM-HH:MM with the start first', () => {
    expect(parseCollectionWindow('10:40-12:00')).toEqual({ start: '10:40', end: '12:00' });
  });

  test.each(['10:40', '12:00-10:40', '10:40-10:40', '24:00-25:00', '9:40-12:00', 'a-b'])(
    'refuses %j',
    (value) => {
      expect(parseCollectionWindow(value)).toBeUndefined();
    },
  );

  test("RTE's recommendation is the default window", () => {
    expect(RTE_PUBLICATION_WINDOW).toEqual({ start: '10:40', end: '12:00' });
  });
});

describe('nextRefreshDelayMs', () => {
  const window = { start: '10:40', end: '12:00' };

  test('without a window, waits the fixed interval', () => {
    expect(nextRefreshDelayMs(at('2026-04-01T03:00:00+02:00[Europe/Paris]'), 900)).toBe(900_000);
  });

  test('before the window, waits until it opens', () => {
    const now = at('2026-04-01T09:40:00+02:00[Europe/Paris]');
    expect(seconds(nextRefreshDelayMs(now, 600, window))).toBe(3600);
  });

  test('inside the window, waits the interval', () => {
    const now = at('2026-04-01T10:40:00+02:00[Europe/Paris]');
    expect(seconds(nextRefreshDelayMs(now, 600, window))).toBe(600);
  });

  test('when the next call would fall after the window, waits for tomorrow', () => {
    const now = at('2026-04-01T11:55:00+02:00[Europe/Paris]');
    expect(nextRefreshDelayMs(now, 600, window)).toBe(
      Temporal.Instant.from(at('2026-04-02T10:40:00+02:00[Europe/Paris]')).epochMilliseconds -
        Temporal.Instant.from(now).epochMilliseconds,
    );
  });

  test('after the window, an outside interval is used when it comes sooner', () => {
    const now = at('2026-04-01T13:00:00+02:00[Europe/Paris]');
    expect(seconds(nextRefreshDelayMs(now, 600, { ...window, outsideIntervalSeconds: 3600 }))).toBe(
      3600,
    );
  });

  test('an outside interval shorter than the interval does not apply inside the window', () => {
    const now = at('2026-04-01T11:00:00+02:00[Europe/Paris]');
    expect(seconds(nextRefreshDelayMs(now, 600, { ...window, outsideIntervalSeconds: 300 }))).toBe(
      600,
    );
  });

  test('an outside interval never skips the window opening', () => {
    const now = at('2026-04-01T10:00:00+02:00[Europe/Paris]');
    expect(seconds(nextRefreshDelayMs(now, 600, { ...window, outsideIntervalSeconds: 3600 }))).toBe(
      2400,
    );
  });

  test('a night across the spring DST change is one hour shorter', () => {
    // 2026-03-29: 02:00 -> 03:00 in Europe/Paris.
    const now = at('2026-03-28T12:00:00+01:00[Europe/Paris]');
    expect(seconds(nextRefreshDelayMs(now, 600, window))).toBe(21 * 3600 + 40 * 60);
  });

  test('a night across the autumn DST change lasts one hour longer', () => {
    // 2026-10-25: 03:00 -> 02:00 in Europe/Paris.
    const now = at('2026-10-24T12:00:00+02:00[Europe/Paris]');
    expect(seconds(nextRefreshDelayMs(now, 600, window))).toBe(23 * 3600 + 40 * 60);
  });
});
