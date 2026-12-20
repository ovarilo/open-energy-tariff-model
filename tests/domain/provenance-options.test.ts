import { describe, expect, test } from 'vite-plus/test';
import { provenanceOptionViolation } from '../../src/domain/provenance-options.ts';

describe('provenanceOptionViolation', () => {
  test('accepts absent options and values the schema accepts', () => {
    expect(provenanceOptionViolation({})).toBeUndefined();
    expect(
      provenanceOptionViolation({
        licence: 'CC-BY-4.0',
        retrievedAt: '2026-11-30T08:00:00.5+01:00',
        uri: 'https://example.test/a%20b?x=1#y',
      }),
    ).toBeUndefined();
  });

  test.each([
    [{ licence: 42 }, 'INVALID_LICENCE_OPTION', 'LICENSING'],
    [{ licence: 'NONE' }, 'INVALID_LICENCE_OPTION', 'LICENSING'],
    [{ retrievedAt: '2026-11-30' }, 'INVALID_RETRIEVED_AT_OPTION', 'MISSING_DATA'],
    [{ retrievedAt: '2026-11-30t08:00:00z' }, 'INVALID_RETRIEVED_AT_OPTION', 'MISSING_DATA'],
    [{ retrievedAt: '2026-11-31T08:00:00Z' }, 'INVALID_RETRIEVED_AT_OPTION', 'MISSING_DATA'],
    [{ uri: 'https://exämple.test/' }, 'INVALID_URI_OPTION', 'MISSING_DATA'],
    [{ uri: 'https://example.test/%zz' }, 'INVALID_URI_OPTION', 'MISSING_DATA'],
  ])('refuses %j', (options, code, category) => {
    expect(provenanceOptionViolation(options)).toMatchObject({ code, category });
  });
});
