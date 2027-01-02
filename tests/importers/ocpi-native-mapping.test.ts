import { describe, expect, test } from 'vite-plus/test';
import type { ConversionResult } from '../../src/domain/conversion.ts';
import { planContentHash, versionContentHash } from '../../src/domain/identity.ts';
import type { TariffElement, TariffPlan } from '../../src/domain/tariff-plan.ts';
import {
  importNativeOcpiTariff221,
  nativeOcpiToTariffPlan,
} from '../../src/importers/ocpi/import-native.ts';
import { exportOcpiTariff221 } from '../../src/exporters/ocpi/export-tariff.ts';
import { resolvePlan } from '../../src/resolution/resolve-tariff.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';
import {
  dataOf,
  nativeFindingRows,
  nativeReport,
  syntheticMappingOptions as options,
} from '../support/ocpi-native.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

// Synthetic tariffs written for these tests (CC0-1.0, like fixtures/).

type Element = {
  price_components: { type: string; price: number; step_size: number }[];
  restrictions?: Record<string, unknown>;
};

const energy = (price: number, restrictions?: Record<string, unknown>): Element => ({
  price_components: [{ type: 'ENERGY', price, step_size: 1 }],
  ...(restrictions === undefined ? {} : { restrictions }),
});

/** An unrestricted ENERGY fallback at 0.30. */
const FALLBACK = energy(0.3);

/** Maps a tariff of `elements` that starts at a local midnight in Paris. */
function mapped(...elements: Element[]): ConversionResult<TariffPlan> {
  return mappedTariff({}, elements);
}

/**
 * Maps the tariff of `mapped` with its top-level fields replaced by
 * `overrides` (a field set to `undefined` is left out).
 */
function mappedTariff(
  overrides: Record<string, unknown>,
  elements: Element[] = [FALLBACK],
  mappingOptions: { timeZone: string; offer: string } = options,
): ConversionResult<TariffPlan> {
  const tariff = Object.fromEntries(
    Object.entries({
      country_code: 'FR',
      party_id: 'OVA',
      id: 'MAP',
      currency: 'EUR',
      start_date_time: '2026-03-28T23:00:00Z',
      elements,
      last_updated: '2026-11-30T00:00:00Z',
      ...overrides,
    }).filter(([, value]) => value !== undefined),
  );
  return nativeOcpiToTariffPlan(dataOf(importNativeOcpiTariff221(tariff)), mappingOptions);
}

/** The plan of `result`, checked against the schema and the semantic rules. */
function validPlan(result: ConversionResult<TariffPlan>): TariffPlan {
  const plan = dataOf(result);
  expect(validatePivotSemantics({ plan: schemaValid('tariff-plan', plan) }, consumer)).toEqual([]);
  return plan;
}

const candidates = (plan: TariffPlan): readonly TariffElement[] =>
  plan.versions[0]!.componentGroups[0]!.elements;

const LAST_UPDATED_ASSUMPTION = ['LAST_UPDATED_AS_PUBLISHED_AT', 'ASSUMPTION', '/last_updated'];

/**
 * The finding rows of `result`, without the `last_updated` assumption that
 * every plan carries (checked here to be present exactly once when there is
 * a plan, and absent otherwise) and without the RFC §9.1 assumption that
 * every object input with a known price carries, at most once.
 */
function findings(result: ConversionResult<TariffPlan>) {
  const rows = nativeFindingRows(result, 'FR-OVA-MAP');
  const isAssumption = (row: unknown[]) =>
    JSON.stringify(row) === JSON.stringify(LAST_UPDATED_ASSUMPTION);
  const isJsonNumber = (row: unknown[]) => row[0] === 'DECIMAL_FROM_JSON_NUMBER';
  expect(rows.filter(isAssumption)).toHaveLength(result.data === undefined ? 0 : 1);
  expect(rows.filter(isJsonNumber).length).toBeLessThanOrEqual(1);
  return rows.filter((row) => !isAssumption(row) && !isJsonNumber(row));
}

/**
 * The resolved local day(s) from `from` (2026-08-07 is a Friday), one row
 * per interval (`date start-end price element`) or gap (`date start-end
 * reason`).
 */
