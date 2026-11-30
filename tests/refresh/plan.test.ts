import { describe, expect, test } from 'vite-plus/test';
import {
  affectedProjections,
  calendarUpdatedEvent,
  projectionUpdatedEvent,
} from '../../src/index.ts';
import type {
  CalendarDayObservation,
  ObservationSource,
  ProjectionSubscription,
  RefreshEvent,
} from '../../src/index.ts';

const mirror: ObservationSource = {
  id: 'mirror-test',
  authority: 'MIRROR',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

function subscription(
  projectionId: string,
  fromTariffDay: string,
  toTariffDay: string,
): ProjectionSubscription {
  return {
    projectionId,
    tariffIdBase: `tempo-${projectionId}`,
    definitionVersion: '2026-08',
    period: { fromTariffDay, toTariffDay },
    input: { gladysFile: {}, key: 'tempo', kva: '6' },
    ocpi: { countryCode: 'FR', partyId: 'EXA', vatRatePercent: '20' },
  };
}

/** A `calendar.updated` event publishing `tariffDay`. */
function changed(tariffDay: string): RefreshEvent {
  const current: CalendarDayObservation = {
    calendar: 'FR_TEMPO',
    tariffDay,
    status: 'CONFIRMED',
    value: 'RED',
    source: mirror,
    retrievedAt: '2026-11-30T11:00:00+01:00',
  };
  return calendarUpdatedEvent({ change: 'PUBLISHED', current });
}

const december = subscription('december', '2026-12-01', '2027-01-01');
const november = subscription('november', '2026-11-01', '2026-12-01');

describe('affectedProjections', () => {
  test('no event affects no projection', () => {
    expect(affectedProjections([december, november], [])).toEqual([]);
  });

  test('publication of tomorrow affects only the projection whose period holds it', () => {
    expect(affectedProjections([december, november], [changed('2026-12-01')])).toEqual([december]);
  });

  test('the period is half-open: its end day does not affect it', () => {
    expect(affectedProjections([november], [changed('2026-12-01')])).toEqual([]);
    expect(affectedProjections([november], [changed('2026-11-30')])).toEqual([november]);
  });

  test('a day outside every period leaves every projection untouched', () => {
    expect(affectedProjections([december, november], [changed('2027-02-01')])).toEqual([]);
  });

  test('keeps subscription order and lists each projection once', () => {
    expect(
      affectedProjections(
        [december, november],
        [changed('2026-11-30'), changed('2026-12-02'), changed('2026-12-03')],
      ),
    ).toEqual([december, november]);
  });

  test('DST days fall in the period that holds their local date', () => {
    const march = subscription('march', '2026-03-29', '2026-03-30');
    const october = subscription('october', '2026-10-25', '2026-10-26');
    expect(affectedProjections([march, october], [changed('2026-03-29')])).toEqual([march]);
    expect(affectedProjections([march, october], [changed('2026-10-25')])).toEqual([october]);
  });

  test('ignores projection events', () => {
    const event = projectionUpdatedEvent({
      projectionId: 'december',
      current: { tariffId: 'tempo-december-abc', contentHash: 'abc' },
      source: { id: 'test' },
      occurredAt: '2026-12-01T10:40:00+01:00',
    });
    expect(affectedProjections([december], [event])).toEqual([]);
  });

  test('rejects a subscription with an invalid or reversed period', () => {
    expect(() =>
      affectedProjections([subscription('bad', '2026-12-31', '2026-12-01')], []),
    ).toThrow(RangeError);
    expect(() =>
      affectedProjections([subscription('bad', '2026-02-30', '2026-03-01')], []),
    ).toThrow(RangeError);
  });
});
