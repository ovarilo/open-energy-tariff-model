import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import { resolvePlan, SPEC_VERSION, toConversionReport } from '../../src/index.ts';
import type {
  CalendarObservationSnapshot,
  ComponentGroup,
  Composition,
  Contract,
  ObservationStatus,
  PlanResolutionRequest,
  PriceValue,
  ProrationPolicy,
  ResolvedScheduleDocument,
  SubscriptionPeriod,
  TariffConditions,
  TariffElement,
  TariffPlan,
} from '../../src/index.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';
import { validatePivotDocument } from '../../src/validation/pivot/validate-document.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

const DAY = { fromTariffDay: '2026-08-01', toTariffDay: '2026-08-02' };
const MORNING = { timeWindows: [{ start: '00:00', end: '12:00' }] };
const AFTERNOON = { timeWindows: [{ start: '12:00', end: '24:00' }] };

const element = (id: string, price: PriceValue, conditions?: TariffConditions): TariffElement => ({
  id,
  ...(conditions === undefined ? {} : { conditions }),
  priceComponents: [{ dimension: 'ENERGY', price }],
});
const group = (
  id: string,
  composition: Composition,
  ...elements: TariffElement[]
): ComponentGroup => ({ id, composition, elements });

function plan(...componentGroups: ComponentGroup[]): TariffPlan {
  return {
    specVersion: SPEC_VERSION,
    id: 'synthetic-plan',
    name: 'synthetic',
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: [{ calendarId: 'FR_TEMPO', dayStartsAt: '06:00', values: ['BLUE', 'RED'] }],
    versions: [{ id: 'v1', effective: { from: '2026-01-01' }, componentGroups }],
    provenance: { format: 'synthetic', sourceId: 'synthetic-plan', licence: 'CC0-1.0' },
  };
}

/** A plan without calendar reference: tariff days are local dates. */
const local = (...groups: ComponentGroup[]): TariffPlan => ({
  ...plan(...groups),
  calendarReferences: [],
});

function snapshot(
  ...days: [tariffDay: string, status: ObservationStatus, value?: string | undefined][]
): CalendarObservationSnapshot {
  const source = {
    id: 'synthetic-source',
    authority: 'AUTHORITATIVE' as const,
    licence: 'CC0-1.0',
    attribution: 'synthetic',
  };
  const retrievedAt = '2026-07-31T12:00:00+02:00';
  return {
    calendar: 'FR_TEMPO',
    timeZone: 'Europe/Paris',
    source,
    retrievedAt,
    days: days.map(([tariffDay, status, value]) => ({
      calendar: 'FR_TEMPO',
      tariffDay,
      status,
      ...(value === undefined ? {} : { value }),
      source,
      retrievedAt,
    })),
    findings: [],
  };
}

function resolve(
  p: TariffPlan,
  extra: Partial<PlanResolutionRequest> = {},
): ResolvedScheduleDocument {
  const result = resolvePlan({ plan: p, observations: [], period: DAY, ...extra });
  if (result.data === undefined) throw new Error(`no schedule: ${result.warnings.join('; ')}`);
  return result.data;
}

/** Compact view: `startTime-endTime price group/element=price+...`. */
const rows = (s: ResolvedScheduleDocument) =>
  s.intervals.map(
    (i) =>
      `${i.startTime}-${i.endTime} ${i.pricePerKwh} ` +
      i.contributions.map((c) => `${c.groupId}/${c.elementId}=${c.price}`).join('+'),
  );
const gaps = (s: ResolvedScheduleDocument) =>
  s.gaps.map((g) => `${g.reason} ${g.start.slice(11, 16)}-${g.end.slice(11, 16)}`);

describe('EXCLUSIVE', () => {
  test('the single matching element prices the span', () => {
    const s = resolve(
      local(
        group(
          'g',
          'EXCLUSIVE',
          element('am', '0.1000', MORNING),
          element('pm', '0.2000', AFTERNOON),
        ),
      ),
    );
    expect(rows(s)).toEqual(['00:00-12:00 0.1000 g/am=0.1000', '12:00-24:00 0.2000 g/pm=0.2000']);
    expect(s.gaps).toEqual([]);
  });

  test('no matching element is a NO_APPLICABLE_COMPONENT gap, several an AMBIGUOUS_COMPONENTS gap', () => {
    const s = resolve(
      local(group('g', 'EXCLUSIVE', element('am', '0.1000', MORNING), element('all', '0.3000'))),
    );
    expect(rows(s)).toEqual(['12:00-24:00 0.3000 g/all=0.3000']);
    expect(gaps(s)).toEqual(['AMBIGUOUS_COMPONENTS 00:00-12:00']);

    const none = resolve(local(group('g', 'EXCLUSIVE', element('am', '0.1000', MORNING))));
    expect(gaps(none)).toEqual(['NO_APPLICABLE_COMPONENT 12:00-00:00']);
    expect(none.gaps[0]!.end).toBe('2026-08-02T00:00:00+02:00[Europe/Paris]');
  });

  test('a missing input after a match is a gap: every candidate is evaluated (§7.2)', () => {
    const s = resolve(
      local(
        group(
          'g',
          'EXCLUSIVE',
          element('all', '0.3000'),
          element('hc', '0.1000', { contractTimeBand: 'OFF_PEAK' }),
        ),
      ),
    );
    expect(s.intervals).toEqual([]);
    expect(gaps(s)).toEqual(['MISSING_CONTRACT_PARAMETER 00:00-00:00']);
  });
});

