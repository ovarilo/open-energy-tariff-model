// The conformance manifest format (spec/conformance/manifest.schema.json):
// the schema compiles in strict mode, accepts the pivot manifest and refuses
// manifests that break it; every pivot case is classified.
import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import { compileSchema } from '../support/conformance.ts';
import { conformanceDir, readJson, repositoryRoot } from '../support/fixtures.ts';

const manifestSchema = readJson(
  join(repositoryRoot, 'spec', 'conformance', 'manifest.schema.json'),
) as object;

const validate = compileSchema(manifestSchema);
const pivotManifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly Record<string, unknown>[];
};

const schemaCase = {
  id: 'schema/valid/tariff-plan-minimal',
  kind: 'schema',
  schema: 'tariff-plan',
  document: 'schema/valid/tariff-plan-minimal.json',
  expect: { valid: true },
};
const minimal = {
  manifestVersion: '1.0.0',
  specVersion: '0.1',
  scope: { kind: 'pivot' },
  cases: [schemaCase],
};
const sourceScope = { kind: 'source', source: 'gladys-contracts-v1', direction: 'import' };
const conversionCase = {
  id: 'conversion/base',
  kind: 'conversion',
  input: { document: 'base.json', options: { kva: '6' } },
  expect: { status: 'PARTIAL', findings: [{ code: 'TAXES', category: 'UNMAPPED_FIELD' }] },
};
const exportScope = { kind: 'source', source: 'ocpi-2.2.1', direction: 'export' };
const roundTripCase = {
  id: 'round-trip/base',
  kind: 'round-trip',
  input: { document: 'base.json' },
  via: 'native-bytes',
  expect: { status: 'LOSSLESS', findings: [], output: { sameBytesAsInput: true } },
};
const roundTrips = (...cases: object[]) => ({ ...minimal, scope: exportScope, cases });
const semanticCase = {
  id: 'round-trip/semantic/base',
  kind: 'round-trip',
  via: 'semantic',
  input: {
    document: 'base.json',
    options: { timeZone: 'Europe/Paris' },
    period: { fromTariffDay: '2027-01-01', toTariffDay: '2027-01-02' },
    exportOptions: { vatRatePercent: '20' },
  },
  expect: { status: 'LOSSLESS', findings: [], schedule: 'schedule.json' },
};
const semanticInput = (members: object) => ({
  ...semanticCase,
  input: { ...semanticCase.input, ...members },
});

