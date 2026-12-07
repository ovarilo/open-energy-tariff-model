// The portable conformance runner (scripts/conformance): it runs the whole
// pivot manifest against the reference implementation, refuses to count a
// run with no executed or a skipped case as evidence, and judges each kind
// with the comparison rules of spec/conformance/README.md.
import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import {
  type ConformanceManifest,
  type Converter,
  type ManifestCase,
  loadManifest,
  normaliseSchedule,
  runManifest,
  runProblems,
} from '../../scripts/conformance/runner.ts';
import { referenceImplementation } from '../../scripts/conformance/reference.ts';
import { jcsCanonicalJson } from '../../src/domain/identity.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

const PLAN = 'schema/valid/tariff-plan-minimal.json';
const pivot = (...cases: ManifestCase[]): ConformanceManifest => ({
  manifestVersion: '1.0.0',
  specVersion: '0.1',
  scope: { kind: 'pivot' },
  cases,
});
const run = (manifest: ConformanceManifest, converters: Record<string, Converter> = {}) =>
  runManifest(manifest, {
    baseDir: conformanceDir,
    implementation: referenceImplementation(converters),
  });
const outcome = (manifest: ConformanceManifest, converters?: Record<string, Converter>) =>
  run(manifest, converters).map(({ passed, reason }) => ({ passed, reason }));

describe('pivot manifest run', () => {
  const manifest = loadManifest(join(conformanceDir, 'manifest.json'));
  const results = run(manifest);

  test('executes every case and passes', () => {
    expect(results).toHaveLength(manifest.cases.length);
    expect(runProblems(results)).toEqual([]);
    expect(results.filter((r) => !r.passed)).toEqual([]);
  });
});

describe('run guard', () => {
  test('flags a run that executes no case', () => {
    expect(runProblems(run(pivot()))).toEqual(['no case was executed']);
  });

  test('skips a case of an unknown kind, and flags it', () => {
    const results = run(pivot({ id: 'future/x', kind: 'future-kind' }));
    expect(results).toEqual([
      expect.objectContaining({ caseId: 'future/x', passed: false, skipped: true }),
    ]);
    expect(runProblems(results)).toEqual([
      'no case was executed',
      'future/x: skipped, kind "future-kind" is not implemented by this runner',
    ]);
  });

  test('refuses a manifest of another major format version', () => {
    expect(() => run({ ...pivot(), manifestVersion: '2.0.0' })).toThrow(RangeError);
  });

  test('refuses a manifest of a specification version the implementation does not support', () => {
    expect(() => run({ ...pivot(), specVersion: '0.2' })).toThrow(
      'Specification version 0.2 is not supported by the implementation (0.1).',
    );
  });
});

describe('schema cases', () => {
  const invalid = (errors: object[]): ManifestCase => ({
    id: 'schema/invalid/price-as-number',
    kind: 'schema',
    schema: 'tariff-plan',
    document: 'schema/invalid/price-as-number.json',
    expect: { valid: false, errors },
  });
  const price = '/versions/0/componentGroups/0/elements/0/priceComponents/0/price';

  test('compare instance paths, not keywords', () => {
    expect(outcome(pivot(invalid([{ instancePath: price, keyword: 'not-ajv' }])))).toEqual([
      { passed: true, reason: '' },
    ]);
  });

  test('fail on a missing or an unexpected path', () => {
    expect(
      outcome(pivot(invalid([{ instancePath: price }, { instancePath: '/currency' }]))),
    ).toEqual([{ passed: false, reason: 'no error at /currency' }]);
    const component = '/versions/0/componentGroups/0/elements/0/priceComponents/0';
    const periodOnly: ManifestCase = {
      id: 'schema/invalid/energy-with-period',
      kind: 'schema',
      schema: 'tariff-plan',
      document: 'schema/invalid/energy-with-period.json',
      expect: { valid: false, errors: [{ instancePath: `${component}/period` }] },
    };
    expect(outcome(pivot(periodOnly))).toEqual([
      { passed: false, reason: `unexpected error at ${component}` },
    ]);
  });
});

