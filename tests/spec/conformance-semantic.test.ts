// Semantic conformance of the Open Energy Tariff Model v0.1: every `semantic`
// case of the manifest names schema-valid documents whose semantic
// validation reports exactly the expected rule codes.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runCase } from '../../scripts/conformance/runner.ts';
import {
  PIVOT_DOCUMENT_KINDS,
  type PivotDocumentKind,
  SEMANTIC_RULE_CODES,
} from '../../src/index.ts';
import { pivotContext } from '../support/conformance.ts';
import { conformanceDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

interface SemanticCase {
  readonly id: string;
  readonly kind: 'semantic';
  readonly documents: Partial<Record<PivotDocumentKind, string>>;
  readonly consumer?: { readonly implementedExtensions?: readonly string[] };
  readonly expect: { readonly codes: readonly string[] };
}

/** Rules no case can show: see spec/conformance/README.md. */
const RULES_WITHOUT_CASE = [
  'ETP-SEM-001',
  'ETP-SEM-021',
  'ETP-SEM-026',
  'ETP-SEM-033',
  'ETP-SEM-034',
  'ETP-SEM-035',
  'ETP-SEM-045',
  'ETP-SEM-060',
  'ETP-SEM-061',
  'ETP-SEM-062',
  'ETP-SEM-063',
  'ETP-SEM-064',
  'ETP-SEM-065',
  'ETP-SEM-066',
  'ETP-SEM-072',
  'ETP-SEM-073',
  'ETP-SEM-074',
  'ETP-SEM-077',
  'ETP-SEM-079',
];

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly { readonly kind: string }[];
};
const semanticCases = manifest.cases.filter((c): c is SemanticCase => c.kind === 'semantic');

describe('pivot v0.1 semantic conformance manifest', () => {
  test('names only known document kinds', () => {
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
    const onDisk = jsonFilesIn(join(conformanceDir, 'semantic')).map((path) =>
      relative(conformanceDir, path),
    );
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
    // Portable judgement: schema-valid documents, the set of rule codes.
    const judged = runCase(c, pivotContext);
    expect(judged.passed, judged.reason).toBe(true);
  });
});
