import { describe, expect, test } from 'vite-plus/test';
import {
  confirmedCalendarObservations,
  createRteTempoProvider,
  readRteTempoCalendars,
  type RteTempoCalendarsOptions,
} from '../../../src/index.ts';
import { calendar, type RteDay, rteFake, tokenResponse } from './fake-rte.ts';

// Synthetic CC0 bodies, as in tempo-provider.test.ts: no real RTE response.

const RETRIEVED_AT = '2027-01-14T10:00:00Z';
const OPTIONS: RteTempoCalendarsOptions = {
  range: { fromTariffDay: '2027-01-13', toTariffDay: '2027-01-16' },
  retrievedAt: RETRIEVED_AT,
  fallbackStatusRequested: true,
};
const DAYS: readonly RteDay[] = [
  { day: '2027-01-13', value: 'BLUE' },
  { day: '2027-01-14', value: 'RED', fallback: 'true' },
];

const body = (days: readonly RteDay[]): Promise<unknown> => calendar(days).json();

function snapshotOf(input: unknown, options: RteTempoCalendarsOptions = OPTIONS) {
  const result = readRteTempoCalendars(input, options);
  if (!result.ok) throw new Error(result.message);
  return result.snapshot;
}

describe('readRteTempoCalendars', () => {
  test('reads a downloaded body exactly as the live provider does', async () => {
    const { fetch } = rteFake([tokenResponse('tok-1')], [calendar(DAYS)]);
    const provider = createRteTempoProvider({
      clientId: 'id',
      clientSecret: 'secret',
      fetch,
      now: () => RETRIEVED_AT,
    });
    const live = await provider.fetchObservations(OPTIONS.range);
    if (!live.ok) throw new Error(live.failure.message);

    const snapshot = snapshotOf(await body(DAYS));
    expect(snapshot).toEqual(live.snapshot);
    expect(snapshot.days.map((d) => [d.tariffDay, d.status, d.value])).toEqual([
      ['2027-01-13', 'CONFIRMED', 'BLUE'],
      ['2027-01-14', 'PROVISIONAL', 'RED'],
      ['2027-01-15', 'UNKNOWN', undefined],
    ]);
  });

  test.each([false, undefined])(
    'confirms no day when fallback_status was not requested (%s)',
    async (fallbackStatusRequested) => {
      const options = { ...OPTIONS, fallbackStatusRequested } as RteTempoCalendarsOptions;
      const snapshot = snapshotOf(await body([DAYS[0]!]), options);
      expect(snapshot.days[0]).toMatchObject({ status: 'PROVISIONAL', value: 'BLUE' });
      const { snapshot: confirmed, excluded } = confirmedCalendarObservations(snapshot, {
        acceptMirror: false,
        freshness: { mode: 'historical-replay' },
      });
      expect(confirmed.days).toEqual([]);
      expect(excluded[0]).toMatchObject({ tariffDay: '2027-01-13', reason: 'PROVISIONAL' });
    },
  );

  test('keeps the finding of a contradictory duplicate', async () => {
    const snapshot = snapshotOf(await body([DAYS[0]!, { day: '2027-01-13', value: 'WHITE' }]));
    expect(snapshot.days[0]).toMatchObject({ status: 'UNKNOWN' });
    expect(snapshot.findings).toMatchObject([{ code: 'DUPLICATE_OBSERVATION' }]);
  });

  test.each<[string, readonly RteDay[], Partial<RteTempoCalendarsOptions>]>([
    ['a day outside the range', [{ day: '2027-01-20', value: 'BLUE' }], {}],
    ['an unknown colour', [{ day: '2027-01-13', value: 'GREEN' }], {}],
    ['a retrievedAt without an offset', DAYS, { retrievedAt: '2027-01-14T10:00:00' }],
    [
      'a reversed range',
      DAYS,
      { range: { fromTariffDay: '2027-01-16', toTariffDay: '2027-01-13' } },
    ],
  ])('refuses %s', async (_, days, override) => {
    expect(readRteTempoCalendars(await body(days), { ...OPTIONS, ...override }).ok).toBe(false);
  });

  test.each([undefined, null, 'text', [], { error: 'x' }])('refuses the body %j', (input) => {
    expect(readRteTempoCalendars(input, OPTIONS).ok).toBe(false);
  });
});