describe('conformance manifest schema', () => {
  test('accepts the pivot manifest', () => {
    expect(validate(pivotManifest), JSON.stringify(validate.errors)).toBe(true);
  });

  test('accepts a minimal manifest, a source manifest and unknown kinds and members', () => {
    expect(validate(minimal)).toBe(true);
    expect(validate({ ...minimal, scope: sourceScope, cases: [conversionCase] })).toBe(true);
    const identity = {
      id: 'identity/minimal',
      kind: 'identity',
      document: 'schema/valid/tariff-plan-minimal.json',
      expect: { planContentHash: 'a'.repeat(64) },
    };
    const future = { id: 'future/case', kind: 'future-kind', anything: 1 };
    const extra = { ...schemaCase, laterMember: true };
    expect(validate({ ...minimal, cases: [identity, future, extra] })).toBe(true);
  });

  test('accepts round-trip cases expecting the same bytes, a document or a refusal', () => {
    const document = {
      ...roundTripCase,
      via: 'native-object',
      input: { document: 'base.json', options: { input: 'object' } },
      expect: { status: 'PARTIAL', findings: [], output: 'expected.json' },
    };
    const refusal = { ...roundTripCase, expect: { status: 'UNSUPPORTED', findings: [] } };
    const raw = { ...roundTripCase, input: { document: 'base.json', options: { input: 'raw' } } };
    const manifest = roundTrips(roundTripCase, document, refusal, raw);
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
  });

  test('accepts semantic round-trips with a schedule, an output, or a refused schedule', () => {
    const withOutput = {
      ...semanticCase,
      expect: { ...semanticCase.expect, status: 'PARTIAL', output: 'expected.json' },
    };
    const refusedWithSchedule = {
      ...semanticCase,
      expect: { status: 'UNSUPPORTED', findings: [], schedule: 'gapped.json' },
    };
    const refused = { ...semanticCase, expect: { status: 'UNSUPPORTED', findings: [] } };
    const manifest = roundTrips(semanticCase, withOutput, refusedWithSchedule, refused);
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
  });

  test('accepts every case kind expecting UNSUPPORTED without an output', () => {
    const refused = { status: 'UNSUPPORTED', findings: [] };
    const importCase = { ...conversionCase, expect: refused };
    const exportCase = { ...conversionCase, id: 'conversion/export', expect: refused };
    const bytes = { ...roundTripCase, expect: refused };
    const object = {
      ...roundTripCase,
      id: 'round-trip/object',
      via: 'native-object',
      input: { document: 'base.json', options: { input: 'object' } },
      expect: refused,
    };
    const semantic = { ...semanticCase, expect: refused };
    const semanticWithSchedule = {
      ...semanticCase,
      id: 'round-trip/semantic/gapped',
      expect: { ...refused, schedule: 'gapped.json' },
    };
    const lossless = { ...conversionCase, expect: { status: 'LOSSLESS', findings: [] } };
    for (const manifest of [
      { ...minimal, scope: sourceScope, cases: [importCase, lossless] },
      { ...minimal, scope: exportScope, cases: [exportCase] },
      roundTrips(bytes, object, semantic, semanticWithSchedule),
    ]) {
      expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
    }
  });

  const unsupported = (output: unknown, members: object = {}) => ({
    status: 'UNSUPPORTED',
    findings: [],
    output,
    ...members,
  });

  test.each([
    [
      'an import conversion case',
      {
        ...minimal,
        scope: sourceScope,
        cases: [{ ...conversionCase, expect: unsupported('x.json') }],
      },
    ],
    [
      'an export conversion case',
      {
        ...minimal,
        scope: exportScope,
        cases: [{ ...conversionCase, expect: unsupported('x.json') }],
      },
    ],
    [
      'a native-bytes round-trip naming a document',
      roundTrips({ ...roundTripCase, expect: unsupported('x.json') }),
    ],
    [
      'a native-bytes round-trip expecting the same bytes',
      roundTrips({
        ...roundTripCase,
        input: { document: 'base.json', options: { input: 'raw' } },
        expect: unsupported({ sameBytesAsInput: true }),
      }),
    ],
    [
      'a native-object round-trip',
      roundTrips({
        ...roundTripCase,
        via: 'native-object',
        input: { document: 'base.json', options: { input: 'object' } },
        expect: unsupported('x.json'),
      }),
    ],
    [
      'a semantic round-trip without a schedule',
      roundTrips({ ...semanticCase, expect: unsupported('x.json') }),
    ],
    [
      'a semantic round-trip with a schedule',
      roundTrips({ ...semanticCase, expect: unsupported('x.json', { schedule: 'gapped.json' }) }),
    ],
  ])('refuses %s expecting UNSUPPORTED with an output', (_name, manifest) => {
    expect(validate(JSON.parse(JSON.stringify(manifest)))).toBe(false);
    expect(validate.errors, JSON.stringify(validate.errors)).toContainEqual(
      expect.objectContaining({ keyword: 'not', instancePath: '/cases/0/expect' }),
    );
  });

  test.each([
    ['without manifestVersion', { ...minimal, manifestVersion: undefined }],
    ['of another major version', { ...minimal, manifestVersion: '2.0.0' }],
    ['without scope', { ...minimal, scope: undefined }],
    [
      'with a source scope without direction',
      { ...minimal, scope: { kind: 'source', source: 'x' } },
    ],
    ['with an unknown category', { ...minimal, cases: [{ ...schemaCase, category: 'pricing' }] }],
    [
      'with a feature id not in kebab case',
      { ...minimal, cases: [{ ...schemaCase, features: ['Tou'] }] },
    ],
    [
      'with a section that is not a number',
      { ...minimal, cases: [{ ...schemaCase, specSections: ['§7'] }] },
    ],
    [
      'with a schema case without document',
      { ...minimal, cases: [{ ...schemaCase, document: undefined }] },
    ],
    [
      'with an expected schema error without instancePath',
      {
        ...minimal,
        cases: [{ ...schemaCase, expect: { valid: false, errors: [{ keyword: 'enum' }] } }],
      },
    ],
    ['with a conversion case in a pivot manifest', { ...minimal, cases: [conversionCase] }],
    ['with a round-trip case in a pivot manifest', { ...minimal, cases: [roundTripCase] }],
    ['with a round-trip case of an unknown path', roundTrips({ ...roundTripCase, via: 'pivot' })],
    [
      'with a round-trip case expecting the same bytes from a parsed input',
      roundTrips({ ...roundTripCase, input: { document: 'b.json', options: { input: 'object' } } }),
    ],
    [
      'with a round-trip case expecting the same bytes through the object path',
      roundTrips({ ...roundTripCase, via: 'native-object' }),
    ],
    [
      'with a round-trip case expecting an output without giving it',
      roundTrips({ ...roundTripCase, expect: { status: 'LOSSLESS', findings: [] } }),
    ],
    [
      'with a round-trip case expecting the same bytes as false',
      roundTrips({
        ...roundTripCase,
        expect: { ...roundTripCase.expect, output: { sameBytesAsInput: false } },
      }),
    ],
    ['with a semantic round-trip without period', roundTrips(semanticInput({ period: undefined }))],
    [
      'with a semantic round-trip of a period without its end',
      roundTrips(semanticInput({ period: { fromTariffDay: '2027-01-01' } })),
    ],
    [
      'with a semantic round-trip without export options',
      roundTrips(semanticInput({ exportOptions: undefined })),
    ],
    [
      'with a semantic round-trip expecting the same bytes',
      roundTrips({
        ...semanticCase,
        expect: { ...semanticCase.expect, output: { sameBytesAsInput: true } },
      }),
    ],
    [
      'with a lossless semantic round-trip without its schedule',
      roundTrips({ ...semanticCase, expect: { status: 'LOSSLESS', findings: [] } }),
    ],
    [
      'with a partial semantic round-trip without its schedule',
      roundTrips({ ...semanticCase, expect: { status: 'PARTIAL', findings: [] } }),
    ],
    [
      'with a conversion finding of an unknown category',
      {
        ...minimal,
        scope: sourceScope,
        cases: [
          {
            ...conversionCase,
            expect: { status: 'PARTIAL', findings: [{ code: 'X', category: 'LOSS' }] },
          },
        ],
      },
    ],
    [
      'with an identity case expecting nothing',
      {
        ...minimal,
        cases: [{ id: 'identity/x', kind: 'identity', document: 'x.json', expect: {} }],
      },
    ],
  ])('refuses a manifest %s', (_name, manifest) => {
    expect(validate(JSON.parse(JSON.stringify(manifest)))).toBe(false);
  });
});

describe('pivot conformance manifest', () => {
  test('is the pivot scope of manifest format 1', () => {
    expect(pivotManifest).toMatchObject({ manifestVersion: '1.0.0', scope: { kind: 'pivot' } });
  });

  test('classifies every case with a category, features and specification sections', () => {
    for (const c of pivotManifest.cases) {
      expect(c, String(c['id'])).toHaveProperty('category');
      expect((c['features'] as unknown[] | undefined)?.length, String(c['id'])).toBeGreaterThan(0);
      expect((c['specSections'] as unknown[] | undefined)?.length, String(c['id'])).toBeGreaterThan(
        0,
      );
    }
  });
});
