// Semantic rules of the Open Energy Tariff Model 0.1 (§13) over documents used
// together: a contract with a plan (ETP-SEM-015, -016) and a snapshot with a
// plan (ETP-SEM-019, -020). A "use" rule fires only when both documents are
// given; each negative case asserts the whole list of findings.
import { describe, expect, test } from 'vite-plus/test';
import { resolvePlan, validatePivotSemantics } from '../../src/index.ts';
import { consumer, contract, edited, finding, plan, snapshot } from './pivot-semantic-fixtures.ts';

describe('ETP-SEM-015 CONTRACT_PLAN_MISMATCH', () => {
  const other = edited(contract(), (c) => {
    c.tariffPlanId = 'other';
  });

  test('a contract naming the plan is accepted', () => {
    expect(validatePivotSemantics({ plan: plan(), contract: contract() }, consumer)).toEqual([]);
  });

  test('a contract naming another plan is reported at its tariffPlanId', () => {
    expect(validatePivotSemantics({ plan: plan(), contract: other }, consumer)).toEqual([
      finding('ETP-SEM-015', 'CONTRACT_PLAN_MISMATCH', 'contract', '/tariffPlanId'),
    ]);
  });

  test('a contract alone is not checked against any plan', () => {
    expect(validatePivotSemantics({ contract: other }, consumer)).toEqual([]);
  });
});

describe('ETP-SEM-016 SUBSCRIBED_POWER_MISMATCH', () => {
  const rule = finding(
    'ETP-SEM-016',
    'SUBSCRIBED_POWER_MISMATCH',
    'contract',
    '/parameters/subscribedPowerKva',
  );
  /** The plan with a second version; each version declares the given power, if any. */
  const powered = (...powers: (string | undefined)[]) =>
    edited(plan(), (p) => {
      const first = p.versions[0]!;
      p.versions.push({
        ...structuredClone(first),
        id: 'v2',
        effective: { from: '2026-07-01' },
      });
      p.versions.forEach((version, i) => {
        const power = powers[i];
        if (power === undefined) delete version.parameters;
        else version.parameters = { subscribedPowerKva: power };
      });
    });
  const withPower = (power: string | undefined) =>
    edited(contract(), (c) => {
      if (power === undefined) delete c.parameters.subscribedPowerKva;
      else c.parameters.subscribedPowerKva = power;
    });

  describe('with a usage period (§7.4)', () => {
    /** 6 kVA until the first of July, 9 kVA from then on, tariff days starting at the given time. */
    const changing = (dayStartsAt: string) =>
      edited(powered('6', '9'), (p) => {
        p.versions[0]!.effective = { from: '2026-01-01', to: '2026-07-01' };
        p.calendarReferences.forEach((reference) => (reference.dayStartsAt = dayStartsAt));
      });
    const period = (fromTariffDay: string, toTariffDay: string) => ({ fromTariffDay, toTariffDay });

    test.each([
      ['00:00', period('2026-06-29', '2026-06-30'), false],
      ['00:00', period('2026-06-30', '2026-07-01'), false],
      ['00:00', period('2026-06-30', '2026-07-02'), true],
      ['06:00', period('2026-06-29', '2026-06-30'), false],
      ['06:00', period('2026-06-30', '2026-07-01'), true],
      ['06:00', period('2026-07-01', '2026-07-02'), true],
    ])('agrees with the resolver, days starting at %s, %o', (dayStartsAt, usagePeriod, differs) => {
      const p = changing(dayStartsAt);
      const c = withPower('6');

      expect(validatePivotSemantics({ plan: p, contract: c, usagePeriod }, consumer)).toEqual(
        differs ? [rule] : [],
      );
      const { warnings } = resolvePlan({
        plan: p,
        contract: c,
        observations: [],
        period: usagePeriod,
      });
      expect(warnings.some((w) => w.startsWith('ETP-SEM-016'))).toBe(differs);
    });

    test('the versions of a complementary plan are bounded too', () => {
      const own = edited(changing('00:00'), (p) => {
        p.priceScope = ['SUPPLY'];
        p.versions.splice(1);
      });
      const other = edited(changing('00:00'), (p) => {
        p.id = 'network';
        p.priceScope = ['DISTRIBUTION'];
      });
      const c = edited(withPower('6'), (edit) => (edit.complementaryPlanIds = ['network']));
      const input = { plan: own, complementaryPlans: [other], contract: c };

      expect(validatePivotSemantics(input, consumer)).toEqual([rule]);
      expect(
        validatePivotSemantics(
          { ...input, usagePeriod: period('2026-06-01', '2026-06-30') },
          consumer,
        ),
      ).toEqual([]);
    });

    test.each([
      period('2026-06-30', '2026-06-30'),
      period('2026-07-01', '2026-06-30'),
      period('2026-02-30', '2026-06-30'),
    ])('refuses %o, which holds no tariff day, instead of finding nothing', (usagePeriod) => {
      expect(() => validatePivotSemantics({ plan: plan(), usagePeriod }, consumer)).toThrow(
        RangeError,
      );
    });
  });

  test('numerically equal powers are accepted', () => {
    expect(
      validatePivotSemantics({ plan: powered('6.0', '06.00'), contract: withPower('6') }, consumer),
    ).toEqual([]);
  });

  test('a version or a contract without power is not compared', () => {
    expect(
      validatePivotSemantics({ plan: powered(undefined, '6'), contract: withPower('9') }, consumer),
    ).toEqual([rule]);
    expect(
      validatePivotSemantics({ plan: powered('6', '9'), contract: withPower(undefined) }, consumer),
    ).toEqual([]);
  });

  test('each version declaring another power is reported at the contract power', () => {
    expect(
      validatePivotSemantics({ plan: powered('6', '9'), contract: withPower('6') }, consumer),
    ).toEqual([rule]);
    expect(
      validatePivotSemantics({ plan: powered('9', '12'), contract: withPower('6') }, consumer),
    ).toEqual([rule, rule]);
    expect(
      validatePivotSemantics({ plan: powered('6.000001'), contract: withPower('6') }, consumer),
    ).toEqual([rule]);
  });

  test('a contract alone is not compared', () => {
    expect(validatePivotSemantics({ contract: withPower('9') }, consumer)).toEqual([]);
  });
});

