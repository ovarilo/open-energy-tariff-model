// Semantic rules ETP-SEM-001..008 of the Open Energy Tariff Model 0.1 (§13):
// version handling, required extensions, time zones, identifiers and
// effective ranges. Each negative case asserts the whole list of findings,
// so a rule that fires where the specification does not apply it fails too.
import { describe, expect, test } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  jsonPointer,
  type PivotDocumentKind,
  SEMANTIC_RULE_CODES,
  SEMANTIC_RULE_NAMES,
  validatePivotSemantics,
} from '../../src/index.ts';
import { repositoryRoot } from '../support/fixtures.ts';
import {
  consumer,
  contract,
  edited,
  finding,
  plan,
  report,
  schedule,
  snapshot,
} from './pivot-semantic-fixtures.ts';

/** Casts a document whose `specVersion` the 0.1 types cannot hold. */
const withSpecVersion = <T>(doc: T, specVersion: string): T =>
  ({ ...doc, specVersion }) as unknown as T;

describe('semantic validation framework', () => {
  test('rule names equal the names of the specification rule table', () => {
    const rfc = readFileSync(
      join(repositoryRoot, 'spec', 'open-energy-tariff-model-0.1.md'),
      'utf8',
    );
    const section = rfc.slice(rfc.indexOf('## 13. Semantic rules'), rfc.indexOf('## 14.'));
    const table = Object.fromEntries(
      [...section.matchAll(/^\| (ETP-SEM-\d{3}) \| ([A-Z_]+) +\|/gm)].map((m) => [m[1], m[2]]),
    );
    expect(Object.keys(table)).toEqual([...SEMANTIC_RULE_CODES]);
    expect(SEMANTIC_RULE_NAMES).toEqual(table);
  });

  test('JSON Pointers escape "~" and "/" as RFC 6901 prescribes', () => {
    expect(jsonPointer()).toBe('');
    expect(jsonPointer('versions', 0, 'id')).toBe('/versions/0/id');
    expect(jsonPointer('https://example.org/a~b', 'x')).toBe('/https:~1~1example.org~1a~0b/x');
    expect(jsonPointer('~1')).toBe('/~01');
  });

  test('valid documents of every kind, alone or together, yield no finding', () => {
    expect(validatePivotSemantics({}, consumer)).toEqual([]);
    expect(
      validatePivotSemantics(
        {
          plan: plan(),
          contract: contract(),
          snapshot: snapshot(),
          schedule: schedule(),
          report: report(),
        },
        consumer,
      ),
    ).toEqual([]);
  });
});

describe('ETP-SEM-001 UNSUPPORTED_SPEC_VERSION', () => {
  const rule = (document: PivotDocumentKind) =>
    finding('ETP-SEM-001', 'UNSUPPORTED_SPEC_VERSION', document, '/specVersion');

  test('an older or equal minor of an implemented major is not refused', () => {
    const old = withSpecVersion(plan(), '0.0');
    expect(validatePivotSemantics({ plan: old }, consumer)).toEqual([]);
  });

  test('a newer minor is refused, comparing minors as numbers', () => {
    expect(validatePivotSemantics({ plan: withSpecVersion(plan(), '0.2') }, consumer)).toEqual([
      rule('tariff-plan'),
    ]);
    expect(validatePivotSemantics({ plan: withSpecVersion(plan(), '0.10') }, consumer)).toEqual([
      rule('tariff-plan'),
    ]);
  });

  test('an unimplemented major is refused on every kind of document', () => {
    const input = {
      plan: withSpecVersion(plan(), '1.0'),
      contract: withSpecVersion(contract(), '1.0'),
      snapshot: withSpecVersion(snapshot(), '1.0'),
      schedule: withSpecVersion(schedule(), '1.0'),
      report: withSpecVersion(report(), '1.0'),
    };
    expect(validatePivotSemantics(input, consumer)).toEqual([
      rule('tariff-plan'),
      rule('contract'),
      rule('calendar-observation-snapshot'),
      rule('resolved-schedule'),
      rule('conversion-report'),
    ]);
  });

  test('a value that is not MAJOR.MINOR names no implemented version', () => {
    expect(
      validatePivotSemantics({ contract: withSpecVersion(contract(), '0.1.0') }, consumer),
    ).toEqual([rule('contract')]);
  });
});