function resolved(plan: TariffPlan, from = '2026-08-07', to = '2026-08-08'): string[] {
  const result = resolvePlan({
    plan,
    observations: [],
    period: { fromTariffDay: from, toTariffDay: to },
  });
  const { intervals, gaps } = dataOf(result);
  // A gap that ends at the next midnight ends at 24:00 of its own date.
  const gapEnd = (start: string, end: string) =>
    end.slice(0, 10) > start.slice(0, 10) && end.slice(11, 16) === '00:00'
      ? '24:00'
      : end.slice(11, 16);
  return [
    ...intervals.map(
      (i) =>
        `${i.date} ${i.startTime}-${i.endTime} ${i.pricePerKwh} ` +
        i.contributions.map((c) => c.elementId).join('+'),
    ),
    ...gaps.map(
      (g) =>
        `${g.start.slice(0, 10)} ${g.start.slice(11, 16)}-${gapEnd(g.start, g.end)} ${g.reason}`,
    ),
  ].sort();
}

describe('OCPI elements map to one FIRST_MATCH group in document order', () => {
  test('keeps every ENERGY element as a candidate, in OCPI order, without ELEMENT_ORDER', () => {
    const result = mapped(energy(0.2, { start_time: '22:00', end_time: '06:00' }), FALLBACK);
    const plan = validPlan(result);

    expect(plan.versions[0]!.componentGroups).toEqual([
      {
        id: 'energy-group',
        composition: 'FIRST_MATCH',
        elements: [
          {
            id: 'elements[0].price_components[0]',
            conditions: {
              timeWindows: [
                { start: '22:00', end: '24:00' },
                { start: '00:00', end: '06:00' },
              ],
            },
            priceComponents: [{ dimension: 'ENERGY', price: '0.2000' }],
          },
          {
            id: 'elements[1].price_components[0]',
            priceComponents: [{ dimension: 'ENERGY', price: '0.3000' }],
          },
        ],
      },
    ]);
    expect(plan.provenance.notes).toBeUndefined();
    expect(findings(result)).toEqual([]);
    expect(result.status).toBe('LOSSLESS');
  });

  test('the first matching element wins when several match', () => {
    const plan = validPlan(
      mapped(
        energy(0.2, { start_time: '22:00', end_time: '06:00' }),
        FALLBACK,
        energy(0.1, { start_time: '00:00', end_time: '00:00' }),
      ),
    );

    expect(resolved(plan)).toEqual([
      '2026-08-07 00:00-06:00 0.2000 elements[0].price_components[0]',
      '2026-08-07 06:00-22:00 0.3000 elements[1].price_components[0]',
      '2026-08-07 22:00-24:00 0.2000 elements[0].price_components[0]',
    ]);
  });

  test('swapping two elements changes the price', () => {
    const plan = validPlan(
      mapped(FALLBACK, energy(0.2, { start_time: '22:00', end_time: '06:00' })),
    );

    expect(resolved(plan)).toEqual([
      '2026-08-07 00:00-24:00 0.3000 elements[0].price_components[0]',
    ]);
  });

  test('a restricted FLAT-only element is no candidate and blocks no fallback', () => {
    const result = mapped(
      {
        price_components: [{ type: 'FLAT', price: 1, step_size: 1 }],
        restrictions: { min_kwh: 5, start_time: '08:00', end_time: '12:00' },
      },
      FALLBACK,
    );
    const plan = validPlan(result);

    expect(candidates(plan).map((c) => c.id)).toEqual(['elements[1].price_components[0]']);
    expect(resolved(plan)).toEqual([
      '2026-08-07 00:00-24:00 0.3000 elements[1].price_components[0]',
    ]);
    expect(findings(result)).toEqual([
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/0/restrictions/min_kwh'],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/0/price_components/0'],
    ]);
  });

  test('an element with two ENERGY components is one candidate with an unknown price', () => {
    const result = mapped(
      {
        price_components: [
          { type: 'FLAT', price: 1, step_size: 1 },
          { type: 'ENERGY', price: 0.2, step_size: 1 },
          { type: 'ENERGY', price: 0.25, step_size: 100 },
        ],
        restrictions: { start_time: '08:00', end_time: '12:00' },
      },
      FALLBACK,
    );
    const plan = validPlan(result);

    expect(candidates(plan)[0]).toEqual({
      id: 'elements[0].price_components[1]',
      conditions: { timeWindows: [{ start: '08:00', end: '12:00' }] },
      priceComponents: [{ dimension: 'ENERGY', price: null }],
    });
    expect(candidates(plan)).toHaveLength(2);
    expect(findings(result)).toEqual([
      ['MULTIPLE_ENERGY_COMPONENTS', 'UNSUPPORTED_FEATURE', '/elements/0'],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/0/price_components/0'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/0/price_components/2/step_size'],
    ]);
    expect(resolved(plan)).toEqual([
      '2026-08-07 00:00-08:00 0.3000 elements[1].price_components[0]',
      '2026-08-07 08:00-12:00 UNKNOWN_PRICE',
      '2026-08-07 12:00-24:00 0.3000 elements[1].price_components[0]',
    ]);
  });
});

