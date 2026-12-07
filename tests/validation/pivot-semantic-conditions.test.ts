// Semantic rules ETP-SEM-009..014 of the Energy Tariff Pivot 0.1 (§13):
// calendar references and values, time windows of plans and contracts,
// subscription conditions and dimensions within an element.
import { describe, expect, test } from 'vite-plus/test';
import { type PivotDocumentKind, validatePivotSemantics } from '../../src/index.ts';
import { consumer, contract, edited, plan } from './pivot-semantic-fixtures.ts';

const finding = (code: string, name: string, path: string, document: PivotDocumentKind) => ({
  code,
  name,
  document,
  path,
  detail: expect.stringMatching(/\S/),
});

const element = (g: number, e: number) => `/versions/0/componentGroups/${g}/elements/${e}`;

describe('ETP-SEM-009 DUPLICATE_CALENDAR_REFERENCE', () => {
  const references = (...calendarIds: readonly string[]) =>
    edited(plan(), (p) => {
      p.calendarReferences = calendarIds.map((calendarId) => ({
        calendarId,
        dayStartsAt: '06:00',
        values: ['BLUE', 'WHITE', 'RED'],
      }));
    });

  test('distinct calendar ids, or none, are accepted', () => {
    expect(validatePivotSemantics({ plan: references('FR_TEMPO', 'FR_EJP') }, consumer)).toEqual(
      [],
    );
    const none = edited(references(), (p) => {
      delete p.versions[0]!.componentGroups[0]!.elements[0]!.conditions!.calendarValue;
    });
    expect(validatePivotSemantics({ plan: none }, consumer)).toEqual([]);
  });

  test('every reference after the first holding a calendar id is reported', () => {
    expect(
      validatePivotSemantics(
        { plan: references('FR_TEMPO', 'FR_EJP', 'FR_TEMPO', 'FR_TEMPO') },
        consumer,
      ),
    ).toEqual(
      [2, 3].map((j) =>
        finding(
          'ETP-SEM-009',
          'DUPLICATE_CALENDAR_REFERENCE',
          `/calendarReferences/${j}/calendarId`,
          'tariff-plan',
        ),
      ),
    );
  });
});

describe('ETP-SEM-010 UNKNOWN_CALENDAR_REFERENCE and ETP-SEM-011 UNKNOWN_CALENDAR_VALUE', () => {
  const condition = (calendarId: string, value: string) =>
    edited(plan(), (p) => {
      p.versions[0]!.componentGroups[0]!.elements[0]!.conditions!.calendarValue = {
        calendarId,
        value,
      };
    });
  const path = `${element(0, 0)}/conditions/calendarValue`;

  test('a declared calendar and one of its values are accepted', () => {
    expect(validatePivotSemantics({ plan: condition('FR_TEMPO', 'RED') }, consumer)).toEqual([]);
  });

  test('a calendar that no reference declares is reported at the condition calendarId', () => {
    expect(validatePivotSemantics({ plan: condition('FR_EJP', 'RED') }, consumer)).toEqual([
      finding('ETP-SEM-010', 'UNKNOWN_CALENDAR_REFERENCE', `${path}/calendarId`, 'tariff-plan'),
    ]);
  });

  test('a value the referenced calendar does not list is reported at the condition value', () => {
    expect(validatePivotSemantics({ plan: condition('FR_TEMPO', 'blue') }, consumer)).toEqual([
      finding('ETP-SEM-011', 'UNKNOWN_CALENDAR_VALUE', `${path}/value`, 'tariff-plan'),
    ]);
  });

  test('an unknown value is not reported when its calendar is already unknown', () => {
    expect(validatePivotSemantics({ plan: condition('FR_EJP', 'MOBILE') }, consumer)).toEqual([
      finding('ETP-SEM-010', 'UNKNOWN_CALENDAR_REFERENCE', `${path}/calendarId`, 'tariff-plan'),
    ]);
  });
});

