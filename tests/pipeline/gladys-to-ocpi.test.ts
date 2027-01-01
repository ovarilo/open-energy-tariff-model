import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { describe, expect, test } from 'vite-plus/test';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import { projectGladysTariffToOcpi221, SPEC_VERSION } from '../../src/index.ts';
import type { TariffPlan } from '../../src/index.ts';
import { pivotContractOf } from '../../src/pipeline/gladys-to-ocpi.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';
import { validatePivotDocument } from '../../src/validation/pivot/validate-document.ts';
import { validateOcpiTariff221 } from '../../src/validation/ocpi/validate-tariff.ts';
import { exampleDir, readFixture, readJson } from '../support/fixtures.ts';

const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');
const calendarFixture = (...segments: string[]) =>
  readFixture('calendars', ...segments) as CalendarFixture;
const tempoFixture = calendarFixture('fr-tempo-2026-03-22_2026-04-05.json');
const tempoCalendar = calendarFixtureSnapshot(tempoFixture);
const missingDayCalendar = calendarFixtureSnapshot(
  calendarFixture('synthetic', 'fr-tempo-missing-day-2026-03-25.json'),
);

const ocpi = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'SYNTHETIC-PIPELINE',
  lastUpdated: '2026-11-30T00:00:00Z',
  vatRatePercent: '20',
};

/**
 * Tariff days 2026-03-27 to 2026-04-01 inclusive: RED, BLUE across the spring
 * DST change, RED, then WHITE on 2026-04-01.
 */
const tempoInput = {
  gladysFile,
  key: 'synthetic-tempo',
  kva: '6',
  observations: [tempoCalendar],
  period: { fromTariffDay: '2026-03-27', toTariffDay: '2026-04-02' },
  ocpi,
};

const june = { fromTariffDay: '2026-06-10', toTariffDay: '2026-06-13' };

const codes = (result: { unmappedFeatures: readonly { code: string }[] }) =>
  [...new Set(result.unmappedFeatures.map((feature) => feature.code))].sort();

