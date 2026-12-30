import { describe, expect, test } from 'vite-plus/test';
import {
  type CalendarObservationSnapshot,
  type ConversionResult,
  importMyElectricalDataOffer,
  MYELECTRICALDATA_EXTENSION,
  type MyElectricalDataImport,
  type MyElectricalDataImportOptions,
  type MyElectricalDataOfferKey,
  myElectricalDataReportSource,
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const SOURCE = {
  id: 'synthetic-source',
  authority: 'AUTHORITATIVE' as const,
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};
const RETRIEVED_AT = '2026-08-31T12:00:00+02:00';

type Row = Record<string, unknown>;
type Answer = { success: unknown; data: Row[] };

const answer = () => readFixture('sources', 'myelectricaldata', 'offers.synthetic.json') as Answer;
const key = (name: string, offerType: string, powerKva = 6): MyElectricalDataOfferKey => ({
  providerId: 'synthetic-provider',
  name,
  offerType,
  powerKva,
});
const BASE = key('Synthetic Base', 'BASE');
const PEAK = key('Synthetic Peak', 'HC_HP');
const TEMPO = key('Synthetic Tempo', 'TEMPO');

/** Imports, and checks that the report, plan and contract are valid. */
function imported(
  document: unknown,
  offer: MyElectricalDataOfferKey,
  options: MyElectricalDataImportOptions = {},
): ConversionResult<MyElectricalDataImport> {
  const result = importMyElectricalDataOffer(document, offer, options);
  const report = toConversionReport(result, myElectricalDataReportSource(offer, options));
  schemaValid('conversion-report', report);
  if (result.data !== undefined) {
    const { plan, contract } = result.data;
    schemaValid('tariff-plan', plan);
    schemaValid('contract', contract);
    expect(validatePivotSemantics({ plan, contract, report }, consumer)).toEqual([]);
  }
  return result;
}

const codes = (result: ConversionResult<unknown>) => [
  ...(result.classifiedWarnings ?? []).map((f) => f.code),
  ...result.unmappedFeatures.map((f) => f.code),
];

/** The import of the first row of `offer`, alone, after `edit`. */
function withRow(offer: MyElectricalDataOfferKey, edit: Row) {
  const row = answer().data.find((r) => r.name === offer.name)!;
  return imported({ success: true, data: [{ ...row, ...edit }] }, offer);
}

const effective = (result: ConversionResult<MyElectricalDataImport>) =>
  result.data?.plan.versions.map((v) => v.effective);

describe('importMyElectricalDataOffer', () => {
  test('orders the versions and reads valid_to as the last second of a Paris day', () => {
    const result = imported(answer(), BASE);
    expect(result.status).toBe('LOSSLESS');
    expect(effective(result)).toEqual([
      { from: '2026-02-01', to: '2026-08-01' },
      { from: '2026-08-01' },
    ]);
    expect(result.data?.contract.parameters).toEqual({ subscribedPowerKva: '6' });
  });

  test('keeps prices digit for digit', () => {
    const result = withRow(BASE, { base_price: '0.20010', subscription_price: '15.86000' });
    const [version] = result.data!.plan.versions;
    const prices = version!.componentGroups.map((g) => g.elements[0]!.priceComponents[0]!.price);
    expect(prices).toEqual(['0.20010', '15.86000']);
  });

  test('prices a Tempo day from 06:00 to 06:00 with its colour, and a missing colour as a gap', () => {
    const { plan, contract } = imported(answer(), TEMPO).data!;
    const day = (tariffDay: string, value: string) => ({
      calendar: 'FR_TEMPO',
      tariffDay,
      status: 'CONFIRMED' as const,
      value,
      source: SOURCE,
      retrievedAt: RETRIEVED_AT,
    });
    const resolve = (...days: ReturnType<typeof day>[]) => {
      const observations: CalendarObservationSnapshot[] = [
        {
          calendar: 'FR_TEMPO',
          timeZone: 'Europe/Paris',
          source: SOURCE,
          retrievedAt: RETRIEVED_AT,
          days,
          findings: [],
        },
      ];
      const period = { fromTariffDay: '2026-09-01', toTariffDay: '2026-09-03' };
      return resolvePlan({ plan, contract, observations, period }).data!;
    };

    const resolved = resolve(day('2026-09-01', 'RED'), day('2026-09-02', 'BLUE'));
    expect(resolved.gaps).toEqual([]);
    expect(resolved.intervals.map(({ start, pricePerKwh }) => [start, pricePerKwh])).toEqual([
      ['2026-09-01T06:00:00+02:00[Europe/Paris]', '0.70000'],
      ['2026-09-01T22:00:00+02:00[Europe/Paris]', '0.16600'],
      ['2026-09-02T00:00:00+02:00[Europe/Paris]', '0.16600'],
      ['2026-09-02T06:00:00+02:00[Europe/Paris]', '0.16000'],
      ['2026-09-02T22:00:00+02:00[Europe/Paris]', '0.13000'],
      ['2026-09-03T00:00:00+02:00[Europe/Paris]', '0.13000'],
    ]);

    // The second day has no colour: no price, never a default blue day.
    const { gaps } = resolve(day('2026-09-01', 'RED'));
    expect(gaps[0]).toMatchObject({ start: '2026-09-02T06:00:00+02:00[Europe/Paris]' });
  });

  test('leaves the supplier unset until the caller names it', () => {
    const unnamed = imported(answer(), BASE);
    expect(unnamed.data?.plan.provider).toBeUndefined();
    expect(codes(unnamed)).toContain('PROVIDER_NAME_NOT_STATED');
    const named = imported(answer(), BASE, { providerName: 'Synthetic Supplier' });
    expect(named.data?.plan.provider).toEqual({
      id: 'synthetic-provider',
      name: 'Synthetic Supplier',
    });
    expect(codes(named)).not.toContain('PROVIDER_NAME_NOT_STATED');
  });

  test('copies the caller licence and retrieval into the provenance', () => {
    const options = {
      licence: 'etalab-2.0',
      uri: 'https://catalogue.example/offers',
      retrievedAt: '2026-12-29T15:00:00Z',
    };
    const { provenance } = imported(answer(), PEAK, options).data!.plan;
    expect(provenance).toMatchObject(options);
    expect(provenance.notes).toHaveLength(1);
  });

  test('dates a version across the daylight saving change', () => {
    // 2026-03-29 has 23 hours in Paris: midnight moves from 23:00Z to 22:00Z.
    const result = withRow(PEAK, {
      valid_from: '2026-03-28T23:00:00+00:00',
      valid_to: '2026-03-29T21:59:59+00:00',
    });
    expect(result.status).toBe('LOSSLESS');
    expect(effective(result)).toEqual([{ from: '2026-03-29', to: '2026-03-30' }]);
  });

  test('keeps only whole days of a row that starts within a day', () => {
    const result = withRow(BASE, { valid_from: '2026-08-01T10:00:00+00:00' });
    expect(result.status).toBe('PARTIAL');
    expect(effective(result)).toEqual([{ from: '2026-08-02' }]);
  });

  test('refuses an offer whose rows never cover a whole day', () => {
    const start = '2026-08-01T08:00:00+00:00';
    const hours = withRow(BASE, { valid_from: start, valid_to: '2026-08-01T09:00:00+00:00' });
    expect(codes(hours)).toEqual(['NO_EFFECTIVE_VERSION']);
    const never = withRow(BASE, { valid_from: start, valid_to: start });
    expect(codes(never)).toEqual(['NO_EFFECTIVE_VERSION']);
  });

  test('refuses a row that ends before it starts, next to a valid one', () => {
    const document = answer();
    document.data[2]!.valid_to = '2026-07-30T22:00:00+00:00';
    const result = imported(document, BASE);
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings).toMatchObject([
      { code: 'MALFORMED_FIELD', path: '/data/2/valid_to' },
    ]);
  });

  describe('renamed offer', () => {
    /** The Tempo rows, the past one under another name. */
    const renamed = () => {
      const document = answer();
      document.data.find((r) => r.offer_type === 'TEMPO' && r.valid_to !== null)!.name =
        'Synthetic Blue';
      return document;
    };
    const RENAMED = { ...TEMPO, formerNames: ['Synthetic Blue'] };

    test('reads the history under the names the caller gives', () => {
      const result = imported(renamed(), RENAMED);
      expect(result.status).toBe('LOSSLESS');
      expect(codes(result)).toContain('FORMER_NAME_FROM_CALLER');
      expect(effective(result)).toEqual([
        { from: '2026-02-01', to: '2026-08-01' },
        { from: '2026-08-01' },
      ]);
      const { plan } = result.data!;
      expect(plan.id).toBe(imported(answer(), TEMPO).data!.plan.id);
      expect(plan.extensions![MYELECTRICALDATA_EXTENSION]).toMatchObject({
        versions: [{ name: 'Synthetic Blue' }, { name: 'Synthetic Tempo' }],
      });
    });

    test('says that rows under another name are left out', () => {
      const result = imported(renamed(), TEMPO);
      expect(effective(result)).toEqual([{ from: '2026-08-01' }]);
      expect(codes(result)).toContain('OTHER_TEMPO_NAMES');
      expect(codes(imported(answer(), TEMPO))).not.toContain('OTHER_TEMPO_NAMES');
    });

    test('never merges a name the caller did not give, nor another power', () => {
      const document = renamed();
      document.data.push({ ...document.data.find((r) => r.name === 'Synthetic Blue')! });
      document.data.at(-1)!.power_kva = 9;
      expect(imported(document, RENAMED).data!.plan.versions).toHaveLength(2);
      const absent = imported(answer(), { ...TEMPO, formerNames: ['Absent'] });
      expect(codes(absent)).toContain('FORMER_NAME_NOT_FOUND');
    });
  });

  test('gives two offers whose names hold separators different ids', () => {
    const row = answer().data[0]!;
    const id = (providerId: string, name: string) =>
      imported(
        { success: true, data: [{ ...row, provider_id: providerId, name }] },
        { ...BASE, providerId, name },
      ).data!.plan.id;
    expect(id('a/b', 'c')).not.toBe(id('a', 'b/c'));
  });

  test("marks Charge'Heures as missing its super off-peak price", () => {
    for (const name of ["Charge'Heures", 'Offre Charge’Heures HP/HC']) {
      const row = { ...answer().data.find((r) => r.name === 'Synthetic Peak')!, name };
      const result = imported({ success: true, data: [row] }, { ...PEAK, name });
      expect(result.status).toBe('PARTIAL');
      expect(codes(result)).toContain('KNOWN_MISSING_PRICE');
    }
  });

  test('refuses two rows that apply on the same day', () => {
    const document = answer();
    document.data[1]!.valid_to = null;
    expect(codes(imported(document, BASE))).toEqual(['OVERLAPPING_VERSIONS']);
  });

  test.each([
    ['a missing price', { base_price: null }, 'MISSING_PRICE'],
    ['a price as a JSON number', { base_price: 0.2 }, 'MALFORMED_FIELD'],
    ['a negative price', { base_price: '-0.20000' }, 'MALFORMED_FIELD'],
    ['an exponent', { subscription_price: '1e3' }, 'MALFORMED_FIELD'],
    ['a price of another offer type', { hc_price: '0.10000' }, 'UNEXPECTED_FIELD'],
    ['a field unknown at the pinned revision', { night_price: '0.10000' }, 'UNEXPECTED_FIELD'],
    ['off-peak hours of the offer', { hc_schedules: { monday: '22:00-06:00' } }, 'OFFER_HOURS'],
    ['no start date', { valid_from: null }, 'VALID_FROM_NOT_STATED'],
    ['a start without an offset', { valid_from: '2026-08-01T00:00:00' }, 'MALFORMED_FIELD'],
  ])('refuses %s', (_label, edit, code) => {
    const result = withRow(BASE, edit);
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)).toEqual([code]);
  });

  test('ignores an unknown field that states nothing', () => {
    expect(withRow(BASE, { night_price: null }).status).toBe('LOSSLESS');
  });

  test.each(['constructor', '__proto__', 'EJP', 'SEASONAL'])(
    'refuses the offer type %s',
    (offerType) => {
      const row = { ...answer().data[0]!, offer_type: offerType };
      const result = imported({ success: true, data: [row] }, { ...BASE, offerType });
      expect(codes(result)).toEqual(['UNSUPPORTED_OFFER_TYPE']);
    },
  );

  test.each([
    ['null', null],
    ['an error answer', { success: false, data: [] }],
    ['a bare array', []],
  ])('refuses %s as an answer', (_label, document) => {
    expect(codes(imported(document, BASE))).toEqual(['NOT_AN_OFFERS_ANSWER']);
  });

  test('refuses an invalid key or option', () => {
    const invalid = importMyElectricalDataOffer(answer(), { ...BASE, powerKva: 6.5 });
    expect(codes(invalid)).toEqual(['INVALID_OFFER_KEY']);
    const names = importMyElectricalDataOffer(answer(), { ...BASE, formerNames: [''] });
    expect(codes(names)).toEqual(['INVALID_OFFER_KEY']);
    expect(codes(importMyElectricalDataOffer(answer(), null as never))).toEqual([
      'INVALID_OFFER_KEY',
    ]);
    expect(codes(imported(answer(), BASE, { providerName: '' }))).toEqual([
      'INVALID_PROVIDER_NAME_OPTION',
    ]);
    expect(codes(imported(answer(), BASE, { licence: 'NONE' }))).toEqual([
      'INVALID_LICENCE_OPTION',
    ]);
  });
});