describe('resolution schedules', () => {
  const schedule = readJson(
    join(conformanceDir, 'resolution', 'resolved-schedule-unknown-price.json'),
  ) as { gaps: { detail: string }[]; intervals: { pricePerKwh: string }[] };
  const canonical = (s: unknown) => jcsCanonicalJson(normaliseSchedule(s));

  test('ignore gap details', () => {
    const other = { ...schedule, gaps: schedule.gaps.map((g) => ({ ...g, detail: 'other' })) };
    expect(schedule.gaps.length).toBeGreaterThan(0);
    expect(canonical(other)).toBe(canonical(schedule));
  });

  test('compare decimals as exact strings', () => {
    const [first, ...rest] = schedule.intervals;
    const rescaled = {
      ...schedule,
      intervals: [{ ...first!, pricePerKwh: `${first!.pricePerKwh}0` }, ...rest],
    };
    expect(canonical(rescaled)).not.toBe(canonical(schedule));
  });

  // 2026-08-01T00:00:00+02:00 written in UTC, and without any offset.
  const inUtc = (s: string) => s.replace('2026-08-01T00:00:00+02:00', '2026-07-31T22:00:00Z');
  const withoutOffset = (s: string) => s.replace(/\+02:00/, '');
  const boundaries = (f: (s: string) => string) => (s: typeof schedule) => ({
    ...s,
    gaps: s.gaps.map((g) => ({ ...g, start: f((g as unknown as Bounds).start) })),
    intervals: s.intervals.map((i) => ({ ...i, start: f((i as unknown as Bounds).start) })),
  });
  interface Bounds {
    start: string;
  }

  test('compare interval and gap boundaries as instants', () => {
    const rewritten = boundaries(inUtc)(schedule);
    expect(jcsCanonicalJson(rewritten)).not.toBe(jcsCanonicalJson(schedule));
    expect(canonical(rewritten)).toBe(canonical(schedule));
  });

  test('distinguish boundaries at other instants', () => {
    const shifted = boundaries((s) => s.replace('+02:00', '+01:00'))(schedule);
    expect(canonical(shifted)).not.toBe(canonical(schedule));
  });

  test('reject a boundary without offset', () => {
    expect(() => canonical(boundaries(withoutOffset)(schedule))).toThrow(RangeError);
  });

  test('keep intervals in order', () => {
    const base = readJson(
      join(conformanceDir, 'resolution', 'resolved-schedule-peak-off-peak.json'),
    ) as { intervals: unknown[] };
    expect(base.intervals.length).toBeGreaterThan(1);
    const reversed = { ...base, intervals: [...base.intervals].reverse() };
    expect(canonical(reversed)).not.toBe(canonical(base));
  });
});

describe('identity cases', () => {
  const identity = (planContentHash: string): ManifestCase => ({
    id: 'identity/minimal',
    kind: 'identity',
    document: PLAN,
    expect: {
      planContentHash,
      versionContentHashes: {
        'example@2026-08-01': '090e00dee294e5f04048e781a3e7ad1f51daceef0eeabe5e007ad19eeac3d626',
      },
    },
  });
  const hash = '1c5b442cd0e80339ba2823c6c8ad3c03920cd8e90565a8bb2468335c6c1ba9f5';

  test('pass on the content hashes of section 10.1', () => {
    expect(outcome(pivot(identity(hash)))).toEqual([{ passed: true, reason: '' }]);
  });

  test('fail on another hash', () => {
    expect(outcome(pivot(identity(`0${hash.slice(1)}`)))[0]?.passed).toBe(false);
  });
});

describe('conversion cases', () => {
  const plan = readJson(join(conformanceDir, PLAN)) as Record<string, unknown>;
  const converter: Converter = () => ({
    status: 'PARTIAL',
    findings: [
      { code: 'TAXES', category: 'UNMAPPED_FIELD', path: '/taxes' },
      { code: 'TZ', category: 'ASSUMPTION' },
    ],
    output: { ...plan, provenance: { format: 'other', sourceId: 'x', licence: 'CC0-1.0' } },
  });
  const conversion = (expect: object): ManifestCase => ({
    id: 'conversion/x',
    kind: 'conversion',
    input: { document: PLAN },
    expect,
  });
  const source = (c: ManifestCase): ConformanceManifest => ({
    ...pivot(c),
    scope: { kind: 'source', source: 'synthetic', direction: 'import' },
  });
  const findings = [
    { code: 'TZ', category: 'ASSUMPTION' },
    { code: 'TAXES', category: 'UNMAPPED_FIELD' },
  ];

  test('pass on status, findings as a set and output without provenance', () => {
    const c = conversion({ status: 'PARTIAL', findings, output: PLAN });
    expect(outcome(source(c), { synthetic: converter })).toEqual([{ passed: true, reason: '' }]);
  });

  test.each([
    ['another status', { status: 'LOSSLESS', findings }],
    [
      'another category',
      { status: 'PARTIAL', findings: [findings[0], { code: 'TAXES', category: 'ASSUMPTION' }] },
    ],
    [
      'another path',
      { status: 'PARTIAL', findings: [findings[0], { ...findings[1], path: '/vat' }] },
    ],
    ['a finding less', { status: 'PARTIAL', findings: [findings[0]] }],
    ['provenance compared', { status: 'PARTIAL', findings, output: PLAN, compareProvenance: true }],
  ])('fail on %s', (_name, expect_) => {
    expect(outcome(source(conversion(expect_)), { synthetic: converter })[0]?.passed).toBe(false);
  });

  test('fail without a converter for the source, or in a pivot manifest', () => {
    const c = conversion({ status: 'PARTIAL', findings });
    expect(outcome(source(c))).toEqual([
      { passed: false, reason: 'no converter is bound to synthetic' },
    ]);
    expect(outcome(pivot(c), { synthetic: converter })).toEqual([
      { passed: false, reason: 'a conversion case needs a source manifest' },
    ]);
  });
});