describe('OCPI restrictions map to conditions', () => {
  test.each([
    [{ start_time: '08:00' }, [{ start: '08:00', end: '24:00' }]],
    [{ end_time: '08:00' }, [{ start: '00:00', end: '08:00' }]],
    [{ start_time: '08:00', end_time: '00:00' }, [{ start: '08:00', end: '24:00' }]],
    [{ start_time: '00:00', end_time: '00:00' }, [{ start: '00:00', end: '24:00' }]],
    [
      { start_time: '22:00', end_time: '06:00' },
      [
        { start: '22:00', end: '24:00' },
        { start: '00:00', end: '06:00' },
      ],
    ],
  ])('%j maps to the windows %j, without finding', (restrictions, timeWindows) => {
    const result = mapped(energy(0.2, restrictions), FALLBACK);

    expect(candidates(validPlan(result))[0]?.conditions).toEqual({ timeWindows });
    expect(findings(result)).toEqual([]);
  });

  test('start_time equal to end_time gives an unknown price on the other conditions', () => {
    const result = mapped(
      energy(0.2, { start_time: '08:00', end_time: '08:00', day_of_week: ['MONDAY'] }),
      FALLBACK,
    );
    const plan = validPlan(result);

    expect(candidates(plan)[0]).toEqual({
      id: 'elements[0].price_components[0]',
      conditions: { daysOfWeek: ['MONDAY'] },
      priceComponents: [{ dimension: 'ENERGY', price: null }],
    });
    expect(findings(result)).toEqual([
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/0/restrictions/start_time'],
    ]);
    // 2026-08-10 is a Monday: unknown all day; the Sunday before falls back.
    expect(resolved(plan, '2026-08-09', '2026-08-11')).toEqual([
      '2026-08-09 00:00-24:00 0.3000 elements[1].price_components[0]',
      '2026-08-10 00:00-24:00 UNKNOWN_PRICE',
    ]);
  });

  test('day_of_week maps to daysOfWeek in RFC order, without duplicate or finding', () => {
    const result = mapped(energy(0.2, { day_of_week: ['SUNDAY', 'SATURDAY', 'SUNDAY'] }), FALLBACK);
    const plan = validPlan(result);

    expect(candidates(plan)[0]?.conditions).toEqual({ daysOfWeek: ['SATURDAY', 'SUNDAY'] });
    expect(findings(result)).toEqual([]);
    expect(resolved(plan, '2026-08-07', '2026-08-09')).toEqual([
      '2026-08-07 00:00-24:00 0.3000 elements[1].price_components[0]',
      '2026-08-08 00:00-24:00 0.2000 elements[0].price_components[0]',
    ]);
  });

  test('an empty day_of_week has no defined meaning: unknown price and a finding', () => {
    const result = mapped(energy(0.2, { day_of_week: [] }), FALLBACK);
    const plan = validPlan(result);

    expect(candidates(plan)[0]).toEqual({
      id: 'elements[0].price_components[0]',
      priceComponents: [{ dimension: 'ENERGY', price: null }],
    });
    expect(findings(result)).toEqual([
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/0/restrictions/day_of_week'],
    ]);
  });

  test.each([
    ['min_kwh', 5, 'PRICING_RESTRICTION'],
    ['max_kwh', 50, 'PRICING_RESTRICTION'],
    ['min_current', 6, 'PRICING_RESTRICTION'],
    ['max_current', 32, 'PRICING_RESTRICTION'],
    ['min_power', 7.4, 'PRICING_RESTRICTION'],
    ['max_power', 22, 'PRICING_RESTRICTION'],
    ['min_duration', 600, 'PRICING_RESTRICTION'],
    ['max_duration', 3600, 'PRICING_RESTRICTION'],
    ['reservation', 'RESERVATION', 'PRICING_RESTRICTION'],
    ['start_date', '2026-06-01', 'EFFECTIVE_DATES'],
    ['end_date', '2026-12-01', 'EFFECTIVE_DATES'],
  ])(
    '%s keeps an ENERGY candidate with an unknown price, never a later price',
    (key, value, code) => {
      const result = mapped(
        energy(0.2, { [key]: value, start_time: '08:00', end_time: '12:00' }),
        FALLBACK,
      );
      const plan = validPlan(result);

      expect(candidates(plan)[0]).toEqual({
        id: 'elements[0].price_components[0]',
        conditions: { timeWindows: [{ start: '08:00', end: '12:00' }] },
        priceComponents: [{ dimension: 'ENERGY', price: null }],
      });
      expect(findings(result)).toEqual([
        [code, 'UNSUPPORTED_FEATURE', `/elements/0/restrictions/${key}`],
      ]);
      expect(resolved(plan)).toEqual([
        '2026-08-07 00:00-08:00 0.3000 elements[1].price_components[0]',
        '2026-08-07 08:00-12:00 UNKNOWN_PRICE',
        '2026-08-07 12:00-24:00 0.3000 elements[1].price_components[0]',
      ]);
    },
  );
});