describe('FIRST_MATCH', () => {
  test('the first matching element in document order wins', () => {
    const s = resolve(
      local(group('g', 'FIRST_MATCH', element('am', '0.1000', MORNING), element('all', '0.3000'))),
    );
    expect(rows(s)).toEqual(['00:00-12:00 0.1000 g/am=0.1000', '12:00-24:00 0.3000 g/all=0.3000']);
  });

  test('no matching element is a NO_APPLICABLE_COMPONENT gap', () => {
    const s = resolve(local(group('g', 'FIRST_MATCH', element('am', '0.1000', MORNING))));
    expect(rows(s)).toEqual(['00:00-12:00 0.1000 g/am=0.1000']);
    expect(gaps(s)).toEqual(['NO_APPLICABLE_COMPONENT 12:00-00:00']);
  });

  test('a missing input after the first match does not matter', () => {
    const s = resolve(
      plan(
        group(
          'g',
          'FIRST_MATCH',
          element('all', '0.3000'),
          element('red', '0.9000', { calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } }),
        ),
      ),
    );
    expect(s.gaps).toEqual([]);
  });

  test('a missing input before the first match is a gap', () => {
    const s = resolve(
      plan(
        group(
          'g',
          'FIRST_MATCH',
          element('red', '0.9000', { calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } }),
          element('all', '0.3000'),
        ),
      ),
    );
    expect(s.intervals).toEqual([]);
    expect(gaps(s)).toEqual([
      'MISSING_CALENDAR_VALUE 06:00-00:00',
      'MISSING_CALENDAR_VALUE 00:00-06:00',
    ]);
  });
});

describe('SUM', () => {
  test('every matching element adds, groups in document order', () => {
    const s = resolve(
      local(
        group('energy', 'EXCLUSIVE', element('base', '0.1800')),
        group('extra', 'SUM', element('am', '0.0250', MORNING), element('all', '0.00125')),
      ),
    );
    expect(rows(s)).toEqual([
      '00:00-12:00 0.20625 energy/base=0.1800+extra/am=0.0250+extra/all=0.00125',
      '12:00-24:00 0.18125 energy/base=0.1800+extra/all=0.00125',
    ]);
  });

  test('a SUM group with no matching element contributes nothing', () => {
    const s = resolve(
      local(
        group('energy', 'EXCLUSIVE', element('base', '0.1800')),
        group('extra', 'SUM', element('am', '0.0250', MORNING)),
      ),
    );
    expect(rows(s)).toEqual([
      '00:00-12:00 0.2050 energy/base=0.1800+extra/am=0.0250',
      '12:00-24:00 0.1800 energy/base=0.1800',
    ]);
    expect(s.gaps).toEqual([]);
  });

  test('a span to which no group contributes is a NO_APPLICABLE_COMPONENT gap', () => {
    const s = resolve(local(group('extra', 'SUM', element('am', '0.0250', MORNING))));
    expect(rows(s)).toEqual(['00:00-12:00 0.0250 extra/am=0.0250']);
    expect(gaps(s)).toEqual(['NO_APPLICABLE_COMPONENT 12:00-00:00']);
  });

  test('a total keeps the largest number of fractional digits of its terms, unrounded (§9.2)', () => {
    const s = resolve(
      local(
        group('g', 'SUM', element('a', '0.1', MORNING), element('b', '0.25', MORNING)),
        group('h', 'SUM', element('c', '0.10', AFTERNOON), element('d', '0.2', AFTERNOON)),
      ),
    );
    expect(s.intervals.map((i) => i.pricePerKwh)).toStrictEqual(['0.35', '0.30']);
  });

  test('a total of more than 20 significant digits is exact, never rounded', () => {
    const s = resolve(
      local(group('g', 'SUM', element('long', '0.12345678901234567890123'), element('b', '0.1'))),
    );
    expect(rows(s)).toEqual([
      '00:00-24:00 0.22345678901234567890123 g/long=0.12345678901234567890123+g/b=0.1',
    ]);
  });

  test('a total across groups takes the largest scale of its terms', () => {
    const s = resolve(
      local(
        group('energy', 'EXCLUSIVE', element('base', '0.18')),
        group('extra', 'SUM', element('fee', '0.025')),
      ),
    );
    expect(rows(s)).toEqual(['00:00-24:00 0.205 energy/base=0.18+extra/fee=0.025']);
  });

  test('a missing input after a match is a gap: every candidate is evaluated (§7.2)', () => {
    const s = resolve(
      local(
        group(
          'g',
          'SUM',
          element('all', '0.3000'),
          element('hc', '0.1000', { contractTimeBand: 'OFF_PEAK' }),
        ),
      ),
    );
    expect(s.intervals).toEqual([]);
    expect(gaps(s)).toEqual(['MISSING_CONTRACT_PARAMETER 00:00-00:00']);
  });

  test('zero and negative prices add like any other', () => {
    const s = resolve(
      local(
        group(
          'g',
          'SUM',
          element('zero', '0'),
          element('credit', '-0.0500'),
          element('base', '0.2000'),
        ),
      ),
    );
    expect(rows(s)).toEqual(['00:00-24:00 0.1500 g/zero=0+g/credit=-0.0500+g/base=0.2000']);
  });

  const total = (...prices: string[]) =>
    resolve(local(group('g', 'SUM', ...prices.map((p, i) => element(`e${i}`, p))))).intervals[0]!
      .pricePerKwh;

  test.each([
    [['0.1800', '0.0250'], '0.2050'],
    [['1', '2'], '3'],
    [['-1', '-2'], '-3'],
    [['-0.30', '0.1'], '-0.20'],
    [['-0.5', '0.25'], '-0.25'],
    [['-0.10', '0.10'], '0.00'],
    [['-0', '-0'], '0'],
    [['-0.00', '-0.0'], '0.00'],
    [['0', '-0.000'], '0.000'],
    [['007.5', '1'], '8.5'],
    [['-007', '3'], '-4'],
    [['00', '00.0'], '0.0'],
    [['007.50'], '007.50'],
  ])('%j add up to %s: the largest scale, no rounding, zero never signed', (prices, expected) => {
    expect(total(...prices)).toBe(expected);
  });

  test('a single price is kept as written', () => {
    expect(total('-0')).toBe('-0');
  });

  test('a total of more than 1,000 significant digits is exact', () => {
    const tiny = `0.${'0'.repeat(1_000)}1`;
    expect(total('1', tiny)).toBe(`1.${'0'.repeat(1_000)}1`);
    expect(total(`-${tiny}`, tiny)).toBe(`0.${'0'.repeat(1_001)}`);
  });
});