describe('projectGladysTariffToOcpi221', () => {
  test('projects Tempo over real observations as a valid PARTIAL tariff', () => {
    const result = projectGladysTariffToOcpi221(tempoInput);

    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual([
      'EXTERNAL_CALENDAR_DEPENDENCY',
      'FIXED_SUBSCRIPTION_CHARGE',
      'PRICE_PRECISION',
      'TAXES',
    ]);
    const tariff = result.data!;
    expect(validateOcpiTariff221(tariff, { timeZone: 'Europe/Paris' })).toEqual(
      expect.objectContaining({ valid: true }),
    );
    const components = tariff.elements.flatMap((element) => element.price_components);
    expect(components.every((component) => component.vat === 20)).toBe(true);
    // RED peak 0.6000 TTC / 1.2 = 0.5000.
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.5, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '06:00',
        end_time: '22:00',
        start_date: '2026-03-27',
        end_date: '2026-03-28',
      },
    });
    // RED off-peak 0.1560 TTC / 1.2 = 0.1300, carried into 00:00-06:00 of the
    // next date.
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.13, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '00:00',
        end_time: '06:00',
        start_date: '2026-03-28',
        end_date: '2026-03-29',
      },
    });
    // WHITE peak 0.1850 TTC / 1.2 = 0.154166... -> 0.1542 (PRICE_PRECISION).
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.1542, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '06:00',
        end_time: '22:00',
        start_date: '2026-04-01',
        end_date: '2026-04-02',
      },
    });
    expect(result.unmappedFeatures).toContainEqual(
      expect.objectContaining({
        code: 'PRICE_PRECISION',
        detail: expect.stringContaining('0.1850 / 1.2'),
      }),
    );
    expect(result.schedule?.tariffId).toBe('synthetic-tempo/6kVA');
    expect(result.schedule?.intervals.length).toBeGreaterThan(0);
  });

  test('exports the plan it resolved, whatever plan an untyped caller adds', () => {
    const plan = { id: 'other', name: 'Other', energyMixes: [{ greenDeclaration: 'GREEN' }] };
    const result = (extra: object) =>
      projectGladysTariffToOcpi221({ ...tempoInput, ocpi: { ...tempoInput.ocpi, ...extra } });

    expect(result({ plan, planIsElectricityOffer: false })).toEqual(result({}));
    expect(result({ plan: undefined })).toEqual(result({}));
  });

  test('stops with UNSUPPORTED on a missing Tempo colour and names the tariff day', () => {
    const result = projectGladysTariffToOcpi221({
      ...tempoInput,
      observations: [missingDayCalendar],
      period: { fromTariffDay: '2026-03-24', toTariffDay: '2026-03-27' },
    });

    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.schedule).toBeUndefined();
    expect(result.warnings.some((warning) => warning.includes('Tariff day 2026-03-25'))).toBe(true);
    // Every resolution gap is reported, not only the first one.
    expect(result.warnings).toContainEqual(
      expect.stringMatching(/^MISSING_CALENDAR_VALUE at 2026-03-25T06:00.*Tariff day 2026-03-25/),
    );
  });

  test('keeps the import warnings when a later step is UNSUPPORTED', () => {
    const result = projectGladysTariffToOcpi221({
      ...tempoInput,
      observations: [missingDayCalendar],
      period: { fromTariffDay: '2026-03-24', toTariffDay: '2026-03-27' },
    });

    expect(result.warnings[0]).toContain('Gladys key "synthetic-tempo"');
  });

  test('rejects HP/HC without contract parameters', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'synthetic-peak-off-peak',
      kva: '6',
      observations: [],
      period: june,
      ocpi,
    });

    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings.some((warning) => warning.includes('MISSING_CONTRACT_PARAMETER'))).toBe(
      true,
    );
  });

  test('projects HP/HC with contract off-peak windows as a valid PARTIAL tariff', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'synthetic-peak-off-peak',
      kva: '6',
      contract: { subscribedPowerKva: '6', offPeakWindows: [{ start: '22:00', end: '06:00' }] },
      observations: [],
      period: june,
      ocpi,
    });

    expect(result.status).toBe('PARTIAL');
    expect(result.schedule?.tariffId).toBe('synthetic-peak-off-peak/6kVA');
    expect(validateOcpiTariff221(result.data!, { timeZone: 'Europe/Paris' }).valid).toBe(true);
  });

  test('projects BASE as single-price elements', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'synthetic-base',
      kva: '6',
      observations: [],
      period: june,
      ocpi,
    });

    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual(expect.arrayContaining(['FIXED_SUBSCRIPTION_CHARGE', 'TAXES']));
    expect(codes(result)).not.toContain('EXTERNAL_CALENDAR_DEPENDENCY');
    const prices = new Set(
      result.data!.elements.flatMap((element) =>
        element.price_components.map((component) => component.price),
      ),
    );
    expect(prices.size).toBe(1);
    expect(result.data!.elements.every((element) => element.price_components.length === 1)).toBe(
      true,
    );
  });

  test('is deterministic', () => {
    expect(JSON.stringify(projectGladysTariffToOcpi221(tempoInput))).toBe(
      JSON.stringify(projectGladysTariffToOcpi221(tempoInput)),
    );
  });

  test('never emits a FLAT component: the subscription is not a per-session fee', () => {
    const results = [
      projectGladysTariffToOcpi221(tempoInput),
      projectGladysTariffToOcpi221({
        ...tempoInput,
        key: 'synthetic-base',
        observations: [],
        period: june,
      }),
    ];
    for (const result of results) {
      const types = result.data!.elements.flatMap((element) =>
        element.price_components.map((component) => component.type),
      );
      expect(types.length).toBeGreaterThan(0);
      expect(types).not.toContain('FLAT');
    }
  });

  describe('pins whole results, warnings included, across the pivot migration (#58)', () => {
    const hphc = { gladysFile, key: 'synthetic-peak-off-peak', kva: '6', observations: [], ocpi };
    const wrap = [{ start: '22:00', end: '06:00' }];
    const missingDay = { fromTariffDay: '2026-03-24', toTariffDay: '2026-03-27' };
    // SHA-256 of JSON.stringify(result), recorded on the legacy resolver. The
    // only changes since: the plan's energy group is `energy-group`, not `energy`,
    // and the HP/HC warning names `Contract.parameters.offPeakWindows` (text only),
    // and the subscription finding carries its category (#59), and so do the
    // exporter's findings (#59), and the power mismatch refusal starts with its
    // rule code (#23, text only), and a VAT rounding states its exact delta on
    // the source price instead of a 20-digit quotient (text only: the legacy
    // text is rebuilt from it at the legacy precision), and the importer
    // reports the zone and basis the Gladys format fixes (ADR 0004, #141), and
    // the schedule lists its subscriptions, which the exporter reports after its
    // other findings where the resolver did before them (#174): `legacySubscriptions`
    // drops the member and restores the former text and place, and the exporter
    // reports the names of the supplier and the offer, which no `energy_mix` holds (#224).
    type Projection = ReturnType<typeof projectGladysTariffToOcpi221>;
    const isCharge = (f: { code: string }) => f.code === 'FIXED_SUBSCRIPTION_CHARGE';
    const legacySubscriptions = (result: Projection) => ({
      ...result,
      unmappedFeatures: [
        ...result.unmappedFeatures.filter(isCharge).map(({ path: _path, ...charge }) => ({
          ...charge,
          detail: charge.detail.replace(
            'an OCPI tariff has no recurring charge.',
            'a resolved schedule carries energy prices only.',
          ),
        })),
        ...result.unmappedFeatures.filter((f) => !isCharge(f)),
      ],
      ...(result.schedule === undefined
        ? {}
        : { schedule: { ...result.schedule, subscriptions: undefined } }),
    });
    const legacyRounding = (_: string, price: string, divisor: string, exported: string) => {
      const source = new Decimal(price);
      const vat = new Decimal(divisor);
      const Wide = Decimal.clone({
        precision: Math.max(20, source.sd() + vat.sd()),
        rounding: Decimal.ROUND_HALF_EVEN,
      });
      const quotient = new Wide(source).div(vat);
      const delta = new Wide(exported).minus(quotient);
      return `Source price ${price} / ${divisor} = ${quotient.toString()} is exported as ${exported} (delta ${delta.toString()})`;
    };
    const formatContext =
      /,?(\{"code":"(TIME_ZONE|PRICE_BASIS)_FROM_FORMAT","category":"ASSUMPTION","path":"[^"]*","detail":"[^"]*"\}|"The Gladys v1 format (carries no time zone|states no price basis)[^"]*")/g;
    const legacyJson = (result: Projection) =>
      JSON.stringify(legacySubscriptions(result))
        .replaceAll(formatContext, '')
        .replaceAll(/,?"OCPI only names it in an energy_mix[^"]*"/g, '')
        .replaceAll('[,', '[')
        .replaceAll(
          /Source price (\S+) \/ (\S+) is exported as (\S+) \(\S+ × \S+ = \S+, delta \S+ on the source price\)/g,
          legacyRounding,
        )
        .replaceAll('"groupId":"energy-group"', '"groupId":"energy"')
        .replaceAll(
          'ETP-SEM-016 SUBSCRIBED_POWER_MISMATCH: contract subscribed power',
          'Contract subscribed power',
        )
        .replaceAll(
          /"code":"(FIXED_SUBSCRIPTION_CHARGE|TAXES|EXTERNAL_CALENDAR_DEPENDENCY)","category":"UNSUPPORTED_FEATURE"/g,
          '"code":"$1"',
        )
        .replaceAll(
          '"code":"PRICE_PRECISION","category":"PRECISION_LOSS"',
          '"code":"PRICE_PRECISION"',
        );
    test.each([
      ['Tempo', tempoInput, 'c32c5269e125928e0cdd627763b88a5028c318ae6a62dbf76bb2fa209daf3fa0'],
      [
        'a missing Tempo day',
        { ...tempoInput, observations: [missingDayCalendar], period: missingDay },
        'f53ce3ed6be6626bcfff6be720d4c00dfd807d9bcd410c69d7c9282d34f346f3',
      ],
      [
        'HP/HC without contract',
        { ...hphc, period: june },
        '2885237a03ce4c15fd83a4735c11e9d97b46d4e28e480b0d289dcdc2e5456ba8',
      ],
      [
        'HP/HC with a window across midnight',
        { ...hphc, period: june, contract: { subscribedPowerKva: '6', offPeakWindows: wrap } },
        '224b0bbdf96d65606e63d8ac0dc1dd12afedff42fb5047cee6952f766f631fe3',
      ],
      [
        'HP/HC with a contract but no windows',
        { ...hphc, period: june, contract: { subscribedPowerKva: '6' } },
        '776d846a692deba5f18b10805ba838db59f2095f31359b1bc6fe6f2ed053d58d',
      ],
      [
        'HP/HC with another subscribed power',
        { ...hphc, period: june, contract: { subscribedPowerKva: '9', offPeakWindows: wrap } },
        '697f2b32403129a5a9c14bc8a11cc23a7b705ae83dd789bc87c4103fc86bc9f2',
      ],
      [
        'BASE',
        { ...hphc, key: 'synthetic-base', period: june },
        'c4d51ae2d39045d51a4367997b2997896c3f95e49c2522d68f21154b3c3642e4',
      ],
    ])('%s', (_name, input, sha256) => {
      const result = projectGladysTariffToOcpi221(input);
      expect(createHash('sha256').update(legacyJson(result)).digest('hex')).toBe(sha256);
    });
  });

  describe('reads the observations by the rules of the specification (#104)', () => {
    /** The Tempo calendar as another source reports it, with one day changed. */
    const mirror = (tariffDay: string, value: string) => {
      const snapshot = calendarFixtureSnapshot({
        ...tempoFixture,
        days: { ...tempoFixture.days, [tariffDay]: value },
      });
      const source = { ...snapshot.source, id: 'synthetic-mirror', authority: 'MIRROR' as const };
      return { ...snapshot, source, days: snapshot.days.map((day) => ({ ...day, source })) };
    };
    const observed = (...observations: (typeof tempoCalendar)[]) =>
      projectGladysTariffToOcpi221({ ...tempoInput, observations });

    test.each([
      ['the authority first', [tempoCalendar, mirror('2026-03-28', 'RED')]],
      ['the mirror first', [mirror('2026-03-28', 'RED'), tempoCalendar]],
    ])('a day on which two sources disagree has no price, %s (§6.3)', (_, observations) => {
      const result = observed(...observations);

      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      const gaps = result.warnings.filter((w) => w.startsWith('MISSING_CALENDAR_VALUE at '));
      expect(gaps.length).toBeGreaterThan(0);
      for (const gap of gaps) {
        expect(gap).toContain('Tariff day 2026-03-28');
        expect(gap).toContain('SOURCE_CONFLICT');
      }
    });

    test('two sources that agree give the tariff of one', () => {
      const agreeing = mirror('2026-03-28', tempoFixture.days['2026-03-28']!);

      expect(observed(tempoCalendar, agreeing)).toEqual(observed(tempoCalendar));
      expect(observed(agreeing, tempoCalendar)).toEqual(observed(tempoCalendar));
    });

    test('a snapshot in another time zone is refused, whatever its place (ETP-SEM-019)', () => {
      const utc = { ...tempoCalendar, timeZone: 'UTC' };
      for (const observations of [[utc], [tempoCalendar, utc]]) {
        const result = observed(...observations);

        expect(result.status).toBe('UNSUPPORTED');
        expect(result.data).toBeUndefined();
        expect(result.warnings).toContainEqual(expect.stringContaining('ETP-SEM-019'));
      }
    });

    test('a value the plan does not declare leaves the day without a price (ETP-SEM-020)', () => {
      const result = observed(mirror('2026-03-28', 'PURPLE'));

      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings).toContainEqual(
        expect.stringMatching(
          /^MISSING_CALENDAR_VALUE at 2026-03-28T06:00:00\+01:00.*"PURPLE".*ETP-SEM-020/,
        ),
      );
    });
  });

  test.each([null, 'not a file', {}, { 'synthetic-tempo': { '6': [{ price: 'x' }] } }])(
    'returns UNSUPPORTED on malformed Gladys input %j without throwing',
    (malformed) => {
      const result = projectGladysTariffToOcpi221({ ...tempoInput, gladysFile: malformed });

      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings.length).toBeGreaterThan(0);
    },
  );
});

