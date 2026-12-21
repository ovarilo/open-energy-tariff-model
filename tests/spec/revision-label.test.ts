// Revision label of the Open Energy Tariff Model 0.1 (ADR 0003, RFC Section 10.3):
// the RFC status table, the `Current revision:` line of spec/README.md and the
// `$comment` of every 0.1 JSON Schema name the same `MAJOR.MINOR.0-alpha.N`
// label, whose `MAJOR.MINOR` is the `specVersion` documents carry. A revision
// is pinned by its git tag, so these files only have to agree with each other.
import { describe, expect, test } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SPEC_VERSION } from '../../src/index.ts';
import { jsonFilesIn, readJson, repositoryRoot } from '../support/fixtures.ts';

const LABEL = /\b\d+\.\d+\.\d+-alpha\.\d+\b/g;
const LABEL_SHAPE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.0-alpha\.[1-9]\d*$/;

const read = (...path: string[]) => readFileSync(join(repositoryRoot, ...path), 'utf8');

/** Every distinct concrete label in `text`, such as `0.1.0-alpha.1`. */
const labelsIn = (text: string) => [...new Set(text.match(LABEL) ?? [])];

const rfc = read('spec', 'open-energy-tariff-model-0.1.md');
const revisionRow = rfc.split('\n').find((line) => /^\|\s*Revision\s*\|/.test(line)) ?? '';
const rfcLabels = labelsIn(revisionRow);

const schemaLabels = jsonFilesIn(join(repositoryRoot, 'spec', 'schemas', '0.1'))
  .filter((path) => path.endsWith('.schema.json'))
  .map((path) => {
    const comment = (readJson(path) as { $comment?: unknown }).$comment;
    return [basename(path), typeof comment === 'string' ? labelsIn(comment) : []] as const;
  });

describe('OETM 0.1 revision label', () => {
  test('the RFC status table names exactly one revision label', () => {
    expect(rfcLabels).toHaveLength(1);
  });

  const label = rfcLabels[0] ?? '<none>';

  test('has the shape MAJOR.MINOR.0-alpha.N and MAJOR.MINOR is specVersion', () => {
    expect(label).toMatch(LABEL_SHAPE);
    expect(label.split('.').slice(0, 2).join('.')).toBe(SPEC_VERSION);
  });

  test('spec/README.md names the same label on its single current-revision line', () => {
    // Other labels may appear elsewhere in the README (past revisions, tags).
    const currentLines = read('spec', 'README.md')
      .split('\n')
      .filter((line) => line.startsWith('Current revision:'));
    expect(currentLines).toHaveLength(1);
    expect(labelsIn(currentLines[0] ?? '')).toEqual([label]);
  });

  test('every 0.1 JSON Schema names the same label in its $comment', () => {
    expect(schemaLabels.length).toBeGreaterThan(0);
    expect(schemaLabels.filter(([, labels]) => labels.join() !== label)).toEqual([]);
  });
});