describe('ETP-SEM-019 OBSERVATION_TIME_ZONE_MISMATCH', () => {
  const brussels = edited(snapshot(), (s) => {
    s.timeZone = 'Europe/Brussels';
  });

  test('a snapshot in the plan zone is accepted', () => {
    expect(validatePivotSemantics({ plan: plan(), snapshot: snapshot() }, consumer)).toEqual([]);
  });

  test('a snapshot in another zone is reported at its timeZone', () => {
    expect(validatePivotSemantics({ plan: plan(), snapshot: brussels }, consumer)).toEqual([
      finding(
        'ETP-SEM-019',
        'OBSERVATION_TIME_ZONE_MISMATCH',
        'calendar-observation-snapshot',
        '/timeZone',
      ),
    ]);
  });

  test('a snapshot alone is not checked against any zone', () => {
    expect(validatePivotSemantics({ snapshot: brussels }, consumer)).toEqual([]);
  });
});

describe('ETP-SEM-020 UNDECLARED_OBSERVED_VALUE', () => {
  const rule = (i: number) =>
    finding(
      'ETP-SEM-020',
      'UNDECLARED_OBSERVED_VALUE',
      'calendar-observation-snapshot',
      `/days/${i}/value`,
    );
  const observing = (value: string, status: 'CONFIRMED' | 'PROVISIONAL' = 'CONFIRMED') =>
    edited(snapshot(), (s) => {
      s.days[1]!.value = value;
      s.days[1]!.status = status;
    });

  test('values declared by the plan calendar reference are accepted', () => {
    expect(validatePivotSemantics({ plan: plan(), snapshot: observing('BLUE') }, consumer)).toEqual(
      [],
    );
  });

  test.each(['CONFIRMED', 'PROVISIONAL'] as const)(
    'an undeclared %s value is reported at the value',
    (status) => {
      expect(
        validatePivotSemantics({ plan: plan(), snapshot: observing('GREEN', status) }, consumer),
      ).toEqual([rule(1)]);
    },
  );

  test('a calendar the plan does not reference is not checked', () => {
    const ejp = edited(observing('GREEN'), (s) => {
      s.calendar = 'FR_EJP';
      for (const day of s.days) day.calendar = 'FR_EJP';
    });
    expect(validatePivotSemantics({ plan: plan(), snapshot: ejp }, consumer)).toEqual([]);
  });

  test('a snapshot alone is not checked against any calendar reference', () => {
    expect(validatePivotSemantics({ snapshot: observing('GREEN') }, consumer)).toEqual([]);
  });
});
