// Content identity: RFC 8785 (JSON Canonicalization Scheme) serialisation and
// the version and plan hashes of the Energy Tariff Pivot 0.1 (§10.1). The
// vectors are the RFC's own published examples. canonicalJson, the refresh
// canonical form, is pinned separately: its output must not change.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  canonicalJson,
  contentHash,
  jcsCanonicalJson,
  planContentHash,
  versionContentHash,
} from '../../src/domain/identity.ts';
import * as entry from '../../src/index.ts';
import type { TariffPlan } from '../../src/index.ts';
import { repositoryRoot } from '../support/fixtures.ts';

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

// Built from code points, so the source holds no escape sequence.
const BACKSLASH = String.fromCharCode(0x5c);
const escape = (hex: string) => `${BACKSLASH}u${hex}`;
const loneSurrogate = String.fromCharCode(0xdead);

// RFC 8785 §3.2.2: the input sample, as JSON text.
const rfcSampleText = [
  '{',
  '  "numbers": [333333333.33333329, 1E30, 4.50,',
  '              2e-3, 0.000000000000000000000000001],',
  `  "string": "${escape('20ac')}$${escape('000F')}${escape('000a')}A'${escape('0042')}` +
    `${escape('0022')}${escape('005c')}${BACKSLASH}${BACKSLASH}${BACKSLASH}"${BACKSLASH}/",`,
  '  "literals": [null, true, false]',
  '}',
].join('\n');
const rfcSample: unknown = JSON.parse(rfcSampleText);

// RFC 8785 §3.2.3: its canonical form (line wrap removed).
const rfcSampleCanonical =
  '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],' +
  `"string":"${String.fromCodePoint(0x20ac)}$${escape('000f')}${BACKSLASH}nA'B${BACKSLASH}"` +
  `${BACKSLASH}${BACKSLASH}${BACKSLASH}${BACKSLASH}${BACKSLASH}"/"}`;

/** A double from its IEEE 754 bits, as RFC 8785 Appendix B lists them. */
function fromIeee754(hex: string): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, BigInt(`0x${hex}`));
  return view.getFloat64(0);
}

