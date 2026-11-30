// Checks the layout of the verbatim CRE excerpts. Their prices are checked
// against the real CRE files by tests/integration/cre-source.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import { parseCreCsv } from './support/cre-source.ts';
import { fixturePath } from './support/fixtures.ts';

const readCre = (file: string) => parseCreCsv(readFileSync(fixturePath('sources', 'cre', file)));

describe('CRE excerpts', () => {
  test.each(['Option_Base', 'Option_HPHC', 'Option_Tempo'])(
    '%s keeps the CRE CSV layout (CRLF, semicolons, 6 kVA rows of 2026)',
    (option) => {
      const bytes = readFileSync(
        fixturePath('sources', 'cre', `${option}.6kva-2026.csv`),
        'latin1',
      );
      expect(bytes.split('\r\n')).toHaveLength(4);
      const rows = readCre(`${option}.6kva-2026.csv`);
      expect(rows.map((row) => [row['DATE_DEBUT'], row['DATE_FIN'], row['P_SOUSCRITE']])).toEqual([
        ['01/02/2026', '31/07/2026', '6'],
        ['01/08/2026', '', '6'],
      ]);
    },
  );
});