describe('pivotContractOf', () => {
  const hphcPlan = readJson(
    `${exampleDir}/tariff-plan.gladys-synthetic-peak-off-peak-6kva.json`,
  ) as TariffPlan;
  const options = {
    implementedSpecVersion: SPEC_VERSION,
    implementedExtensions: [] as string[],
  } as const;

  test('splits an off-peak window across midnight into a valid 0.1 contract', () => {
    const contract = pivotContractOf(hphcPlan.id, {
      subscribedPowerKva: '6',
      offPeakWindows: [{ start: '22:00', end: '06:00' }],
    });
    expect(contract).toEqual({
      specVersion: '0.1',
      tariffPlanId: hphcPlan.id,
      parameters: {
        subscribedPowerKva: '6',
        offPeakWindows: [
          { start: '22:00', end: '24:00' },
          { start: '00:00', end: '06:00' },
        ],
      },
    });
    expect(validatePivotDocument('contract', contract)).toMatchObject({ ok: true });
    expect(validatePivotSemantics({ plan: hphcPlan, contract }, options)).toEqual([]);
  });

  test.each([
    ['ending at midnight', [{ start: '22:00', end: '00:00' }], [{ start: '22:00', end: '24:00' }]],
    [
      'within a day',
      [
        { start: '01:00', end: '07:00' },
        { start: '12:30', end: '14:00' },
      ],
      [
        { start: '01:00', end: '07:00' },
        { start: '12:30', end: '14:00' },
      ],
    ],
    [
      'malformed (24:00 start)',
      [{ start: '24:00', end: '06:00' }],
      [{ start: '24:00', end: '06:00' }],
    ],
    [
      'malformed (22:75 start)',
      [{ start: '22:75', end: '06:00' }],
      [{ start: '22:75', end: '06:00' }],
    ],
  ])('keeps the minutes of a window %s; a malformed one stays whole', (_, windows, expected) => {
    expect(pivotContractOf('p', { offPeakWindows: windows }).parameters.offPeakWindows).toEqual(
      expected,
    );
  });

  test('copies no member the terms do not have', () => {
    expect(pivotContractOf('p', {})).toEqual({
      specVersion: '0.1',
      tariffPlanId: 'p',
      parameters: {},
    });
  });
});
