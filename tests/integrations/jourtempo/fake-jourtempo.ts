// Synthetic Jour Tempo responses for tests (CC0): the shape follows
// https://jourtempo.fr/api/, every date, colour, ETag and timestamp is invented.

import { scriptedFetch } from '../../support/fake-fetch.ts';

export type FakeStep = Response | Error | 'hang';

/** Fake Jour Tempo fetch answering each call with the next step; the last step repeats. */
export function jourTempoFake(steps: readonly FakeStep[]) {
  return scriptedFetch(steps);
}

interface Day {
  readonly date: string;
  readonly code: string;
  readonly libelle: string;
}

export interface FakeTempoBody {
  readonly api: string;
  readonly attribution: string;
  readonly collecte_le: string;
  readonly perime_apres: string | undefined;
  readonly aujourdhui: Day;
  readonly demain: Day;
  readonly calendrier: Readonly<Record<string, string>>;
}

/** A `tempo.json` body before tomorrow's announcement (`demain` is `inconnu`). */
export function tempoDocument(overrides: Partial<FakeTempoBody> = {}): FakeTempoBody {
  return {
    api: 'v1',
    attribution: 'Synthetic test data',
    collecte_le: '2027-01-14T10:47:00+01:00',
    perime_apres: '2027-01-15T12:00:00+01:00',
    aujourdhui: { date: '2027-01-14', code: 'blanc', libelle: 'Blanc' },
    demain: { date: '2027-01-15', code: 'inconnu', libelle: 'Pas encore annoncée' },
    calendrier: { '2027-01-12': 'bleu', '2027-01-13': 'rouge', '2027-01-14': 'blanc' },
    ...overrides,
  };
}

export function tempoResponse(body: unknown, etag: string): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ETag: etag },
  });
}

/** A `tempo-historique.csv` body: the strict header, then one `date,couleur,saison` row per line. */
export function historyCsv(rows: readonly (readonly [string, string, string])[]): string {
  return ['date,couleur,saison', ...rows.map((row) => row.join(','))].join('\n') + '\n';
}

export function csvResponse(text: string, etag: string, lastModified?: string): Response {
  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      ETag: etag,
      ...(lastModified === undefined ? {} : { 'Last-Modified': lastModified }),
    },
  });
}
