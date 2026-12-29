// The portable conformance runner (scripts/conformance): it runs the whole
// pivot manifest against the reference implementation, refuses to count a
// run with no executed or a skipped case as evidence, and judges each kind
// with the comparison rules of spec/conformance/README.md.
import { describe, expect, test } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type ConformanceImplementation,
  type ConformanceManifest,
  type ConversionFindingKey,
  type Converter,
  type ManifestCase,
  type RoundTrip,
  type ScheduleExporter,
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

  // 2026-10-25 in Europe/Paris: 02:00-03:00 (+02:00) is followed by
  // 02:00-03:00 again (+01:00); 01:00 to 04:00 local lasts four hours.
  const fallBack = (...spans: [string, string, string, string][]) => ({
    period: { start: '2026-10-25T00:00:00+02:00', end: '2026-10-26T00:00:00+01:00' },
    gaps: [],
    subscriptions: [],
    intervals: spans.map(([startTime, endTime, start, end]) => ({
      date: '2026-10-25',
      startTime,
      endTime,
      start,
      end,
      pricePerKwh: '0.2000',
      versionId: 'v',
      contributions: [],
    })),
  });
  const wholeSpan = fallBack([
    '01:00',
    '04:00',
    '2026-10-25T01:00:00+02:00',
    '2026-10-25T04:00:00+01:00',
  ]);

  test('merge intervals split at a repeated local time when their instants touch', () => {
    const split = fallBack(
      ['01:00', '02:30', '2026-10-25T01:00:00+02:00', '2026-10-25T02:30:00+01:00'],
      ['02:30', '04:00', '2026-10-25T02:30:00+01:00', '2026-10-25T04:00:00+01:00'],
    );
    expect(canonical(split)).toBe(canonical(wholeSpan));
  });

  test('keep intervals apart when the repeated hour is missing between them', () => {
    const droppedHour = fallBack(
      ['01:00', '02:30', '2026-10-25T01:00:00+02:00', '2026-10-25T02:30:00+02:00'],
      ['02:30', '04:00', '2026-10-25T02:30:00+01:00', '2026-10-25T04:00:00+01:00'],
    );
    expect(canonical(droppedHour)).not.toBe(canonical(wholeSpan));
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

describe('resolution cases', () => {
  type Schedule = {
    gaps: Record<string, unknown>[];
    intervals: Record<string, unknown>[];
  } & Record<string, unknown>;
  const PEAK = 'resolution/resolved-schedule-peak-off-peak.json';
  const UNKNOWN = 'resolution/resolved-schedule-unknown-price.json';
  const scheduleAt = (path: string) => readJson(join(conformanceDir, path)) as Schedule;
  const resolution = (expect: object): ManifestCase => ({
    id: 'resolution/x',
    kind: 'resolution',
    input: {
      tariffPlan: PLAN,
      observations: [],
      period: { fromTariffDay: '2026-08-01', toTariffDay: '2026-08-02' },
    },
    expect,
  });
  // The reference binding, with a resolver that answers `result` whatever the inputs.
  const resolvingTo = (expect: object, result: ReturnType<ConformanceImplementation['resolve']>) =>
    runManifest(pivot(resolution(expect)), {
      baseDir: conformanceDir,
      implementation: { ...referenceImplementation(), resolve: () => result },
    }).map(({ passed, reason }) => ({ passed, reason }));
  const produced = (expectedPath: string, schedule: unknown) =>
    resolvingTo({ schedule: expectedPath }, { schedule });

  const peak = scheduleAt(PEAK);
  const [night, ...afterNight] = peak.intervals as [Record<string, unknown>, ...object[]];
  // The 00:00-06:00 interval split at 03:00; `second` overrides the later half.
  const splitNight = (second: object = {}) => ({
    ...peak,
    intervals: [
      { ...night, endTime: '03:00', end: '2026-08-01T03:00:00+02:00[Europe/Paris]' },
      {
        ...night,
        startTime: '03:00',
        start: '2026-08-01T03:00:00+02:00[Europe/Paris]',
        ...second,
      },
      ...afterNight,
    ],
  });

  test('pass on the expected schedule', () => {
    expect(produced(PEAK, peak)).toEqual([{ passed: true, reason: '' }]);
  });

  test('merge adjacent intervals of equal price (normalisation step 3)', () => {
    expect(produced(PEAK, splitNight())).toEqual([{ passed: true, reason: '' }]);
  });

  test('keep adjacent intervals of another price apart', () => {
    const other = { pricePerKwh: '0.1621' };
    expect(produced(PEAK, splitNight(other))).toEqual([
      { passed: false, reason: 'schedule differs from the expected one' },
    ]);
  });

  const unknown = scheduleAt(UNKNOWN);
  const [gap] = unknown.gaps as [Record<string, unknown>];
  // The gap split at 10:00; `second` overrides the later half.
  const splitGap = (second: object = {}) => ({
    ...unknown,
    gaps: [
      { ...gap, end: '2026-08-01T10:00:00+02:00[Europe/Paris]' },
      { ...gap, start: '2026-08-01T10:00:00+02:00[Europe/Paris]', ...second },
    ],
  });

  test('merge adjacent gaps of one reason (normalisation step 2)', () => {
    expect(produced(UNKNOWN, splitGap())).toEqual([{ passed: true, reason: '' }]);
  });

  test('keep adjacent gaps of another reason apart', () => {
    expect(produced(UNKNOWN, splitGap({ reason: 'MISSING_CALENDAR_VALUE' }))).toEqual([
      { passed: false, reason: 'schedule differs from the expected one' },
    ]);
  });

  test('fail on a produced schedule that is not schema-valid', () => {
    // A gap detail of the wrong type: normalisation drops it, the schema does not.
    const invalid = { ...unknown, gaps: [{ ...gap, detail: 42 }] };
    const [result] = produced(UNKNOWN, invalid);
    expect(result?.passed).toBe(false);
    expect(result?.reason).toMatch(/^produced schedule is not a valid resolved-schedule/);
  });

  const refusal = { refused: true, rule: 'ETP-SEM-015' };

  test('pass on a refusal by the expected rule', () => {
    expect(resolvingTo(refusal, { refused: ['ETP-SEM-002', 'ETP-SEM-015'] })).toEqual([
      { passed: true, reason: '' },
    ]);
  });

  test('fail on a refusal by another rule', () => {
    expect(resolvingTo(refusal, { refused: ['ETP-SEM-016'] })).toEqual([
      { passed: false, reason: 'refused with [ETP-SEM-016], expected ETP-SEM-015' },
    ]);
  });

  test('fail on a schedule where a refusal is expected', () => {
    expect(resolvingTo(refusal, { schedule: peak })).toEqual([
      { passed: false, reason: 'produced a schedule, expected a refusal by ETP-SEM-015' },
    ]);
  });
});

describe('case documents', () => {
  test('fail a case whose document does not exist', () => {
    const missing: ManifestCase = {
      id: 'identity/missing',
      kind: 'identity',
      document: 'schema/valid/does-not-exist.json',
      expect: {},
    };
    const [result] = outcome(pivot(missing));
    expect(result?.passed).toBe(false);
    expect(result?.reason).toMatch(/^threw: /);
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

  const withOutput =
    (output: unknown): Converter =>
    () => ({ ...converter({}, {}, new Uint8Array()), output });
  const expectingPlan = source(conversion({ status: 'PARTIAL', findings, output: PLAN }));

  test('fail on another output', () => {
    expect(outcome(expectingPlan, { synthetic: withOutput({ ...plan, name: 'other' }) })).toEqual([
      { passed: false, reason: 'output differs from the expected one' },
    ]);
  });

  test('fail on an output that breaks a semantic rule', () => {
    const broken = readJson(join(conformanceDir, 'semantic/tariff-plan-duplicate-element-id.json'));
    const [result] = outcome(expectingPlan, { synthetic: withOutput(broken) });
    expect(result?.passed).toBe(false);
    expect(result?.reason).toMatch(/^output breaks \[ETP-SEM-\d{3}/);
  });

  test('fail on no output where one is expected', () => {
    expect(outcome(expectingPlan, { synthetic: withOutput(undefined) })).toEqual([
      { passed: false, reason: 'no output, expected one' },
    ]);
  });

  test('fail on a refusal that carries an output, with or without an expected one', () => {
    const refused = { status: 'UNSUPPORTED', findings };
    const unsupported =
      (c: object): Converter =>
      () => ({
        ...converter({}, {}, new Uint8Array()),
        ...c,
        status: 'UNSUPPORTED',
      });
    expect(
      outcome(source(conversion(refused)), { synthetic: unsupported({ output: plan }) }),
    ).toEqual([{ passed: false, reason: 'an UNSUPPORTED result carries an output' }]);
    expect(
      outcome(source(conversion(refused)), { synthetic: unsupported({ output: undefined }) }),
    ).toEqual([{ passed: true, reason: '' }]);
    // An absent expected output still means "not compared" for a usable result.
    expect(
      outcome(source(conversion({ status: 'PARTIAL', findings })), {
        synthetic: withOutput(plan),
      }),
    ).toEqual([{ passed: true, reason: '' }]);
  });

  test('hand the converter the parsed document and its exact bytes', () => {
    const seen: [unknown, Uint8Array][] = [];
    const spy: Converter = (document, options, source) => {
      seen.push([document, source]);
      return converter(document, options, source);
    };
    expect(
      outcome(source(conversion({ status: 'PARTIAL', findings })), { synthetic: spy }),
    ).toEqual([{ passed: true, reason: '' }]);
    expect(seen).toEqual([[plan, new Uint8Array(readFileSync(join(conformanceDir, PLAN)))]]);
  });

  test('hand a document that is not JSON as undefined, with its bytes', () => {
    const seen: [unknown, string][] = [];
    const spy: Converter = (document, options, source) => {
      seen.push([document, new TextDecoder().decode(source).slice(0, 2)]);
      return converter(document, options, source);
    };
    const c = {
      ...conversion({ status: 'PARTIAL', findings }),
      input: { document: '../README.md' },
    };
    expect(outcome(source(c), { synthetic: spy })).toEqual([{ passed: true, reason: '' }]);
    expect(seen).toEqual([[undefined, '# ']]);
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

describe('export conversion cases', () => {
  const SCHEDULE = 'resolution/resolved-schedule-base.json';
  const plan = readJson(join(conformanceDir, PLAN)) as Record<string, unknown>;
  const reordered = Object.fromEntries(Object.entries(plan).reverse());
  const findings = [{ code: 'ROUNDED', category: 'PRECISION_LOSS' }];
  const exporter = (output: unknown, errors: (d: unknown) => string[] = () => []) => ({
    export: () => ({ status: 'PARTIAL', findings, output }),
    validate: errors,
  });
  const exportCase = (members: object = {}): ManifestCase => ({
    id: 'conversion/export',
    kind: 'conversion',
    input: { document: SCHEDULE, options: { vat: '20' } },
    expect: { status: 'PARTIAL', findings, output: PLAN },
    ...members,
  });
  const judge = (c: ManifestCase, exporters: Record<string, ScheduleExporter> = {}) =>
    runManifest(
      { ...pivot(c), scope: { kind: 'source', source: 'synthetic', direction: 'export' } },
      { baseDir: conformanceDir, implementation: referenceImplementation({}, {}, exporters) },
    ).map(({ passed, reason }) => ({ passed, reason }));

  test('hand the exporter the schedule and options, and pass on an output equal under JCS', () => {
    const seen: unknown[] = [];
    const spy: ScheduleExporter = {
      export: (schedule, options) => {
        seen.push(schedule, options);
        return { status: 'PARTIAL', findings, output: reordered };
      },
      validate: (document, schedule) => {
        seen.push(jcsCanonicalJson(document) === jcsCanonicalJson(plan), schedule);
        return [];
      },
    };
    expect(judge(exportCase(), { synthetic: spy })).toEqual([{ passed: true, reason: '' }]);
    const schedule = readJson(join(conformanceDir, SCHEDULE));
    expect(seen).toEqual([schedule, { vat: '20' }, true, schedule, true, schedule]);
  });

  test('fail on another output, status or finding', () => {
    expect(judge(exportCase(), { synthetic: exporter({ ...plan, name: 'other' }) })).toEqual([
      { passed: false, reason: 'output differs from the expected one' },
    ]);
    const lossless = exportCase({ expect: { status: 'LOSSLESS', findings: [], output: PLAN } });
    expect(judge(lossless, { synthetic: exporter(plan) })).toEqual([
      { passed: false, reason: 'status PARTIAL, expected LOSSLESS' },
    ]);
    const unflagged = exportCase({ expect: { status: 'PARTIAL', findings: [], output: PLAN } });
    expect(judge(unflagged, { synthetic: exporter(plan) })).toEqual([
      { passed: false, reason: 'unexpected findings ROUNDED/PRECISION_LOSS' },
    ]);
  });

  test('fail on an output, or an expected document, the format validator rejects', () => {
    const rejecting = (d: unknown) => (d === reordered ? ['/id is missing'] : []);
    expect(judge(exportCase(), { synthetic: exporter(reordered, rejecting) })).toEqual([
      { passed: false, reason: 'output is not valid: /id is missing' },
    ]);
    const rejectingExpected = (d: unknown) => (d === reordered ? [] : ['/x is wrong']);
    expect(judge(exportCase(), { synthetic: exporter(reordered, rejectingExpected) })).toEqual([
      { passed: false, reason: 'expected output is not valid: /x is wrong' },
    ]);
  });

  test('fail on an input that is not a valid resolved schedule', () => {
    const [notSchedule] = judge(exportCase({ input: { document: PLAN } }), {
      synthetic: exporter(plan),
    });
    expect(notSchedule?.reason).toMatch(/is not a valid resolved-schedule/);
    const broken = exportCase({
      input: { document: 'semantic/resolved-schedule-undeclared-version.json' },
    });
    const [result] = judge(broken, { synthetic: exporter(plan) });
    expect(result?.reason).toMatch(/^input breaks \[ETP-SEM-\d{3}/);
  });

  test('fail on a refused export that carries a document', () => {
    const refusing = (output: unknown): ScheduleExporter => ({
      export: () => ({ status: 'UNSUPPORTED', findings, output }),
      validate: () => [],
    });
    const refused = exportCase({ expect: { status: 'UNSUPPORTED', findings } });
    expect(judge(refused, { synthetic: refusing(plan) })).toEqual([
      { passed: false, reason: 'an UNSUPPORTED result carries an output' },
    ]);
    expect(judge(refused, { synthetic: refusing(undefined) })).toEqual([
      { passed: true, reason: '' },
    ]);
  });

  test('fail without an exporter for the source', () => {
    const c = exportCase();
    expect(judge(c)).toEqual([{ passed: false, reason: 'no exporter is bound to synthetic' }]);
  });
});

describe('round-trip cases', () => {
  const bytes = new Uint8Array(readFileSync(join(conformanceDir, PLAN)));
  const plan = readJson(join(conformanceDir, PLAN)) as Record<string, unknown>;
  const reordered = Object.fromEntries(Object.entries(plan).reverse());
  const lost = [{ code: 'NUMBER_PRECISION_LOST', category: 'PRECISION_LOSS', path: '/x' }];
  const returning =
    (output: unknown, status = 'LOSSLESS', findings: ConversionFindingKey[] = []): RoundTrip =>
    () => ({ status, findings, output });
  const roundTrip = (members: object): ManifestCase => ({
    id: 'round-trip/x',
    kind: 'round-trip',
    input: { document: PLAN },
    via: 'native-bytes',
    ...members,
  });
  const exporting = (c: ManifestCase): ConformanceManifest => ({
    ...pivot(c),
    scope: { kind: 'source', source: 'synthetic', direction: 'export' },
  });
  const judge = (c: ManifestCase, via: Record<string, RoundTrip>, manifest = exporting(c)) =>
    runManifest(manifest, {
      baseDir: conformanceDir,
      implementation: referenceImplementation({}, { synthetic: via }),
    }).map(({ passed, reason, skipped }) => ({ passed, reason, ...(skipped ? { skipped } : {}) }));
  const sameBytes = { status: 'LOSSLESS', findings: [], output: { sameBytesAsInput: true } };
  const pass = [{ passed: true, reason: '' }];

  test('pass on the input bytes given back, and fail on other bytes', () => {
    const c = roundTrip({ expect: sameBytes });
    expect(judge(c, { 'native-bytes': returning(bytes.slice()) })).toEqual(pass);
    expect(judge(c, { 'native-bytes': returning(bytes.slice(1)) })).toEqual([
      { passed: false, reason: 'output bytes differ from the input bytes' },
    ]);
    expect(judge(c, { 'native-bytes': returning(plan) })).toEqual([
      { passed: false, reason: 'output bytes differ from the input bytes' },
    ]);
  });

  test('pass on an output equal to the expected document under JCS', () => {
    const c = roundTrip({
      via: 'native-object',
      expect: { status: 'LOSSLESS', findings: [], output: PLAN },
    });
    expect(judge(c, { 'native-object': returning(reordered) })).toEqual(pass);
    expect(
      judge(c, { 'native-object': returning(new TextEncoder().encode(JSON.stringify(plan))) }),
    ).toEqual(pass);
    expect(judge(c, { 'native-object': returning({ ...plan, name: 'other' }) })).toEqual([
      { passed: false, reason: 'output differs from the expected one' },
    ]);
    expect(judge(c, { 'native-object': returning(undefined) })).toEqual([
      { passed: false, reason: 'no output, expected one' },
    ]);
  });

  test('fail on a precision loss where a lossless round-trip is expected', () => {
    const c = roundTrip({ via: 'native-object', expect: { ...sameBytes, output: PLAN } });
    expect(judge(c, { 'native-object': returning(plan, 'PARTIAL', lost) })).toEqual([
      { passed: false, reason: 'status PARTIAL, expected LOSSLESS' },
    ]);
    const partial = roundTrip({
      via: 'native-object',
      expect: { status: 'PARTIAL', findings: [{ ...lost[0], path: '/y' }], output: PLAN },
    });
    expect(judge(partial, { 'native-object': returning(plan, 'PARTIAL', lost) })).toEqual([
      { passed: false, reason: 'missing findings NUMBER_PRECISION_LOST/PRECISION_LOSS/y' },
    ]);
  });

  test('refuse the same bytes from a parsed input or another path', () => {
    const reason = 'sameBytesAsInput needs via native-bytes and a raw input';
    const object = roundTrip({ input: { document: PLAN, options: { input: 'object' } } });
    const viaObject = roundTrip({ via: 'native-object' });
    const bound = { 'native-bytes': returning(bytes), 'native-object': returning(bytes) };
    expect(judge({ ...object, expect: sameBytes }, bound)).toEqual([{ passed: false, reason }]);
    expect(judge({ ...viaObject, expect: sameBytes }, bound)).toEqual([{ passed: false, reason }]);
  });

  describe('through the pivot (semantic)', () => {
    const SCHEDULE = 'resolution/resolved-schedule-base.json';
    const schedule = readJson(join(conformanceDir, SCHEDULE)) as Record<string, unknown>;
    const period = { fromTariffDay: '2027-01-01', toTariffDay: '2027-01-02' };
    const semantic = (expect: object): ManifestCase =>
      roundTrip({
        via: 'semantic',
        input: { document: PLAN, options: { timeZone: 'Europe/Paris' }, period, exportOptions: {} },
        expect,
      });
    const giving =
      (produced: unknown, output: unknown = plan, status = 'LOSSLESS'): RoundTrip =>
      () => ({ status, findings: [], output, schedule: produced });
    const lossless = { status: 'LOSSLESS', findings: [], schedule: SCHEDULE };

    test('hand over the period and export options, and compare schedule and output', () => {
      const seen: unknown[] = [];
      const spy: RoundTrip = (document, options, source, leg) => {
        seen.push(document, options, source.length, leg);
        return { status: 'LOSSLESS', findings: [], output: reordered, schedule };
      };
      const c = semantic({ ...lossless, output: PLAN });
      expect(judge(c, { semantic: spy })).toEqual(pass);
      const exportOptions = { vatRatePercent: '20' };
      const withOptions = roundTrip({
        ...c,
        input: { ...(c['input'] as object), exportOptions },
      });
      expect(judge(withOptions, { semantic: spy })).toEqual(pass);
      expect(seen).toEqual([
        plan,
        { timeZone: 'Europe/Paris' },
        bytes.length,
        { period, exportOptions: {} },
        plan,
        { timeZone: 'Europe/Paris' },
        bytes.length,
        { period, exportOptions },
      ]);
    });

    test('compare the schedule after normalisation, and fail on another one', () => {
      const [whole] = schedule['intervals'] as Record<string, unknown>[];
      const noon = '2026-08-01T12:00:00+02:00[Europe/Paris]';
      const split = {
        ...schedule,
        intervals: [
          { ...whole, endTime: '12:00', end: noon },
          { ...whole, startTime: '12:00', start: noon },
        ],
      };
      expect(judge(semantic(lossless), { semantic: giving(split) })).toEqual(pass);
      const dearer = { ...split, intervals: [{ ...whole, pricePerKwh: '0.2001' }] };
      expect(judge(semantic(lossless), { semantic: giving(dearer) })).toEqual([
        { passed: false, reason: 'schedule differs from the expected one' },
      ]);
    });

    test('fail on a missing or invalid schedule, another status or another output', () => {
      expect(judge(semantic(lossless), { semantic: giving(undefined) })).toEqual([
        { passed: false, reason: 'no schedule, expected one' },
      ]);
      const [invalid] = judge(semantic(lossless), { semantic: giving({ ...schedule, gaps: 1 }) });
      expect(invalid?.reason).toMatch(/^produced schedule is not a valid resolved-schedule/);
      expect(judge(semantic(lossless), { semantic: giving(schedule, plan, 'PARTIAL') })).toEqual([
        { passed: false, reason: 'status PARTIAL, expected LOSSLESS' },
      ]);
      const c = semantic({ ...lossless, output: PLAN });
      expect(judge(c, { semantic: giving(schedule, { ...plan, name: 'other' }) })).toEqual([
        { passed: false, reason: 'output differs from the expected one' },
      ]);
    });

    test('compare the schedule of a refused export too', () => {
      const refused = { status: 'UNSUPPORTED', findings: [], schedule: SCHEDULE };
      const gapped = { ...schedule, intervals: [], gaps: [] };
      // No emitted document: `giving` would default an undefined output to the plan.
      const refusing =
        (produced: unknown): RoundTrip =>
        () => ({ status: 'UNSUPPORTED', findings: [], schedule: produced });
      expect(judge(semantic(refused), { semantic: refusing(schedule) })).toEqual(pass);
      expect(judge(semantic(refused), { semantic: refusing(gapped) })).toEqual([
        { passed: false, reason: 'schedule differs from the expected one' },
      ]);
    });

    test('fail on a refused round-trip that carries a document', () => {
      const refused = { status: 'UNSUPPORTED', findings: lost, schedule: SCHEDULE };
      const refusing =
        (output: unknown): RoundTrip =>
        () => ({
          status: 'UNSUPPORTED',
          findings: lost,
          output,
          schedule,
        });
      expect(judge(semantic(refused), { semantic: refusing(plan) })).toEqual([
        { passed: false, reason: 'an UNSUPPORTED result carries an output' },
      ]);
      expect(judge(semantic(refused), { semantic: refusing(undefined) })).toEqual(pass);
    });

    test('skip a source without a semantic round-trip', () => {
      expect(judge(semantic(lossless), {})).toEqual([
        { passed: false, skipped: true, reason: 'no semantic round-trip is bound to synthetic' },
      ]);
    });
  });

  test('skip a path the source does not bind, and fail in a pivot manifest', () => {
    const c = roundTrip({ expect: sameBytes });
    expect(judge(c, {})).toEqual([
      { passed: false, skipped: true, reason: 'no native-bytes round-trip is bound to synthetic' },
    ]);
    expect(judge(c, { 'native-bytes': returning(bytes) }, pivot(c))).toEqual([
      { passed: false, reason: 'a round-trip case needs a source manifest' },
    ]);
  });
});