describe('jcsCanonicalJson (RFC 8785)', () => {
  test('serialises the §3.2.2 sample as §3.2.3 shows', () => {
    expect(jcsCanonicalJson(rfcSample)).toBe(rfcSampleCanonical);
  });

  test('yields the §3.2.4 UTF-8 bytes', () => {
    const bytes = [
      '7b 22 6c 69 74 65 72 61 6c 73 22 3a 5b 6e 75 6c 6c 2c 74 72',
      '75 65 2c 66 61 6c 73 65 5d 2c 22 6e 75 6d 62 65 72 73 22 3a',
      '5b 33 33 33 33 33 33 33 33 33 2e 33 33 33 33 33 33 33 2c 31',
      '65 2b 33 30 2c 34 2e 35 2c 30 2e 30 30 32 2c 31 65 2d 32 37',
      '5d 2c 22 73 74 72 69 6e 67 22 3a 22 e2 82 ac 24 5c 75 30 30',
      '30 66 5c 6e 41 27 42 5c 22 5c 5c 5c 5c 5c 22 2f 22 7d',
    ]
      .join(' ')
      .replaceAll(' ', '');
    expect(Buffer.from(jcsCanonicalJson(rfcSample), 'utf8').toString('hex')).toBe(bytes);
  });

  test('sorts property names by UTF-16 code units (§3.2.3 test data)', () => {
    const euro = String.fromCodePoint(0x20ac);
    const carriageReturn = String.fromCodePoint(0x0d);
    const dalet = String.fromCodePoint(0xfb33);
    const grinning = String.fromCodePoint(0x1f600);
    const control = String.fromCodePoint(0x80);
    const oUmlaut = String.fromCodePoint(0xf6);
    // In the RFC's input order.
    const data: Record<string, string> = {
      [euro]: 'Euro Sign',
      [carriageReturn]: 'Carriage Return',
      '1': 'One',
      [dalet]: 'Hebrew Letter Dalet With Dagesh',
      [grinning]: 'Emoji: Grinning Face',
      [control]: 'Control',
      [oUmlaut]: 'Latin Small Letter O With Diaeresis',
    };
    // The order the RFC expects; the emoji's high surrogate sorts below U+FB33.
    // Object iteration would put the integer-like key "1" first; the
    // canonical text must not.
    const sorted = [carriageReturn, '1', control, oUmlaut, euro, grinning, dalet];
    const members = sorted.map((key) => `${JSON.stringify(key)}:${JSON.stringify(data[key])}`);
    expect(jcsCanonicalJson(data)).toBe(`{${members.join(',')}}`);
  });

  test('sorts integer-like property names as strings, at every depth', () => {
    expect(jcsCanonicalJson({ '10': 1, '9': 2, a: 3 })).toBe('{"10":1,"9":2,"a":3}');
    expect(jcsCanonicalJson({ '9': 'a', '10': 'b', '-1': 'c' })).toBe(
      '{"-1":"c","10":"b","9":"a"}',
    );
    expect(jcsCanonicalJson({ z: [{ '2': true, '12': null }], b: { '100': {}, '20': [] } })).toBe(
      '{"b":{"100":{},"20":[]},"z":[{"12":null,"2":true}]}',
    );
  });

  test('serialises -0 as 0 and drops undefined members', () => {
    expect(jcsCanonicalJson({ b: -0, a: undefined, c: [0] })).toBe('{"b":0,"c":[0]}');
  });

  test.each([
    ['0000000000000000', '0'],
    ['8000000000000000', '0'],
    ['0000000000000001', '5e-324'],
    ['8000000000000001', '-5e-324'],
    ['7fefffffffffffff', '1.7976931348623157e+308'],
    ['ffefffffffffffff', '-1.7976931348623157e+308'],
    ['4340000000000000', '9007199254740992'],
    ['c340000000000000', '-9007199254740992'],
    ['4430000000000000', '295147905179352830000'],
    ['44b52d02c7e14af5', '9.999999999999997e+22'],
    ['44b52d02c7e14af6', '1e+23'],
    ['44b52d02c7e14af7', '1.0000000000000001e+23'],
    ['444b1ae4d6e2ef4e', '999999999999999700000'],
    ['444b1ae4d6e2ef4f', '999999999999999900000'],
    ['444b1ae4d6e2ef50', '1e+21'],
    ['3eb0c6f7a0b5ed8c', '9.999999999999997e-7'],
    ['3eb0c6f7a0b5ed8d', '0.000001'],
    ['41b3de4355555553', '333333333.3333332'],
    ['41b3de4355555554', '333333333.33333325'],
    ['41b3de4355555555', '333333333.3333333'],
    ['41b3de4355555556', '333333333.3333334'],
    ['41b3de4355555557', '333333333.33333343'],
    ['becbf647612f3696', '-0.0000033333333333333333'],
    ['43143ff3c1cb0959', '1424953923781206.2'],
  ])('serialises the Appendix B number %s as %s', (bits, expected) => {
    expect(jcsCanonicalJson([fromIeee754(bits)])).toBe(`[${expected}]`);
  });
});

