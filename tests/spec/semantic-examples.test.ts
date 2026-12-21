// The worked examples of the Open Energy Tariff Model 0.1 (spec/examples/0.1) are
// semantically valid: alone in their slot, and combined where they belong
// together (the contract with its plan, the Tempo snapshot with the Tempo plan).
import { describe, expect, test } from 'vite-plus/test';
import { basename, join } from 'node:path';
import { type PivotDocumentKind, validatePivotSemantics } from '../../src/index.ts';
import { exampleDir, jsonFilesIn, readJson } from '../support/fixtures.ts';
import { consumer, schemaValid, SLOT_OF } from '../validation/pivot-semantic-fixtures.ts';

const example = (name: string) => {
  const kind = name.split('.')[0] as PivotDocumentKind;
  return {
    slot: SLOT_OF[kind],
    document: schemaValid(kind, readJson(join(exampleDir, name))),
  };
};

const names = jsonFilesIn(exampleDir).map((path) => basename(path));

describe('pivot v0.1 examples, semantically', () => {
  test.each(names)('%s alone yields no finding', (name) => {
    const { slot, document } = example(name);
    expect(validatePivotSemantics({ [slot]: document }, consumer)).toEqual([]);
  });

  test.each([
    [
      'contract.gladys-synthetic-peak-off-peak-6kva.json',
      'tariff-plan.gladys-synthetic-peak-off-peak-6kva.json',
    ],
    [
      'calendar-observation-snapshot.synthetic-fr-tempo-version-change-2026-08.json',
      'tariff-plan.gladys-synthetic-tempo-6kva.json',
    ],
  ])('%s with %s yields no finding', (first, second) => {
    const input = Object.fromEntries(
      [first, second].map((name) => {
        const { slot, document } = example(name);
        return [slot, document];
      }),
    );
    expect(validatePivotSemantics(input, consumer)).toEqual([]);
  });
});