describe('ETP-SEM-012 EMPTY_TIME_WINDOW', () => {
  const rule = (path: string, document: PivotDocumentKind) =>
    finding('ETP-SEM-012', 'EMPTY_TIME_WINDOW', path, document);
  type Window = { start: string; end: string };
  const planWindows = (...windows: readonly Window[]) =>
    edited(plan(), (p) => {
      p.versions[0]!.componentGroups[0]!.elements[0]!.conditions!.timeWindows = windows.map(
        (w) => ({ ...w }),
      );
    });
  const contractWindows = (...windows: readonly Window[]) =>
    edited(contract(), (c) => {
      c.parameters.offPeakWindows = windows.map((w) => ({ ...w }));
    });
  const shortest = [
    { start: '00:00', end: '00:01' },
    { start: '23:59', end: '24:00' },
  ];
  const empty = [
    { start: '10:00', end: '22:00' },
    { start: '06:00', end: '06:00' },
    { start: '22:00', end: '06:00' },
  ];

  test('windows of a minute, up to 24:00, are accepted in plans and contracts', () => {
    expect(
      validatePivotSemantics(
        { plan: planWindows(...shortest), contract: contractWindows(...shortest) },
        consumer,
      ),
    ).toEqual([]);
  });

  test('a window whose start is not earlier than its end is reported in a plan', () => {
    const windows = `${element(0, 0)}/conditions/timeWindows`;
    expect(validatePivotSemantics({ plan: planWindows(...empty) }, consumer)).toEqual([
      rule(`${windows}/1`, 'tariff-plan'),
      rule(`${windows}/2`, 'tariff-plan'),
    ]);
  });

  test('a window whose start is not earlier than its end is reported in a contract', () => {
    expect(validatePivotSemantics({ contract: contractWindows(...empty) }, consumer)).toEqual([
      rule('/parameters/offPeakWindows/1', 'contract'),
      rule('/parameters/offPeakWindows/2', 'contract'),
    ]);
  });
});

describe('ETP-SEM-013 SUBSCRIPTION_WITH_CONDITION', () => {
  const rule = (g: number, e: number) =>
    finding(
      'ETP-SEM-013',
      'SUBSCRIPTION_WITH_CONDITION',
      `${element(g, e)}/conditions`,
      'tariff-plan',
    );

  test('a subscription without conditions, or with empty conditions, is accepted', () => {
    const emptyConditions = edited(plan(), (p) => {
      p.versions[0]!.componentGroups[1]!.elements[0]!.conditions = {};
    });
    expect(validatePivotSemantics({ plan: plan() }, consumer)).toEqual([]);
    expect(validatePivotSemantics({ plan: emptyConditions }, consumer)).toEqual([]);
  });

  test.each([
    ['calendarValue', { calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } }],
    ['timeWindows', { timeWindows: [{ start: '06:00', end: '22:00' }] }],
    ['contractTimeBand', { contractTimeBand: 'PEAK' as const }],
  ])('a subscription with a %s condition is reported at the conditions', (_, conditions) => {
    const conditioned = edited(plan(), (p) => {
      p.versions[0]!.componentGroups[1]!.elements[0]!.conditions = conditions;
    });
    expect(validatePivotSemantics({ plan: conditioned }, consumer)).toEqual([rule(1, 0)]);
  });

  test('an element holding energy and a subscription under conditions is reported', () => {
    const mixed = edited(plan(), (p) => {
      p.versions[0]!.componentGroups[0]!.elements[0]!.priceComponents.push({
        dimension: 'SUBSCRIPTION',
        price: '12.00',
        period: 'MONTH',
      });
    });
    expect(validatePivotSemantics({ plan: mixed }, consumer)).toEqual([rule(0, 0)]);
  });
});

describe('ETP-SEM-014 DUPLICATE_DIMENSION_IN_ELEMENT', () => {
  test('one component per dimension is accepted', () => {
    const both = edited(plan(), (p) => {
      p.versions[0]!.componentGroups[1]!.elements[0]!.priceComponents.unshift({
        dimension: 'ENERGY',
        price: '0',
      });
    });
    expect(validatePivotSemantics({ plan: both }, consumer)).toEqual([]);
  });

  test('every component after the first of its dimension is reported', () => {
    const repeated = edited(plan(), (p) => {
      p.versions[0]!.componentGroups[1]!.elements[0]!.priceComponents = [
        { dimension: 'SUBSCRIPTION', price: '12.00', period: 'MONTH' },
        { dimension: 'ENERGY', price: null },
        { dimension: 'SUBSCRIPTION', price: '144.00', period: 'YEAR' },
        { dimension: 'ENERGY', price: '-0.01' },
      ];
    });
    expect(validatePivotSemantics({ plan: repeated }, consumer)).toEqual(
      [2, 3].map((k) =>
        finding(
          'ETP-SEM-014',
          'DUPLICATE_DIMENSION_IN_ELEMENT',
          `${element(1, 0)}/priceComponents/${k}`,
          'tariff-plan',
        ),
      ),
    );
  });
});