// Both canonical forms share the same input checks (assertPlainJson).
describe.each([
  ['jcsCanonicalJson', jcsCanonicalJson],
  ['canonicalJson', canonicalJson],
])('%s refuses what JSON cannot hold', (_name, canonicalise) => {
  test.each([
    ['NaN (Appendix B 7fffffffffffffff)', fromIeee754('7fffffffffffffff')],
    ['Infinity (Appendix B 7ff0000000000000)', fromIeee754('7ff0000000000000')],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('refuses the non-finite number %s (§3.2.2.3)', (_label, value) => {
    expect(() => canonicalise({ price: value })).toThrow(RangeError);
    expect(() => canonicalise({ price: value })).toThrow(/finite/);
  });

  test('refuses a lone surrogate, in a value or a property name (§3.2.2.2)', () => {
    expect(() => canonicalise({ value: loneSurrogate })).toThrow(/surrogate/);
    expect(() => canonicalise({ [loneSurrogate]: 'x' })).toThrow(/surrogate/);
  });

  class Price {
    readonly amount = '0.1';
  }

  test.each([
    ['undefined', undefined],
    ['undefined in an array', [1, undefined]],
    // eslint-disable-next-line no-sparse-arrays -- the hole is the case under test
    ['a sparse array', [1, , 2]],
    ['a function', { f: () => 1 }],
    ['a symbol', { s: Symbol('s') }],
    ['a bigint', { n: 1n }],
    ['a Date', { at: new Date(0) }],
    ['a Map', { m: new Map() }],
    ['a Set', [new Set()]],
    ['a class instance', { price: new Price() }],
    ['a Temporal value', { day: Temporal.PlainDate.from('2026-01-01') }],
  ])('refuses %s instead of serialising it lossily', (_label, value) => {
    expect(() => canonicalise(value)).toThrow(TypeError);
  });

  test('accepts plain objects without a prototype', () => {
    const value = Object.assign(Object.create(null) as object, { b: 1, a: 'x' });
    expect(canonicalise(value)).toBe('{"a":"x","b":1}');
  });
});

describe('canonicalJson (refresh canonical form)', () => {
  test('places array-index keys first in numeric order, unlike RFC 8785', () => {
    // Pinned: refresh hashes (subscriptions keyed by kVA) depend on it.
    expect(canonicalJson({ '10': 1, '9': 2, a: 3 })).toBe('{"9":2,"10":1,"a":3}');
    expect(jcsCanonicalJson({ '10': 1, '9': 2, a: 3 })).toBe('{"10":1,"9":2,"a":3}');
  });

  test('matches RFC 8785 when no member name is an array index', () => {
    expect(canonicalJson(rfcSample)).toBe(jcsCanonicalJson(rfcSample));
  });
});

describe('pivot content identity (§10.1)', () => {
  const plan = JSON.parse(
    readFileSync(
      join(
        repositoryRoot,
        'spec',
        'examples',
        '0.1',
        'tariff-plan.gladys-synthetic-peak-off-peak-6kva.json',
      ),
      'utf8',
    ),
  ) as TariffPlan;
  const version = plan.versions[0]!;

  test('a version is the lowercase hex SHA-256 of its RFC 8785 JSON', () => {
    expect(versionContentHash(version)).toBe(sha256(jcsCanonicalJson(version)));
    expect(versionContentHash(version)).toMatch(/^[0-9a-f]{64}$/);
  });

  test('member order does not change the identity, any member does', () => {
    const reordered = Object.fromEntries(Object.entries(version).reverse()) as typeof version;
    expect(versionContentHash(reordered)).toBe(versionContentHash(version));
    expect(versionContentHash({ ...version, id: `${version.id}-copy` })).not.toBe(
      versionContentHash(version),
    );
  });

  test('a version with an integer-like member name is hashed per RFC 8785', () => {
    const extended = { ...version, x: { '10': 'b', '9': 'a' } } as typeof version;
    expect(versionContentHash(extended)).toBe(sha256(jcsCanonicalJson(extended)));
    expect(versionContentHash(extended)).not.toBe(sha256(canonicalJson(extended)));
  });

  test('a plan revision is the hash of the whole plan document', () => {
    expect(planContentHash(plan)).toBe(sha256(jcsCanonicalJson(plan)));
    expect(planContentHash(plan)).toMatch(/^[0-9a-f]{64}$/);
    expect(planContentHash(plan)).not.toBe(versionContentHash(version));
  });

  test('the package entry exposes the content identity', () => {
    expect(entry.versionContentHash).toBe(versionContentHash);
    expect(entry.planContentHash).toBe(planContentHash);
    expect(entry.canonicalJson).toBe(canonicalJson);
    expect(entry.contentHash).toBe(contentHash);
  });

  test('contentHash keeps its hex form', () => {
    expect(contentHash({ b: 1, a: 2 })).toBe(sha256('{"a":2,"b":1}'));
  });
});