describe('ETP-SEM-002 UNSUPPORTED_REQUIRED_EXTENSION', () => {
  const a = 'https://example.org/ext/a';
  const b = 'https://example.org/ext/b';
  const requiring = edited(plan(), (p) => {
    p.extensions = { [a]: {}, [b]: {} };
    p.requiredExtensions = [a, b];
  });

  test('required namespaces that are all implemented are accepted', () => {
    expect(
      validatePivotSemantics({ plan: requiring }, { ...consumer, implementedExtensions: [b, a] }),
    ).toEqual([]);
  });

  test('an unknown namespace that is not required is ignored', () => {
    const optional = edited(plan(), (p) => {
      p.extensions = { [a]: { any: 1 } };
    });
    expect(validatePivotSemantics({ plan: optional }, consumer)).toEqual([]);
  });

  test('each required namespace the consumer does not implement is refused', () => {
    expect(
      validatePivotSemantics({ plan: requiring }, { ...consumer, implementedExtensions: [a] }),
    ).toEqual([
      finding(
        'ETP-SEM-002',
        'UNSUPPORTED_REQUIRED_EXTENSION',
        'tariff-plan',
        '/requiredExtensions/1',
      ),
    ]);
    expect(validatePivotSemantics({ plan: requiring }, consumer)).toEqual([
      finding(
        'ETP-SEM-002',
        'UNSUPPORTED_REQUIRED_EXTENSION',
        'tariff-plan',
        '/requiredExtensions/0',
      ),
      finding(
        'ETP-SEM-002',
        'UNSUPPORTED_REQUIRED_EXTENSION',
        'tariff-plan',
        '/requiredExtensions/1',
      ),
    ]);
  });
});

describe('ETP-SEM-003 UNKNOWN_TIME_ZONE', () => {
  const rule = (document: PivotDocumentKind) =>
    finding('ETP-SEM-003', 'UNKNOWN_TIME_ZONE', document, '/timeZone');

  test('zones and links of the IANA database are known', () => {
    for (const timeZone of ['US/Pacific', 'America/Buenos_Aires', 'EST5EDT', 'Etc/GMT+5', 'UTC']) {
      const input = {
        plan: edited(plan(), (p) => {
          p.timeZone = timeZone;
        }),
        snapshot: edited(snapshot(), (s) => {
          s.timeZone = timeZone;
        }),
        schedule: edited(schedule(), (s) => {
          s.timeZone = timeZone;
        }),
      };
      // The bounds of the schedule stay in Paris, which ETP-SEM-080 reports.
      const codes = validatePivotSemantics(input, consumer).map(({ code }) => code);
      expect(codes.filter((code) => code !== 'ETP-SEM-080')).toEqual([]);
    }
  });

  test('an unknown zone is refused on a plan, a snapshot and a schedule', () => {
    const input = {
      plan: edited(plan(), (p) => {
        p.timeZone = 'Mars/Olympus_Mons';
      }),
      snapshot: edited(snapshot(), (s) => {
        s.timeZone = 'Europe/Pariss';
      }),
      schedule: edited(schedule(), (s) => {
        s.timeZone = 'Mars/Olympus_Mons';
      }),
    };
    expect(validatePivotSemantics(input, consumer)).toEqual([
      rule('tariff-plan'),
      rule('calendar-observation-snapshot'),
      rule('resolved-schedule'),
      // Used together, the two zones also differ; no rule suppresses another.
      finding(
        'ETP-SEM-019',
        'OBSERVATION_TIME_ZONE_MISMATCH',
        'calendar-observation-snapshot',
        '/timeZone',
      ),
    ]);
  });
  test('a zone in the wrong letter case is refused, even when the runtime resolves it', () => {
    const input = {
      plan: plan(),
      snapshot: edited(snapshot(), (s) => {
        s.timeZone = 'europe/paris';
      }),
    };
    expect(validatePivotSemantics(input, consumer)).toEqual([
      rule('calendar-observation-snapshot'),
      finding(
        'ETP-SEM-019',
        'OBSERVATION_TIME_ZONE_MISMATCH',
        'calendar-observation-snapshot',
        '/timeZone',
      ),
    ]);
  });
});

describe('ETP-SEM-004 DUPLICATE_VERSION_ID', () => {
  const versions = (ids: readonly string[]) =>
    edited(plan(), (p) => {
      const [base] = p.versions;
      p.versions = ids.map((id, i) => ({
        ...structuredClone(base!),
        id,
        effective: { from: `202${i}-01-01`, to: `202${i}-06-01` },
      }));
    });

  test('distinct version ids are accepted', () => {
    expect(validatePivotSemantics({ plan: versions(['a', 'b', 'c']) }, consumer)).toEqual([]);
  });

  test('every entry after the first holding an id is reported', () => {
    expect(validatePivotSemantics({ plan: versions(['a', 'b', 'a', 'a']) }, consumer)).toEqual([
      finding('ETP-SEM-004', 'DUPLICATE_VERSION_ID', 'tariff-plan', '/versions/2/id'),
      finding('ETP-SEM-004', 'DUPLICATE_VERSION_ID', 'tariff-plan', '/versions/3/id'),
    ]);
  });
});

/** A plan whose versions have the given `[from, to)` ranges. */
const ranges = (...effective: readonly { from: string; to?: string }[]) =>
  edited(plan(), (p) => {
    const [base] = p.versions;
    p.versions = effective.map((range, i) => ({
      ...structuredClone(base!),
      id: `v${i}`,
      effective: { ...range },
    }));
  });

