import { isRecord } from '../../domain/guards.ts';
import { parseLocalDate } from '../../domain/tariff-day-range.ts';
import type { LocalDate } from '../../domain/pivot-common.ts';

export { isRecord } from '../../domain/guards.ts';

/** A Tempo colour as the Tempo calendar values name it; `undefined` stands for Jour Tempo's `inconnu`. */
export type TempoValue = 'BLUE' | 'WHITE' | 'RED' | undefined;

const CODES: Readonly<Record<string, TempoValue>> = {
  bleu: 'BLUE',
  blanc: 'WHITE',
  rouge: 'RED',
  inconnu: undefined,
};

/** A strictly validated `tempo.json` body. */
export interface TempoDocument {
  /** `collecte_le`: when Jour Tempo collected the colours, ISO 8601 with offset. */
  readonly collectedAt: string;
  /** `perime_apres`: after this instant the document is no longer current. */
  readonly expiresAt: string;
  /** First day `calendrier` covers: the current season start. */
  readonly firstDay: LocalDate;
  /** Every day the document states, `undefined` for `inconnu`. */
  readonly days: ReadonlyMap<LocalDate, TempoValue>;
}

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/**
 * Validates a `tempo.json` body. Any unexpected code, invalid date, or
 * disagreement between `aujourdhui`, `demain` and `calendrier` rejects the
 * whole document: a partial reading could hide a corrupted colour.
 */
export function parseTempoDocument(body: unknown): ParseResult<TempoDocument> {
  const fail = (message: string): ParseResult<TempoDocument> => ({ ok: false, message });
  if (!isRecord(body)) return fail('tempo.json is not a JSON object.');
  if (body.api !== 'v1') return fail(`unsupported api version ${JSON.stringify(body.api)}.`);
  const collectedAt = instantString(body.collecte_le);
  if (collectedAt === undefined) return fail('collecte_le is not an ISO 8601 instant with offset.');
  const expiresAt = instantString(body.perime_apres);
  if (expiresAt === undefined) return fail('perime_apres is not an ISO 8601 instant with offset.');
  if (Temporal.Instant.compare(expiresAt, collectedAt) <= 0) {
    return fail(`perime_apres ${expiresAt} is not after collecte_le ${collectedAt}.`);
  }

  const today = announcedDay(body.aujourdhui);
  const tomorrow = announcedDay(body.demain);
  if (today === undefined) return fail('aujourdhui has no valid date and code.');
  if (tomorrow === undefined) return fail('demain has no valid date and code.');
  if (!today.date.add({ days: 1 }).equals(tomorrow.date)) {
    return fail(`demain ${tomorrow.date} does not follow aujourdhui ${today.date}.`);
  }

  if (!isRecord(body.calendrier)) return fail('calendrier is not an object.');
  const days = new Map<LocalDate, TempoValue>();
  for (const [key, code] of Object.entries(body.calendrier)) {
    const date = parseLocalDate(key);
    if (date === undefined) return fail(`calendrier key ${JSON.stringify(key)} is not a date.`);
    if (Temporal.PlainDate.compare(date, tomorrow.date) > 0) {
      return fail(`calendrier holds ${key}, after demain ${tomorrow.date}.`);
    }
    if (typeof code !== 'string' || !Object.hasOwn(CODES, code)) {
      return fail(`unexpected code ${JSON.stringify(code)} for ${key}.`);
    }
    days.set(key, CODES[code]);
  }

  for (const announced of [today, tomorrow]) {
    const key = announced.date.toString();
    const listed = days.has(key) ? days.get(key) : undefined;
    if (announced.value !== listed) {
      return fail(
        `${key} is ${announced.code} but calendrier says ${String(listed ?? 'nothing')}.`,
      );
    }
    days.set(key, announced.value);
  }

  const firstDay = [...days.keys()].sort()[0]!;
  return { ok: true, value: { collectedAt, expiresAt, firstDay, days } };
}

function announcedDay(
  value: unknown,
): { date: Temporal.PlainDate; code: string; value: TempoValue } | undefined {
  if (!isRecord(value) || typeof value.date !== 'string' || typeof value.code !== 'string') {
    return undefined;
  }
  const date = parseLocalDate(value.date);
  if (date === undefined || !Object.hasOwn(CODES, value.code)) return undefined;
  return { date, code: value.code, value: CODES[value.code] };
}

/** `value` itself when it is a string that parses as an ISO 8601 instant. */
export function instantString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    Temporal.Instant.from(value);
    return value;
  } catch {
    return undefined;
  }
}

const HISTORY_HEADER = 'date,couleur,saison';

/**
 * Validates a `tempo-historique.csv` body (`date,couleur,saison`). The header
 * must match exactly; any unexpected code, invalid date, season that does not
 * contain its date (seasons run from 1 September to 31 August), malformed or
 * blank row, or two rows giving one day different codes rejects the whole
 * file. Identical duplicate rows collapse into one day.
 */
export function parseTempoHistory(text: string): ParseResult<ReadonlyMap<LocalDate, TempoValue>> {
  const fail = (message: string): ParseResult<ReadonlyMap<LocalDate, TempoValue>> => ({
    ok: false,
    message,
  });
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines.at(-1) === '') lines.pop();
  if (lines[0] !== HISTORY_HEADER) {
    return fail(`tempo-historique.csv header is ${JSON.stringify(lines[0] ?? '')}.`);
  }

  const days = new Map<LocalDate, TempoValue>();
  for (const [index, line] of lines.entries()) {
    if (index === 0) continue;
    const where = `tempo-historique.csv line ${index + 1}`;
    const fields = line.split(',');
    if (fields.length !== 3) return fail(`${where} does not have 3 columns.`);
    const [key, code, season] = fields as [string, string, string];
    const date = parseLocalDate(key);
    if (date === undefined) return fail(`${where}: ${JSON.stringify(key)} is not a date.`);
    if (!Object.hasOwn(CODES, code))
      return fail(`${where}: unexpected code ${JSON.stringify(code)}.`);
    const startYear = date.month >= 9 ? date.year : date.year - 1;
    if (season !== `${startYear}-${startYear + 1}`) {
      return fail(`${where}: season ${JSON.stringify(season)} does not contain ${key}.`);
    }
    const value = CODES[code];
    if (days.has(key) && days.get(key) !== value) {
      return fail(`${where}: ${key} is listed with two different codes.`);
    }
    days.set(key, value);
  }
  return { ok: true, value: days };
}
