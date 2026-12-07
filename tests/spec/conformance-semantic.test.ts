// Semantic conformance of the Energy Tariff Pivot v0.1: every `semantic`
// case of the manifest names schema-valid documents whose semantic
// validation reports exactly the expected rule codes.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PIVOT_DOCUMENT_KINDS,
  type PivotDocumentKind,
  type PivotSemanticInput,
  SEMANTIC_RULE_CODES,
  validatePivotDocument,
  validatePivotSemantics,
} from '../../src/index.ts';

const conformanceDir = join(import.meta.dirname, '..', '..', 'spec', 'conformance', '0.1');

interface SemanticCase {
  readonly id: string;
  readonly kind: 'semantic';
  readonly documents: Partial<Record<PivotDocumentKind, string>>;
  readonly consumer?: { readonly implementedExtensions?: readonly string[] };
  readonly expect: { readonly codes: readonly string[] };
}

/** Rules no case can show: see spec/conformance/README.md. */
const RULES_WITHOUT_CASE = ['ETP-SEM-001', 'ETP-SEM-021'];

const SLOT_OF: Readonly<Record<PivotDocumentKind, keyof PivotSemanticInput>> = {
  'tariff-plan': 'plan',
  contract: 'contract',
  'calendar-observation-snapshot': 'snapshot',
  'resolved-schedule': 'schedule',
  'conversion-report': 'report',
};

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly { readonly kind: string }[];
};
const semanticCases = manifest.cases.filter((c): c is SemanticCase => c.kind === 'semantic');

describe('pivot v0.1 semantic conformance manifest', () => {
  test('names only known document kinds, at most one of each', () => {
    for (const c of semanticCases) {
      const kinds = Object.keys(c.documents);
      expect(kinds.length).toBeGreaterThan(0);
      for (const kind of kinds) expect(PIVOT_DOCUMENT_KINDS).toContain(kind);
    }
  });

  test('references every semantic case file, and only existing ones', () => {
    const referenced = new Set(semanticCases.flatMap((c) => Object.values(c.documents)));
    for (const document of referenced)
      expect(existsSync(join(conformanceDir, document)), document).toBe(true);
    const onDisk = readdirSync(join(conformanceDir, 'semantic'))
      .filter((name) => name.endsWith('.json'))
      .map((name) => `semantic/${name}`);
    for (const document of onDisk) expect(referenced, document).toContain(document);
  });

  test('shows every rule but those without a case, and has a valid control', () => {
    const shown = new Set(semanticCases.flatMap((c) => c.expect.codes));
    expect([...shown].sort()).toEqual(
      SEMANTIC_RULE_CODES.filter((code) => !RULES_WITHOUT_CASE.includes(code)),
    );
    expect(semanticCases.some((c) => c.expect.codes.length === 0)).toBe(true);
  });

  test.each(semanticCases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const input: Record<string, unknown> = {};
    for (const [kind, document] of Object.entries(c.documents) as [PivotDocumentKind, string][]) {
      const result = validatePivotDocument(kind, readJson(join(conformanceDir, document)));
      expect(result, `${document} is schema-valid`).toMatchObject({ ok: true });
      if (result.ok) input[SLOT_OF[kind]] = result.value;
    }
    const findings = validatePivotSemantics(input as PivotSemanticInput, {
      implementedSpecVersion: '0.1',
      implementedExtensions: c.consumer?.implementedExtensions ?? [],
    });
    const codes = [...new Set(findings.map((f) => f.code))].sort();
    expect(codes, JSON.stringify(findings)).toEqual([...c.expect.codes].sort());
  });
});