describe('ETP-SEM-005 EMPTY_EFFECTIVE_RANGE', () => {
  const rule = (i: number) =>
    finding('ETP-SEM-005', 'EMPTY_EFFECTIVE_RANGE', 'tariff-plan', `/versions/${i}/effective`);

  test('a range of one day or an open-ended range is accepted', () => {
    expect(
      validatePivotSemantics({ plan: ranges({ from: '2026-02-28', to: '2026-03-01' }) }, consumer),
    ).toEqual([]);
    expect(validatePivotSemantics({ plan: ranges({ from: '2026-03-01' }) }, consumer)).toEqual([]);
  });

  test('a range whose end does not follow its start is reported', () => {
    expect(
      validatePivotSemantics(
        {
          plan: ranges(
            { from: '2026-01-01', to: '2026-02-01' },
            { from: '2026-03-01', to: '2026-03-01' },
            { from: '2026-05-01', to: '2026-04-30' },
          ),
        },
        consumer,
      ),
    ).toEqual([rule(1), rule(2)]);
  });
});

describe('ETP-SEM-006 VERSION_OVERLAP', () => {
  const rule = (j: number) =>
    finding('ETP-SEM-006', 'VERSION_OVERLAP', 'tariff-plan', `/versions/${j}/effective`);

  test('adjacent ranges and gaps between versions are accepted', () => {
    expect(
      validatePivotSemantics(
        {
          plan: ranges(
            { from: '2026-01-01', to: '2026-02-01' },
            { from: '2026-02-01', to: '2026-03-01' },
            { from: '2026-04-01' },
          ),
        },
        consumer,
      ),
    ).toEqual([]);
  });

  test('a shared date is reported at the later version in document order', () => {
    expect(
      validatePivotSemantics(
        {
          plan: ranges({ from: '2026-07-01' }, { from: '2026-01-01', to: '2026-07-02' }),
        },
        consumer,
      ),
    ).toEqual([rule(1)]);
  });

  test('two open-ended versions overlap, once per overlapping pair', () => {
    expect(
      validatePivotSemantics(
        {
          plan: ranges(
            { from: '2026-01-01', to: '2026-02-01' },
            { from: '2026-03-01' },
            { from: '2027-01-01' },
          ),
        },
        consumer,
      ),
    ).toEqual([rule(2)]);
    expect(
      validatePivotSemantics(
        { plan: ranges({ from: '2026-01-01' }, { from: '2026-03-01' }, { from: '2027-01-01' }) },
        consumer,
      ),
    ).toEqual([rule(1), rule(2), rule(2)]);
  });

  test('an empty range holds no date, so it overlaps nothing', () => {
    expect(
      validatePivotSemantics(
        {
          plan: ranges(
            { from: '2026-01-01', to: '2026-07-01' },
            { from: '2026-03-01', to: '2026-03-01' },
            { from: '2026-05-01', to: '2026-04-01' },
          ),
        },
        consumer,
      ),
    ).toEqual([
      finding('ETP-SEM-005', 'EMPTY_EFFECTIVE_RANGE', 'tariff-plan', '/versions/1/effective'),
      finding('ETP-SEM-005', 'EMPTY_EFFECTIVE_RANGE', 'tariff-plan', '/versions/2/effective'),
    ]);
  });
});

describe('ETP-SEM-007 DUPLICATE_GROUP_ID', () => {
  test('the same group id in two versions is accepted', () => {
    const twoVersions = ranges({ from: '2026-01-01', to: '2026-02-01' }, { from: '2026-02-01' });
    expect(validatePivotSemantics({ plan: twoVersions }, consumer)).toEqual([]);
  });

  test('a group id repeated within a version is reported after its first entry', () => {
    const duplicated = edited(plan(), (p) => {
      p.versions[0]!.componentGroups[1]!.id = 'energy';
    });
    expect(validatePivotSemantics({ plan: duplicated }, consumer)).toEqual([
      finding(
        'ETP-SEM-007',
        'DUPLICATE_GROUP_ID',
        'tariff-plan',
        '/versions/0/componentGroups/1/id',
      ),
    ]);
  });
});

describe('ETP-SEM-008 DUPLICATE_ELEMENT_ID', () => {
  const rule = (g: number, e: number) =>
    finding(
      'ETP-SEM-008',
      'DUPLICATE_ELEMENT_ID',
      'tariff-plan',
      `/versions/0/componentGroups/${g}/elements/${e}/id`,
    );

  test('the same element id in two versions is accepted', () => {
    const twoVersions = ranges({ from: '2026-01-01', to: '2026-02-01' }, { from: '2026-02-01' });
    expect(validatePivotSemantics({ plan: twoVersions }, consumer)).toEqual([]);
  });

  test('an element id repeated across the groups of a version is reported', () => {
    const duplicated = edited(plan(), (p) => {
      p.versions[0]!.componentGroups[1]!.elements[0]!.id = 'blue';
    });
    expect(validatePivotSemantics({ plan: duplicated }, consumer)).toEqual([rule(1, 0)]);
  });

  test('an element id repeated within one group is reported', () => {
    const duplicated = edited(plan(), (p) => {
      const group = p.versions[0]!.componentGroups[0]!;
      group.composition = 'FIRST_MATCH';
      group.elements.push(structuredClone(group.elements[0]!));
    });
    expect(validatePivotSemantics({ plan: duplicated }, consumer)).toEqual([rule(0, 1)]);
  });
});