describe('prices outside the decimal grammar (§3.2)', () => {
  const refused = (p: TariffPlan, value: string) => {
    const result = resolvePlan({ plan: p, observations: [], period: DAY });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([
      expect.stringContaining(`${value} of element bad in group g of version v1`),
    ]);
  };

  test.each(['1e3', '+1', '.5', '1.'])('%s in a SUM of two terms is refused', (value) => {
    refused(local(group('g', 'SUM', element('base', '0.2000'), element('bad', value))), value);
  });

  test.each(['1e3', '+1', '.5', '1.'])('%s alone in its group is refused', (value) => {
    refused(local(group('g', 'EXCLUSIVE', element('bad', value))), value);
  });

  test('a malformed price is refused even in a version the period does not use', () => {
    const p = local(group('g', 'EXCLUSIVE', element('good', '0.2000')));
    const later = {
      id: 'v2',
      effective: { from: '2027-01-01' },
      componentGroups: [group('g', 'EXCLUSIVE', element('bad', '1e3'))],
    };
    const result = resolvePlan({
      plan: {
        ...p,
        versions: [
          { ...p.versions[0]!, effective: { from: '2026-01-01', to: '2027-01-01' } },
          later,
        ],
      },
      observations: [],
      period: DAY,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([
      expect.stringContaining('1e3 of element bad in group g of version v2'),
    ]);
  });

  test('a malformed SUBSCRIPTION price is refused too', () => {
    const p = local(group('g', 'EXCLUSIVE', element('good', '0.2000')));
    const fee: TariffElement = {
      id: 'bad',
      priceComponents: [{ dimension: 'SUBSCRIPTION', price: '1e3', period: 'MONTH' }],
    };
    const g = group('g', 'EXCLUSIVE', element('good', '0.2000'), fee);
    refused({ ...p, versions: [{ ...p.versions[0]!, componentGroups: [g] }] }, '1e3');
  });
});

describe('context-dependent rules apply to the versions used (§7.4)', () => {
  test('a subscribed power mismatch in a version the period does not use is not refused', () => {
    const p = local(group('g', 'EXCLUSIVE', element('base', '0.2000')));
    const current = { ...p.versions[0]!, parameters: { subscribedPowerKva: '6' } };
    const later = { ...current, id: 'v2', parameters: { subscribedPowerKva: '9' } };
    const request: PlanResolutionRequest = {
      plan: {
        ...p,
        versions: [
          { ...current, effective: { from: '2026-01-01', to: '2027-01-01' } },
          {
            ...later,
            effective: { from: '2027-01-01' },
          },
        ],
      },
      contract: {
        specVersion: SPEC_VERSION,
        tariffPlanId: p.id,
        parameters: { subscribedPowerKva: '6' },
      },
      observations: [],
      period: DAY,
    };
    const used = resolvePlan(request);
    expect(used.status).toBe('LOSSLESS');
    expect(used.data).toBeDefined();

    const refused = resolvePlan({
      ...request,
      period: { fromTariffDay: '2027-01-01', toTariffDay: '2027-01-02' },
    });
    expect(refused.status).toBe('UNSUPPORTED');
    expect(refused.data).toBeUndefined();
  });
});

describe('feed-in energy (§7.5)', () => {
  const feedIn = (id: string, price: PriceValue, conditions?: TariffConditions): TariffElement => ({
    ...element(id, price, conditions),
    priceComponents: [{ dimension: 'FEED_IN_ENERGY', price }],
  });
  const both = local(
    group('energy', 'EXCLUSIVE', element('use', '0.20')),
    group('feed-in', 'EXCLUSIVE', feedIn('solar', '-0.04', MORNING)),
  );

  test('each direction has its own schedule: a hole in one is no gap in the other', () => {
    const consumed = resolve(both);
    expect(consumed).not.toHaveProperty('dimension');
    expect(rows(consumed)).toEqual(['00:00-24:00 0.20 energy/use=0.20']);
    expect(gaps(consumed)).toEqual([]);

    const injected = resolve(both, { dimension: 'FEED_IN_ENERGY' });
    expect(injected.dimension).toBe('FEED_IN_ENERGY');
    expect(rows(injected)).toEqual(['00:00-12:00 -0.04 feed-in/solar=-0.04']);
    expect(gaps(injected)).toEqual(['NO_APPLICABLE_COMPONENT 12:00-00:00']);
  });

  // 2026-03-29: Europe/Paris skips 02:00-03:00, so a boundary at 02:30 does not exist.
  describe('on a date whose 02:30 is skipped', () => {
    const period = { fromTariffDay: '2026-03-29', toTariffDay: '2026-03-30' };
    const halves = [
      { timeWindows: [{ start: '00:00', end: '02:30' }] },
      { timeWindows: [{ start: '02:30', end: '24:00' }] },
    ];
    const LOST = ['AMBIGUOUS_LOCAL_TIME 00:00-00:00'];

    test.each([
      ['ENERGY', 'FEED_IN_ENERGY', element, feedIn],
      ['FEED_IN_ENERGY', 'ENERGY', feedIn, element],
    ] as const)('a flat %s price ignores the %s windows', (flat, cut, flatOf, cutOf) => {
      const p = local(
        group('flat', 'EXCLUSIVE', flatOf('all-day', '0.1')),
        group('cut', 'EXCLUSIVE', ...halves.map((c, i) => cutOf(`half-${i}`, '0.2', c))),
      );
      const s = resolve(p, { period, dimension: flat });
      expect(rows(s)).toEqual(['00:00-24:00 0.1 flat/all-day=0.1']);
      expect(gaps(s)).toEqual([]);
      expect(gaps(resolve(p, { period, dimension: cut }))).toEqual(LOST);
    });

    test('an element with both prices cuts both', () => {
      const shared = halves.map((conditions, i): TariffElement => ({
        id: `half-${i}`,
        conditions,
        priceComponents: [
          { dimension: 'ENERGY', price: '0.2' },
          { dimension: 'FEED_IN_ENERGY', price: '-0.1' },
        ],
      }));
      const p = local(group('both', 'EXCLUSIVE', ...shared));
      for (const dimension of ['ENERGY', 'FEED_IN_ENERGY'] as const)
        expect(gaps(resolve(p, { period, dimension }))).toEqual(LOST);
    });

    test('contract off-peak windows cut only the direction that reads them', () => {
      const p = local(
        group('flat', 'EXCLUSIVE', feedIn('all-day', '-0.1')),
        group(
          'bands',
          'EXCLUSIVE',
          element('off-peak', '0.1', { contractTimeBand: 'OFF_PEAK' }),
          element('peak', '0.2', { contractTimeBand: 'PEAK' }),
        ),
      );
      const contract: Contract = {
        specVersion: SPEC_VERSION,
        tariffPlanId: p.id,
        parameters: { offPeakWindows: [{ start: '00:00', end: '02:30' }] },
      };
      expect(gaps(resolve(p, { period, contract, dimension: 'FEED_IN_ENERGY' }))).toEqual([]);
      expect(gaps(resolve(p, { period, contract }))).toEqual(LOST);
    });

    test('a malformed window of the other direction is still refused (§7.1)', () => {
      const p = local(
        group('flat', 'EXCLUSIVE', element('all-day', '0.1')),
        group(
          'cut',
          'SUM',
          feedIn('bad', '-0.1', { timeWindows: [{ start: '25:00', end: '26:00' }] }),
        ),
      );
      expect(resolvePlan({ plan: p, observations: [], period }).status).toBe('UNSUPPORTED');
    });
  });

  test('asking for ENERGY is the default', () => {
    expect(resolve(both, { dimension: 'ENERGY' })).toEqual(resolve(both));
  });

  test('another dimension is refused, never resolved as consumption', () => {
    const result = resolvePlan({
      plan: both,
      observations: [],
      period: DAY,
      dimension: 'SUBSCRIPTION' as never,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
  });
});

describe('unknown prices', () => {
  test('a selected null price is an UNKNOWN_PRICE gap, never a zero', () => {
    const s = resolve(
      local(
        group('g', 'EXCLUSIVE', element('am', null, MORNING), element('pm', '0.2000', AFTERNOON)),
      ),
    );
    expect(rows(s)).toEqual(['12:00-24:00 0.2000 g/pm=0.2000']);
    expect(gaps(s)).toEqual(['UNKNOWN_PRICE 00:00-12:00']);
  });

  test('a null price of an element that is not selected does not matter', () => {
    const s = resolve(
      local(group('g', 'FIRST_MATCH', element('all', '0.3000'), element('never', null))),
    );
    expect(s.gaps).toEqual([]);
  });

  test('a gap of a later group outranks an unknown price', () => {
    const s = resolve(
      plan(
        group('g1', 'EXCLUSIVE', element('all', null)),
        group(
          'g2',
          'SUM',
          element('red', '0.9000', { calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } }),
        ),
      ),
    );
    expect(new Set(s.gaps.map((g) => g.reason))).toEqual(new Set(['MISSING_CALENDAR_VALUE']));
  });
});

describe('calendar observations (ETP-SEM-021)', () => {
  const tempo = plan(
    group(
      'g',
      'EXCLUSIVE',
      element('blue', '0.1500', { calendarValue: { calendarId: 'FR_TEMPO', value: 'BLUE' } }),
      element('red', '0.7000', { calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } }),
    ),
  );
  const at = (status: ObservationStatus, value?: string) =>
    resolve(tempo, {
      observations: [snapshot(['2026-07-31', 'CONFIRMED', 'BLUE'], ['2026-08-01', status, value])],
    });

  test('a CONFIRMED observation selects the element and is recorded', () => {
    const s = at('CONFIRMED', 'RED');
    expect(rows(s)).toEqual(['06:00-24:00 0.7000 g/red=0.7000', '00:00-06:00 0.7000 g/red=0.7000']);
    expect(s.intervals[1]!.calendarValue).toEqual({
      calendar: 'FR_TEMPO',
      calendarDay: '2026-08-01',
      value: 'RED',
    });
  });

  test.each([
    ['PROVISIONAL', 'RED'],
    ['UNKNOWN', undefined],
  ] as const)('a %s observation is a MISSING_CALENDAR_VALUE gap', (status, value) => {
    const s = at(status, value);
    expect(s.intervals).toEqual([]);
    expect(gaps(s)).toEqual([
      'MISSING_CALENDAR_VALUE 06:00-00:00',
      'MISSING_CALENDAR_VALUE 00:00-06:00',
    ]);
    expect(s.gaps[0]!.detail).toBe(
      `Tariff day 2026-08-01: FR_TEMPO observation for 2026-08-01 is ${status}, not CONFIRMED.`,
    );
  });

  test('a day without observation keeps the "no observation" detail', () => {
    const s = resolve(tempo, { observations: [snapshot(['2026-07-31', 'CONFIRMED', 'BLUE'])] });
    expect(s.gaps[0]!.detail).toBe(
      'Tariff day 2026-08-01: no FR_TEMPO observation for 2026-08-01.',
    );
  });

  test('a day on which sources disagree names the conflict', () => {
    const mirror = snapshot(['2026-08-01', 'CONFIRMED', 'BLUE']);
    const s = resolve(tempo, {
      observations: [
        snapshot(['2026-08-01', 'CONFIRMED', 'RED']),
        { ...mirror, source: { ...mirror.source, id: 'other-source' } },
      ].map((o) => ({ ...o, days: o.days.map((d) => ({ ...d, source: o.source })) })),
    });
    expect(gaps(s)).toEqual([
      'MISSING_CALENDAR_VALUE 06:00-00:00',
      'MISSING_CALENDAR_VALUE 00:00-06:00',
    ]);
    expect(s.gaps[0]!.detail).toBe(
      'Tariff day 2026-08-01: FR_TEMPO observations for 2026-08-01 conflict ' +
        '(SOURCE_CONFLICT), so the day is UNKNOWN, not CONFIRMED.',
    );
  });

  test('a CONFIRMED value the calendar reference does not declare is a reported MISSING_CALENDAR_VALUE gap (ETP-SEM-020)', () => {
    const result = resolvePlan({
      plan: tempo,
      observations: [snapshot(['2026-08-01', 'CONFIRMED', 'WHITE'])],
      period: DAY,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data?.intervals).toEqual([]);
    expect(gaps(result.data!)).toEqual([
      'MISSING_CALENDAR_VALUE 06:00-00:00',
      'MISSING_CALENDAR_VALUE 00:00-06:00',
    ]);
    expect(result.data!.gaps[0]!.detail).toMatch(/WHITE.*ETP-SEM-020/);
    expect(result.warnings).toContainEqual(expect.stringMatching(/ETP-SEM-020.*WHITE.*2026-08-01/));
  });
});

describe('refused requests', () => {
  const p = local(group('g', 'EXCLUSIVE', element('all', '0.1000')));

  test.each(['0.2', '1.0', '1.1', 'x', '0'])(
    'refuses a plan whose specVersion %s it does not implement (ETP-SEM-001)',
    (specVersion) => {
      const result = resolvePlan({
        plan: { ...p, specVersion } as unknown as TariffPlan,
        observations: [],
        period: DAY,
      });
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([
        expect.stringMatching(
          new RegExp(`^ETP-SEM-001 UNSUPPORTED_SPEC_VERSION: .*"${specVersion}"`),
        ),
      ]);
    },
  );

  describe('what would leave a silent choice (#19)', () => {
    const version = (id: string, from: string, to?: string) => ({
      ...p.versions[0]!,
      id,
      effective: { from, ...(to === undefined ? {} : { to }) },
    });
    const refusal = (versions: TariffPlan['versions']) => {
      const result = resolvePlan({ plan: { ...p, versions }, observations: [], period: DAY });
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      return result.warnings;
    };

    test('versions that overlap long after the period are refused, in either order', () => {
      const used = version('used', '2026-01-01', '2027-01-01');
      const a = version('a', '2027-01-01', '2028-02-01');
      const b = version('b', '2028-01-01');
      for (const versions of [
        [used, a, b],
        [b, a, used],
      ]) {
        expect(refusal(versions)).toEqual([expect.stringMatching(/^ETP-SEM-006 VERSION_OVERLAP/)]);
      }
    });

    test('versions that follow each other on one date are not an overlap', () => {
      const versions = [version('a', '2026-01-01', '2026-08-01'), version('b', '2026-08-01')];
      const result = resolvePlan({ plan: { ...p, versions }, observations: [], period: DAY });
      expect(result.status).toBe('LOSSLESS');
      expect(result.data?.versionIds).toEqual(['b']);
    });

    test.each([
      ['from', version('a', '2026-02-30')],
      ['to', version('a', '2026-01-01', '2026-13-01')],
    ])('an impossible effective %s is refused, not thrown', (_, v) => {
      expect(refusal([v])).toEqual([expect.stringContaining('is not a valid local date')]);
    });

    test('a complementary plan is checked too', () => {
      const scoped = { ...p, priceScope: ['SUPPLY'] as const };
      const network = {
        ...p,
        id: 'network',
        priceScope: ['TRANSMISSION'] as const,
        versions: [version('a', '2026-01-01'), version('b', '2026-02-01')],
      };
      const result = resolvePlan({
        plan: scoped,
        complementaryPlans: [network],
        observations: [],
        period: DAY,
      });
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([
        expect.stringMatching(/^ETP-SEM-006 VERSION_OVERLAP: plan network, /),
      ]);
    });
  });

  test.each(['0.0', '0.1'])('resolves a plan of implemented specVersion %s', (specVersion) => {
    const result = resolvePlan({
      plan: { ...p, specVersion } as unknown as TariffPlan,
      observations: [],
      period: DAY,
    });
    expect(result.status).toBe('LOSSLESS');
    expect(result.data?.specVersion).toBe(SPEC_VERSION);
  });

  // ETP-SEM-001 is a use rule on every document (specification §10.2, §13),
  // not only on the plan. An in-memory snapshot has no specVersion and is
  // not checked; a snapshot document carries one.
  const snapshotDocument = (specVersion: string): CalendarObservationSnapshot => {
    const document = { ...snapshot(['2026-08-01', 'CONFIRMED', 'BLUE']), specVersion };
    return document;
  };

  test.each(['0.2', '9.9', '1.0'])(
    'refuses a contract whose specVersion %s it does not implement (ETP-SEM-001)',
    (specVersion) => {
      const result = resolvePlan({
        plan: p,
        contract: { specVersion, tariffPlanId: p.id, parameters: {} } as unknown as Contract,
        observations: [],
        period: DAY,
      });
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([
        expect.stringMatching(
          new RegExp(`^ETP-SEM-001 UNSUPPORTED_SPEC_VERSION: contract .*"${specVersion}"`),
        ),
      ]);
    },
  );

  test.each(['0.2', '9.9', '1.0'])(
    'refuses a snapshot document whose specVersion %s it does not implement (ETP-SEM-001)',
    (specVersion) => {
      const result = resolvePlan({
        plan: p,
        observations: [snapshotDocument(specVersion)],
        period: DAY,
      });
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([
        expect.stringMatching(
          new RegExp(`^ETP-SEM-001 UNSUPPORTED_SPEC_VERSION: .*snapshot .*"${specVersion}"`),
        ),
      ]);
    },
  );

  test.each(['0.0', '0.1'])(
    'resolves with a contract and a snapshot document of implemented specVersion %s',
    (specVersion) => {
      const result = resolvePlan({
        plan: p,
        contract: { specVersion, tariffPlanId: p.id, parameters: {} } as unknown as Contract,
        observations: [snapshotDocument(specVersion)],
        period: DAY,
      });
      expect(result.status).toBe('LOSSLESS');
      expect(result.data?.specVersion).toBe(SPEC_VERSION);
    },
  );

  test('a contract for another plan is refused (ETP-SEM-015)', () => {
    const result = resolvePlan({
      plan: p,
      contract: { specVersion: SPEC_VERSION, tariffPlanId: 'other-plan', parameters: {} },
      observations: [],
      period: DAY,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringMatching(/ETP-SEM-015.*other-plan/)]);
  });

  test('a snapshot in another time zone is refused (ETP-SEM-019)', () => {
    const result = resolvePlan({
      plan: p,
      observations: [{ ...snapshot(['2026-08-01', 'CONFIRMED', 'BLUE']), timeZone: 'UTC' }],
      period: DAY,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringMatching(/ETP-SEM-019.*UTC/)]);
  });

  describe('refuses a plan or contract window whose start is not earlier than its end (ETP-SEM-012)', () => {
    // Each window is one the validator reports under ETP-SEM-012 (§3.3: a
    // window that crosses midnight is written as two windows). In a
    // FIRST_MATCH group the next element would otherwise price the minutes the
    // window was meant to cover.
    const windows = [
      ['wrapping midnight', '22:00', '06:00'],
      ['ending at 00:00', '22:00', '00:00'],
      ['empty', '10:00', '10:00'],
      ['starting at 24:00', '24:00', '24:00'],
    ] as const;
    const firstMatch = (start: string, end: string) =>
      local(
        group(
          'g',
          'FIRST_MATCH',
          element('night', '0.1000', { timeWindows: [{ start, end }] }),
          element('all', '0.3000'),
        ),
      );
    const expectRefused = (result: ReturnType<typeof resolvePlan>, at: string) => {
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([
        expect.stringMatching(new RegExp(`^ETP-SEM-012 EMPTY_TIME_WINDOW: .*${at}`)),
      ]);
    };

    test.each(windows)('a plan window %s (%s-%s)', (_, start, end) => {
      const p = firstMatch(start, end);
      const findings = validatePivotSemantics(
        { plan: p },
        { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
      );
      expect(findings.map((f) => f.code)).toEqual(['ETP-SEM-012']);
      expectRefused(
        resolvePlan({ plan: p, observations: [], period: DAY }),
        `${start}–${end}.*element night`,
      );
    });

    test('a plan window in a version the period never reaches', () => {
      const valid = firstMatch('22:00', '24:00');
      const later = firstMatch('22:00', '06:00').versions[0]!;
      const p: TariffPlan = {
        ...valid,
        versions: [
          { ...valid.versions[0]!, effective: { from: '2026-01-01', to: '2027-01-01' } },
          { ...later, id: 'v2', effective: { from: '2027-01-01' } },
        ],
      };
      expectRefused(
        resolvePlan({ plan: p, observations: [], period: DAY }),
        '22:00–06:00.*version v2',
      );
    });

    test.each(windows)('a contract off-peak window %s (%s-%s)', (_, start, end) => {
      const p = local(
        group(
          'g',
          'EXCLUSIVE',
          element('peak', '0.3000', { contractTimeBand: 'PEAK' }),
          element('off-peak', '0.1000', { contractTimeBand: 'OFF_PEAK' }),
        ),
      );
      expectRefused(
        resolvePlan({
          plan: p,
          contract: {
            specVersion: SPEC_VERSION,
            tariffPlanId: p.id,
            parameters: { offPeakWindows: [{ start, end }] },
          },
          observations: [],
          period: DAY,
        }),
        `off-peak window ${start}–${end}`,
      );
    });

    test('a window split at midnight still resolves', () => {
      const p = local(
        group(
          'g',
          'FIRST_MATCH',
          element('night', '0.1000', {
            timeWindows: [
              { start: '22:00', end: '24:00' },
              { start: '00:00', end: '06:00' },
            ],
          }),
          element('all', '0.3000'),
        ),
      );
      expect(rows(resolve(p))).toEqual([
        '00:00-06:00 0.1000 g/night=0.1000',
        '06:00-22:00 0.3000 g/all=0.3000',
        '22:00-24:00 0.1000 g/night=0.1000',
      ]);
    });
  });

  describe('required extensions (ETP-SEM-002)', () => {
    const demand = 'https://example.org/etp/demand';
    const other = 'https://example.org/etp/other';
    const requiring = { ...p, requiredExtensions: [demand, other] };

    test('a plan requiring an extension the caller does not implement is refused', () => {
      const result = resolvePlan({ plan: requiring, observations: [], period: DAY });
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([
        expect.stringMatching(new RegExp(`^ETP-SEM-002 .*${demand}.*${other}`)),
      ]);
    });

    test('only the namespaces left unimplemented are named', () => {
      const result = resolvePlan({
        plan: requiring,
        implementedExtensions: [demand],
        observations: [],
        period: DAY,
      });
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([expect.stringMatching(/^ETP-SEM-002 /)]);
      expect(result.warnings[0]).toContain(other);
      expect(result.warnings[0]).not.toContain(demand);
    });

    test('a plan whose required extensions are all implemented resolves as before', () => {
      const result = resolvePlan({
        plan: requiring,
        implementedExtensions: [other, demand],
        observations: [],
        period: DAY,
      });
      expect(result.status).toBe('LOSSLESS');
      expect(result.data).toEqual(resolve(p));
    });
  });
});

describe('resolved schedule document', () => {
  test('a schedule with gaps is UNSUPPORTED but still carries its intervals and gaps', () => {
    const result = resolvePlan({
      plan: local(group('g', 'EXCLUSIVE', element('am', '0.1000', MORNING))),
      observations: [],
      period: DAY,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.warnings[0]).toMatch(/NO_APPLICABLE_COMPONENT/);
    expect(result.data?.intervals).toHaveLength(1);
    expect(result.data?.gaps).toHaveLength(1);
  });

  test.each([
    ['11-01', '11-01', /^ETP-SEM-029 EMPTY_YEARLY_PERIOD: .*element season/],
    ['02-30', '04-01', /^Yearly period 02-30 to 04-01 of element season .*MM-DD/],
    ['04-01', '1-11', /^Yearly period 04-01 to 1-11 of element season .*MM-DD/],
  ])('refuses the yearly period %s to %s', (from, to, warning) => {
    const season = element('season', '0.1000', { yearlyPeriods: [{ from, to }] });
    const result = resolvePlan({
      plan: local(group('g', 'FIRST_MATCH', season, element('all', '0.3000'))),
      observations: [],
      period: DAY,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringMatching(warning)]);
  });

  test.each([
    ['HOLIDAY', /^ETP-SEM-030 UNDECLARED_PUBLIC_HOLIDAY_CALENDAR: .*holiday/],
    ['SUNDAY', /^Public holiday condition "SUNDAY" .*not one of HOLIDAY, NOT_HOLIDAY/],
  ])('refuses the public holiday condition %s of a plan without a calendar', (status, warning) => {
    const holiday = element('holiday', '0.1000', { publicHoliday: status as 'HOLIDAY' });
    const result = resolvePlan({
      plan: local(group('g', 'FIRST_MATCH', holiday, element('all', '0.3000'))),
      observations: [],
      period: DAY,
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringMatching(warning)]);
  });

  test('conditional credits change nothing but the list of credits (§4.9)', () => {
    const source = readJson(
      join(conformanceDir, 'resolution', 'tariff-plan-conditional-credits.json'),
    ) as TariffPlan;
    const resolved = (versions: TariffPlan['versions']) =>
      resolvePlan({
        plan: { ...source, versions },
        observations: [],
        period: { fromTariffDay: '2026-08-01', toTariffDay: '2026-08-04' },
      });
    const offered = resolved(source.versions);
    const without = resolved(
      source.versions.map(({ id, effective, componentGroups }) => ({
        id,
        effective,
        componentGroups,
      })),
    );

    const { conditionalCredits, ...schedule } = offered.data!;
    expect(conditionalCredits).toHaveLength(3);
    expect({ ...offered, data: schedule }).toEqual(without);
    expect(without.data).not.toHaveProperty('conditionalCredits');
  });

  describe('subscriptions (§7.5)', () => {
    const fee = (
      id: string,
      price: PriceValue,
      extra: { period?: SubscriptionPeriod; proration?: ProrationPolicy } = {},
    ): TariffElement => ({
      id,
      priceComponents: [{ dimension: 'SUBSCRIPTION', price, period: 'MONTH', ...extra }],
    });
    const energy = group('energy', 'EXCLUSIVE', element('base', '0.1800'));
    const resolvedWith = (...groups: ComponentGroup[]) =>
      resolvePlan({ plan: local(energy, ...groups), observations: [], period: DAY });

    test('are listed as written, apart from the energy price', () => {
      const result = resolvedWith(
        group(
          'standing',
          'SUM',
          fee('sub', '12.00', { proration: 'PRO_RATA' }),
          fee('meter', '6.5', { period: 'QUARTER' }),
        ),
      );
      expect(result.status).toBe('LOSSLESS');
      expect(result.unmappedFeatures).toEqual([]);
      expect(result.data!.intervals.map((i) => i.pricePerKwh)).toEqual(['0.1800']);
      const common = {
        versionId: result.data!.versionIds[0],
        groupId: 'standing',
        ...result.data!.period,
      };
      expect(result.data!.subscriptions).toEqual([
        { ...common, elementId: 'sub', price: '12.00', period: 'MONTH', proration: 'PRO_RATA' },
        { ...common, elementId: 'meter', price: '6.5', period: 'QUARTER' },
      ]);
    });

    test('an unknown price stays null and is a loss, not a gap', () => {
      const result = resolvedWith(group('standing', 'SUM', fee('sub', null)));
      expect(result.status).toBe('PARTIAL');
      expect(result.data!.gaps).toEqual([]);
      expect(result.data!.subscriptions.map((s) => s.price)).toEqual([null]);
      const report = toConversionReport(result, {
        format: 'open-energy-tariff-model/0.1',
        sourceId: 'synthetic',
        licence: 'CC0-1.0',
      });
      expect(report.findings.map((f) => [f.code, f.category, f.path])).toEqual([
        ['UNKNOWN_SUBSCRIPTION_PRICE', 'MISSING_DATA', '/subscriptions/0'],
      ]);
    });

    test('several of them in an EXCLUSIVE group are refused, whatever their prices', () => {
      const result = resolvedWith(group('standing', 'EXCLUSIVE', fee('a', '1'), fee('b', '1')));
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings[0]).toMatch(/^ETP-SEM-027 /);
    });

    test('one with a condition is refused, not charged part of the day', () => {
      const result = resolvedWith(
        group('standing', 'SUM', { ...fee('a', '1'), conditions: MORNING }),
      );
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings[0]).toMatch(/^ETP-SEM-013 /);
    });
  });

  test.each([
    ['without gaps', local(group('g', 'EXCLUSIVE', element('all', '0.1000')))],
    [
      'with gaps',
      local(group('g', 'EXCLUSIVE', element('am', null, MORNING), element('pm', '0.2', AFTERNOON))),
    ],
  ])('the schedule %s validates against the 0.1 schema and rules', (_, p) => {
    const s = resolve(p);
    expect(validatePivotDocument('resolved-schedule', s)).toMatchObject({ ok: true });
    expect(
      validatePivotSemantics(
        { schedule: s },
        { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
      ),
    ).toEqual([]);
  });
});

describe('days of the week (§4.6, §7.2)', () => {
  const WEEKDAYS = {
    daysOfWeek: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
  } as const;
  const WEEKEND = { daysOfWeek: ['SATURDAY', 'SUNDAY'] } as const;
  const weekdayWeekend = (timeZone = 'Europe/Paris') => ({
    ...local(
      group(
        'g',
        'EXCLUSIVE',
        element('week', '0.2000', WEEKDAYS),
        element('end', '0.1000', WEEKEND),
      ),
    ),
    timeZone,
  });
  /** `date start-end price elements`, with the instants' offsets. */
  const dated = (s: ResolvedScheduleDocument) =>
    s.intervals.map(
      (i) =>
        `${i.date} ${i.start.slice(11, 25)}-${i.end.slice(11, 25)} ${i.pricePerKwh} ` +
        i.contributions.map((c) => c.elementId).join('+'),
    );

  test('an element applies only on the local dates whose weekday it lists', () => {
    const s = resolve(weekdayWeekend(), {
      period: { fromTariffDay: '2026-08-07', toTariffDay: '2026-08-10' },
    });
    expect(dated(s)).toEqual([
      '2026-08-07 00:00:00+02:00-00:00:00+02:00 0.2000 week',
      '2026-08-08 00:00:00+02:00-00:00:00+02:00 0.1000 end',
      '2026-08-09 00:00:00+02:00-00:00:00+02:00 0.1000 end',
    ]);
    expect(s.gaps).toEqual([]);
  });

  test('combines with time windows by AND', () => {
    const s = resolve(
      local(
        group(
          'g',
          'FIRST_MATCH',
          element('weekend-am', '0.1000', { ...WEEKEND, ...MORNING }),
          element('all', '0.3000'),
        ),
      ),
      { period: { fromTariffDay: '2026-08-07', toTariffDay: '2026-08-09' } },
    );
    expect(dated(s)).toEqual([
      '2026-08-07 00:00:00+02:00-00:00:00+02:00 0.3000 all',
      '2026-08-08 00:00:00+02:00-12:00:00+02:00 0.1000 weekend-am',
      '2026-08-08 12:00:00+02:00-00:00:00+02:00 0.3000 all',
    ]);
  });

  test('the weekday is that of the local date, not of the Tempo tariff day', () => {
    const blue = { calendarValue: { calendarId: 'FR_TEMPO', value: 'BLUE' } };
    const s = resolve(
      plan(
        group(
          'g',
          'FIRST_MATCH',
          element('weekend', '0.1000', { ...blue, ...WEEKEND }),
          element('night', '0.1500', {
            ...blue,
            timeWindows: [
              { start: '23:00', end: '24:00' },
              { start: '00:00', end: '06:00' },
            ],
          }),
          element('day', '0.2000', blue),
        ),
      ),
      {
        observations: [snapshot(['2026-08-07', 'CONFIRMED', 'BLUE'])],
        period: { fromTariffDay: '2026-08-07', toTariffDay: '2026-08-08' },
      },
    );
    // Friday's tariff day runs to Saturday 06:00: the night element covers
    // 23:00-24:00 and 00:00-06:00, and its Saturday part is priced as Saturday.
    expect(dated(s)).toEqual([
      '2026-08-07 06:00:00+02:00-23:00:00+02:00 0.2000 day',
      '2026-08-07 23:00:00+02:00-00:00:00+02:00 0.1500 night',
      '2026-08-08 00:00:00+02:00-06:00:00+02:00 0.1000 weekend',
    ]);
    expect(s.intervals.map((i) => i.calendarValue?.calendarDay)).toEqual([
      '2026-08-07',
      '2026-08-07',
      '2026-08-07',
    ]);
    expect(s.gaps).toEqual([]);
  });

  test.each([
    [
      '23-hour',
      { fromTariffDay: '2026-03-28', toTariffDay: '2026-03-31' },
      [
        '2026-03-28 00:00:00+01:00-00:00:00+01:00 0.1000 end',
        '2026-03-29 00:00:00+01:00-00:00:00+02:00 0.1000 end',
        '2026-03-30 00:00:00+02:00-00:00:00+02:00 0.2000 week',
      ],
    ],
    [
      '25-hour',
      { fromTariffDay: '2026-10-24', toTariffDay: '2026-10-27' },
      [
        '2026-10-24 00:00:00+02:00-00:00:00+02:00 0.1000 end',
        '2026-10-25 00:00:00+02:00-00:00:00+01:00 0.1000 end',
        '2026-10-26 00:00:00+01:00-00:00:00+01:00 0.2000 week',
      ],
    ],
  ])('a %s day in Europe/Paris is one weekday from midnight to midnight', (_, period, expected) => {
    const s = resolve(weekdayWeekend(), { period });
    expect(dated(s)).toEqual(expected);
    expect(s.gaps).toEqual([]);
  });

  test('a local date whose midnight does not exist stays an AMBIGUOUS_LOCAL_TIME gap (§8.7)', () => {
    // America/Santiago skips 2026-09-06 00:00 (00:00 -> 01:00): the 00:00
    // boundary of Sunday, and the 24:00 boundary of Saturday, do not exist.
    expect(
      Temporal.PlainDate.from('2026-09-06').toZonedDateTime('America/Santiago').toString(),
    ).toBe('2026-09-06T01:00:00-03:00[America/Santiago]');
    const s = resolve(weekdayWeekend('America/Santiago'), {
      period: { fromTariffDay: '2026-09-04', toTariffDay: '2026-09-08' },
    });
    // Friday and Monday are priced; Saturday and Sunday each have a boundary
    // at the nonexistent 2026-09-06 00:00, so neither is guessed.
    expect(dated(s)).toEqual([
      '2026-09-04 00:00:00-04:00-00:00:00-04:00 0.2000 week',
      '2026-09-07 00:00:00-03:00-00:00:00-03:00 0.2000 week',
    ]);
    expect(s.gaps.map((g) => `${g.reason} ${g.start.slice(0, 25)} ${g.end.slice(0, 25)}`)).toEqual([
      'AMBIGUOUS_LOCAL_TIME 2026-09-05T00:00:00-04:00 2026-09-06T01:00:00-03:00',
      'AMBIGUOUS_LOCAL_TIME 2026-09-06T01:00:00-03:00 2026-09-07T00:00:00-03:00',
    ]);
  });

  test('a calendar value is tested first: its missing input is a gap even on a day not selected', () => {
    const s = resolve(
      plan(
        group(
          'g',
          'FIRST_MATCH',
          element('red-weekday', '0.9000', {
            calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' },
            ...WEEKDAYS,
          }),
          element('all', '0.3000'),
        ),
      ),
      { period: { fromTariffDay: '2026-08-08', toTariffDay: '2026-08-09' } },
    );
    expect(s.intervals).toEqual([]);
    expect(gaps(s)).toEqual([
      'MISSING_CALENDAR_VALUE 06:00-00:00',
      'MISSING_CALENDAR_VALUE 00:00-06:00',
    ]);
  });

  test('a day not selected stops the evaluation before a missing contract band input', () => {
    const p = local(
      group(
        'g',
        'FIRST_MATCH',
        element('off-peak-weekday', '0.1000', { ...WEEKDAYS, contractTimeBand: 'OFF_PEAK' }),
        element('all', '0.3000'),
      ),
    );
    const saturday = resolve(p, {
      period: { fromTariffDay: '2026-08-08', toTariffDay: '2026-08-09' },
    });
    expect(dated(saturday)).toEqual(['2026-08-08 00:00:00+02:00-00:00:00+02:00 0.3000 all']);
    expect(saturday.gaps).toEqual([]);

    const friday = resolve(p, {
      period: { fromTariffDay: '2026-08-07', toTariffDay: '2026-08-08' },
    });
    expect(friday.intervals).toEqual([]);
    expect(gaps(friday)).toEqual(['MISSING_CONTRACT_PARAMETER 00:00-00:00']);
  });
});