describe('a window past midnight combined with day_of_week', () => {
  const AMBIGUOUS = [
    'WEEKDAY_AFTER_MIDNIGHT_AMBIGUOUS',
    'UNSUPPORTED_FEATURE',
    '/elements/0/restrictions/day_of_week',
  ];

  test('FRIDAY 22:00-06:00 prices Friday evening and leaves both early mornings unknown', () => {
    const result = mapped(
      energy(0.2, { start_time: '22:00', end_time: '06:00', day_of_week: ['FRIDAY'] }),
      FALLBACK,
    );
    const plan = validPlan(result);

    expect(candidates(plan)).toEqual([
      {
        id: 'elements[0].price_components[0]',
        conditions: { daysOfWeek: ['FRIDAY'], timeWindows: [{ start: '22:00', end: '24:00' }] },
        priceComponents: [{ dimension: 'ENERGY', price: '0.2000' }],
      },
      {
        id: 'elements[0].price_components[0]#after-midnight-ambiguous',
        conditions: {
          daysOfWeek: ['FRIDAY', 'SATURDAY'],
          timeWindows: [{ start: '00:00', end: '06:00' }],
        },
        priceComponents: [{ dimension: 'ENERGY', price: null }],
      },
      { id: 'elements[1].price_components[0]', priceComponents: expect.any(Array) },
    ]);
    expect(findings(result)).toEqual([AMBIGUOUS]);
    expect(resolved(plan, '2026-08-07', '2026-08-09')).toEqual([
      '2026-08-07 00:00-06:00 UNKNOWN_PRICE',
      '2026-08-07 06:00-22:00 0.3000 elements[1].price_components[0]',
      '2026-08-07 22:00-24:00 0.2000 elements[0].price_components[0]',
      '2026-08-08 00:00-06:00 UNKNOWN_PRICE',
      '2026-08-08 06:00-24:00 0.3000 elements[1].price_components[0]',
    ]);
  });

  test('MONDAY..FRIDAY keeps the mornings both readings agree on', () => {
    const weekdays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
    const result = mapped(
      energy(0.2, { start_time: '22:00', end_time: '06:00', day_of_week: weekdays }),
      FALLBACK,
    );
    const plan = validPlan(result);

    expect(candidates(plan).slice(0, 3)).toEqual([
      {
        id: 'elements[0].price_components[0]',
        conditions: { daysOfWeek: weekdays, timeWindows: [{ start: '22:00', end: '24:00' }] },
        priceComponents: [{ dimension: 'ENERGY', price: '0.2000' }],
      },
      {
        id: 'elements[0].price_components[0]#after-midnight',
        conditions: {
          daysOfWeek: ['TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
          timeWindows: [{ start: '00:00', end: '06:00' }],
        },
        priceComponents: [{ dimension: 'ENERGY', price: '0.2000' }],
      },
      {
        id: 'elements[0].price_components[0]#after-midnight-ambiguous',
        conditions: {
          daysOfWeek: ['MONDAY', 'SATURDAY'],
          timeWindows: [{ start: '00:00', end: '06:00' }],
        },
        priceComponents: [{ dimension: 'ENERGY', price: null }],
      },
    ]);
    expect(findings(result)).toEqual([AMBIGUOUS]);
    // Friday morning is known, Saturday morning is not, Sunday falls back.
    expect(resolved(plan, '2026-08-07', '2026-08-10')).toEqual([
      '2026-08-07 00:00-06:00 0.2000 elements[0].price_components[0]#after-midnight',
      '2026-08-07 06:00-22:00 0.3000 elements[1].price_components[0]',
      '2026-08-07 22:00-24:00 0.2000 elements[0].price_components[0]',
      '2026-08-08 00:00-06:00 UNKNOWN_PRICE',
      '2026-08-08 06:00-24:00 0.3000 elements[1].price_components[0]',
      '2026-08-09 00:00-24:00 0.3000 elements[1].price_components[0]',
    ]);
  });

  test('every day of the week leaves no ambiguity', () => {
    const everyDay = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
    const result = mapped(
      energy(0.2, { start_time: '22:00', end_time: '06:00', day_of_week: everyDay }),
      FALLBACK,
    );
    const plan = validPlan(result);

    expect(candidates(plan).map((c) => c.id)).toEqual([
      'elements[0].price_components[0]',
      'elements[0].price_components[0]#after-midnight',
      'elements[1].price_components[0]',
    ]);
    expect(findings(result)).toEqual([]);
    expect(resolved(plan)).toEqual([
      '2026-08-07 00:00-06:00 0.2000 elements[0].price_components[0]#after-midnight',
      '2026-08-07 06:00-22:00 0.3000 elements[1].price_components[0]',
      '2026-08-07 22:00-24:00 0.2000 elements[0].price_components[0]',
    ]);
  });
});

describe('no applicable element (minimal NO_MATCH_IS_FREE)', () => {
  test('reports that OCPI prices an unmatched instant as free when the last ENERGY element is restricted', () => {
    const result = mapped(energy(0.2, { start_time: '22:00', end_time: '06:00' }));

    validPlan(result);
    expect(result.status).toBe('PARTIAL');
    expect(findings(result)).toEqual([['NO_MATCH_IS_FREE', 'UNSUPPORTED_FEATURE', '/elements']]);
  });
});

describe('ENERGY coverage', () => {
  const NIGHT = energy(0.2, { start_time: '22:00', end_time: '06:00' });
  const DAY = energy(0.3, { start_time: '06:00', end_time: '22:00' });

  test('an unrestricted ENERGY element anywhere in the list covers every instant', () => {
    const result = mapped(FALLBACK, NIGHT);

    expect(findings(result)).toEqual([]);
    expect(result.status).toBe('LOSSLESS');
    expect(resolved(validPlan(result))).toEqual([
      '2026-08-07 00:00-24:00 0.3000 elements[0].price_components[0]',
    ]);
  });

  test('present but empty restrictions count as no restriction', () => {
    const result = mapped({ ...FALLBACK, restrictions: {} }, NIGHT);

    validPlan(result);
    expect(findings(result)).toEqual([]);
    expect(result.status).toBe('LOSSLESS');
  });

  test('windows that tile the day without an unrestricted element still report NO_MATCH_IS_FREE', () => {
    const result = mapped(NIGHT, DAY);

    // Tiling is not detected (docs/sources/ocpi-2.2.1.md, No applicable element).
    expect(resolved(validPlan(result))).toEqual([
      '2026-08-07 00:00-06:00 0.2000 elements[0].price_components[0]',
      '2026-08-07 06:00-22:00 0.3000 elements[1].price_components[0]',
      '2026-08-07 22:00-24:00 0.2000 elements[0].price_components[0]',
    ]);
    expect(findings(result)).toEqual([['NO_MATCH_IS_FREE', 'UNSUPPORTED_FEATURE', '/elements']]);
    expect(result.status).toBe('PARTIAL');
  });

  test('an unrestricted element with an unknown price still covers: no free hole', () => {
    const twoEnergy: Element = {
      price_components: [
        { type: 'ENERGY', price: 0.3, step_size: 1 },
        { type: 'ENERGY', price: 0.4, step_size: 1 },
      ],
    };
    const result = mapped(twoEnergy, NIGHT);

    validPlan(result);
    expect(findings(result)).toEqual([
      ['MULTIPLE_ENERGY_COMPONENTS', 'UNSUPPORTED_FEATURE', '/elements/0'],
    ]);
  });

  test('an unrestricted element without ENERGY does not cover the ENERGY dimension', () => {
    const flat: Element = { price_components: [{ type: 'FLAT', price: 1, step_size: 1 }] };
    const result = mapped(NIGHT, flat);

    expect(findings(result)).toEqual([
      ['NO_MATCH_IS_FREE', 'UNSUPPORTED_FEATURE', '/elements'],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/1/price_components/0'],
    ]);
  });
});

describe('report status (RFC §12.3)', () => {
  test('is LOSSLESS when start_date_time is absent: the version has no start', () => {
    const result = mappedTariff({ start_date_time: undefined });

    const [version] = validPlan(result).versions;
    expect(version).toMatchObject({ id: 'FR-OVA-MAP@open' });
    expect(version!.effective).not.toHaveProperty('from');
    expect(findings(result)).toEqual([]);
    expect(result.status).toBe('LOSSLESS');
    expect(resolved(validPlan(result), '1969-07-20', '1969-07-21')).toHaveLength(1);
  });

  test('a tariff without start_date_time prices a date before 1970, back in OCPI too', () => {
    const { data } = resolvePlan({
      plan: validPlan(mappedTariff({ start_date_time: undefined })),
      observations: [],
      period: { fromTariffDay: '1969-07-20', toTariffDay: '1969-07-21' },
    });
    const exported = exportOcpiTariff221(data!, {
      countryCode: 'FR',
      partyId: 'OVA',
      tariffId: 'BACK',
      lastUpdated: '2026-01-01T00:00:00Z',
      vatRatePercent: '20',
    });
    expect(exported.data?.start_date_time).toBe('1969-07-19T23:00:00Z');
    expect(exported.data?.elements.map((e) => e.price_components[0]!.price)).toEqual([0.3]);
  });

  test('is LOSSLESS for time of day and day of week with an unrestricted fallback inside whole days', () => {
    const result = mappedTariff({ end_date_time: '2026-10-24T22:00:00Z' }, [
      energy(0.2, { start_time: '22:00', end_time: '06:00' }),
      energy(0.25, { day_of_week: ['SATURDAY', 'SUNDAY'] }),
      FALLBACK,
    ]);

    expect(validPlan(result).versions[0]!.effective).toEqual({
      from: '2026-03-29',
      to: '2026-10-25',
    });
    expect(findings(result)).toEqual([]);
    expect(result.status).toBe('LOSSLESS');
  });

  test('a free-of-charge tariff (one unrestricted FLAT at 0) is UNSUPPORTED', () => {
    const result = mapped({ price_components: [{ type: 'FLAT', price: 0, step_size: 1 }] });

    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(findings(result)).toEqual([
      ['NO_ENERGY_COMPONENT', 'UNSUPPORTED_FEATURE', undefined],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/0/price_components/0'],
    ]);
  });
});

describe('validity', () => {
  test('boundaries at a local midnight map exactly, without finding', () => {
    const result = mappedTariff({ end_date_time: '2026-04-30T22:00:00Z' });

    expect(validPlan(result).versions[0]!.effective).toEqual({
      from: '2026-03-29',
      to: '2026-05-01',
    });
    expect(findings(result)).toEqual([]);
  });

  test('boundaries inside a local day are instants: nothing is priced outside them', () => {
    const result = mappedTariff({
      start_date_time: '2026-08-07T10:00:00Z',
      end_date_time: '2026-08-08T10:00:00Z',
    });
    const plan = validPlan(result);

    expect(plan.versions[0]!.effective).toEqual({
      from: '2026-08-07T12:00:00+02:00',
      to: '2026-08-08T12:00:00+02:00',
    });
    expect(plan.versions[0]!.id).toBe('FR-OVA-MAP@2026-08-07T12:00:00+02:00');
    expect(findings(result)).toEqual([]);
    expect(result.status).toBe('LOSSLESS');
    expect(resolved(plan, '2026-08-07', '2026-08-09')).toEqual([
      '2026-08-07 00:00-12:00 NO_EFFECTIVE_VERSION',
      '2026-08-07 12:00-24:00 0.3000 elements[0].price_components[0]',
      '2026-08-08 00:00-12:00 0.3000 elements[0].price_components[0]',
      '2026-08-08 12:00-24:00 NO_EFFECTIVE_VERSION',
    ]);
  });

  test('a bound with seconds moves to the next minute inside the validity', () => {
    const result = mappedTariff({
      start_date_time: '2026-08-07T10:00:01Z',
      end_date_time: '2026-08-08T21:59:59Z',
    });

    expect(validPlan(result).versions[0]!.effective).toEqual({
      from: '2026-08-07T12:01:00+02:00',
      to: '2026-08-08T23:59:00+02:00',
    });
    expect(findings(result)).toEqual([
      ['EFFECTIVE_DATES', 'PRECISION_LOSS', '/start_date_time'],
      ['EFFECTIVE_DATES', 'PRECISION_LOSS', '/end_date_time'],
    ]);
    expect(result.status).toBe('PARTIAL');
  });

  test('a 23-hour day at the DST change is a whole day from midnight to midnight', () => {
    // Europe/Paris moves to summer time on 2026-03-29.
    const result = mappedTariff({
      start_date_time: '2026-03-28T23:00:00Z',
      end_date_time: '2026-03-29T22:00:00Z',
    });

    expect(validPlan(result).versions[0]!.effective).toEqual({
      from: '2026-03-29',
      to: '2026-03-30',
    });
    expect(findings(result)).toEqual([]);
  });

  test('a start one UTC midnight into the DST change day is 01:00 on the local clock', () => {
    const result = mappedTariff({
      start_date_time: '2026-03-29T00:00:00Z',
      end_date_time: undefined,
    });

    expect(validPlan(result).versions[0]!.effective).toEqual({ from: '2026-03-29T01:00:00+01:00' });
    expect(findings(result)).toEqual([]);
  });

  test.each([
    ['within one minute', '2026-08-07T08:00:10Z', '2026-08-07T08:00:50Z'],
    ['ending before it starts', '2026-08-09T22:00:00Z', '2026-08-07T22:00:00Z'],
  ])('a validity %s gives no plan', (_label, start, end) => {
    const result = mappedTariff({ start_date_time: start, end_date_time: end });

    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(findings(result)).toContainEqual([
      'NEVER_EFFECTIVE',
      'UNSUPPORTED_FEATURE',
      '/end_date_time',
    ]);
  });
});

describe('time zone', () => {
  test.each([
    ['missing', undefined],
    ['empty', ''],
    ['unknown', 'Europe/Atlantis'],
    ['an offset', '+01:00'],
  ])('refuses a time zone that is %s', (_label, timeZone) => {
    const result = mappedTariff({}, [FALLBACK], {
      offer: 'Synthetic offer',
      timeZone: timeZone as string,
    });

    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(findings(result)).toEqual([['TIME_ZONE_INVALID', 'MISSING_DATA', undefined]]);
  });

  test('is never taken from country_code', () => {
    const result = mappedTariff({}, [FALLBACK], {
      offer: 'Synthetic offer',
      timeZone: 'America/Cayenne',
    });

    expect(validPlan(result).timeZone).toBe('America/Cayenne');
  });
});

describe('provenance and identity', () => {
  test('records the source format, identity and last_updated, without notes', () => {
    expect(validPlan(mapped(FALLBACK)).provenance).toEqual({
      format: 'ocpi/2.2.1/tariff',
      sourceId: 'FR-OVA-MAP',
      publishedAt: '2026-11-30T00:00:00Z',
      licence: 'No licence stated by the source; no reuse right is implied',
    });
  });

  test('reports last_updated as publishedAt as an assumption, which keeps LOSSLESS', () => {
    const result = mapped(FALLBACK);

    expect(nativeReport(result, 'FR-OVA-MAP').findings).toContainEqual({
      code: 'LAST_UPDATED_AS_PUBLISHED_AT',
      category: 'ASSUMPTION',
      path: '/last_updated',
      detail: expect.stringMatching(/last modification.*not necessarily.*first publication.*#95/),
    });
    expect(result.status).toBe('LOSSLESS');
  });

  test('identical content gives identical plans and hashes', () => {
    const first = validPlan(mapped(FALLBACK));
    const second = validPlan(mapped(FALLBACK));

    expect(second).toEqual(first);
    expect(planContentHash(second)).toBe(planContentHash(first));
    expect(versionContentHash(second.versions[0]!)).toBe(versionContentHash(first.versions[0]!));
  });

  test('a changed price under the same OCPI id keeps the plan id and changes the version hash', () => {
    const before = validPlan(mapped(FALLBACK));
    const after = validPlan(mapped(energy(0.31)));

    expect(after.id).toBe(before.id);
    expect(after.versions[0]!.id).toBe(before.versions[0]!.id);
    expect(versionContentHash(after.versions[0]!)).not.toBe(
      versionContentHash(before.versions[0]!),
    );
  });
});
