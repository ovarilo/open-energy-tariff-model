// What `rte:probe` does, apart from argv, the environment and the network:
// the entry point passes them in.
import type { ProviderFailure } from '../src/domain/calendar-observation-provider.ts';
import { isRecord } from '../src/domain/guards.ts';
import { createRteClient } from '../src/integrations/rte/client.ts';
import { parisMidnight, TIME_ZONE } from '../src/integrations/rte/tempo-calendars.ts';
import { RTE_CALENDARS_PATH, RTE_DATA_BASE_URL } from '../src/integrations/rte/tempo-provider.ts';

export interface RteProbeOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => string;
}

const QUOTA_HEADER = /rate|limit|quota|retry-after/i;

/**
 * Asks RTE the questions its user guide leaves open (#41, #42, #45) and
 * returns what it answered, one line each, ready to paste in an issue. Four
 * data requests, repeated only when RTE refuses the token. The lines hold dates, counts, statuses and
 * documented error codes: never a colour, a body or a credential (RTE CGU
 * art. 7.1).
 */
export async function runRteProbe(
  options: RteProbeOptions,
): Promise<{ readonly lines: readonly string[]; readonly exitCode: number }> {
  const endpoint = `${RTE_DATA_BASE_URL}${RTE_CALENDARS_PATH}`;
  // One line per response of the probe under way, in order: a token may come
  // first, and after a 401 the client asks for a new token and tries once more.
  let quotaLines: string[] = [];
  const client = createRteClient({
    ...options,
    // One attempt: a retry would hide the first answer and spend quota.
    retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 },
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const response = await options.fetch(url, init);
      const kind = String(url).startsWith(`${endpoint}?`) ? 'data' : 'token';
      const headers = [...response.headers]
        .filter(([name]) => QUOTA_HEADER.test(name))
        // A value that is not plain numbers is not shown: it could be anything.
        .map(
          ([name, value]) => `${name}=${/^[\d\s,;:.]+$/.test(value) ? value : '(not a number)'}`,
        );
      quotaLines.push(
        `  #42 ${kind} response, HTTP ${response.status}, quota headers: ${headers.join(' ') || 'none'}`,
      );
      return response;
    }) as typeof globalThis.fetch,
  });

  const asked = Temporal.Instant.from(options.now()).toZonedDateTimeISO(TIME_ZONE);
  const day = (offset: number) => asked.toPlainDate().add({ days: offset }).toString();
  const [yesterday, today, tomorrow, dayAfter] = [day(-1), day(0), day(1), day(2)];
  const atSix = (date: string) => {
    const zoned = Temporal.PlainDate.from(date).toZonedDateTime({
      timeZone: TIME_ZONE,
      plainTime: '06:00',
    });
    return `${date}T06:00:00${zoned.offset}`;
  };
  const inUtc = (date: string) => Temporal.Instant.from(parisMidnight(date)).toString();

  const probes = [
    ['#41 yesterday to tomorrow', parisMidnight(yesterday), parisMidnight(dayAfter)],
    ['#41 tomorrow alone', parisMidnight(tomorrow), parisMidnight(dayAfter)],
    ['#45 yesterday, bounds at 06:00', atSix(yesterday), atSix(today)],
    ['#45 yesterday, midnights written in UTC', inUtc(yesterday), inUtc(today)],
  ] as const;

  const lines = [`Asked at ${asked.toString({ smallestUnit: 'second', timeZoneName: 'never' })}`];
  let exitCode = 0;
  for (const [name, start, end] of probes) {
    const query = new URLSearchParams({
      start_date: start,
      end_date: end,
      fallback_status: 'true',
    });
    quotaLines = [];
    const result = await client.getJson(`${endpoint}?${query.toString()}`);
    lines.push(
      `${name}: ${result.ok ? describeBody(result.body) : describeFailure(result.failure)}`,
    );
    lines.push(...quotaLines);
    // A documented refusal is an answer; anything else leaves the question open.
    if (!result.ok && result.failure.code !== 'rejected_request') {
      exitCode = 1;
      break;
    }
  }
  return { lines, exitCode };
}

function describeFailure({ code, status, sourceErrorCode }: ProviderFailure): string {
  return `${code}, HTTP ${status}${sourceErrorCode === undefined ? '' : `, ${sourceErrorCode}`}`;
}

/** The shape of a body: how many calendars, and for each entry its days and its fallback flag. */
function describeBody(body: unknown): string {
  const calendars = isRecord(body) ? body.tempo_like_calendars : undefined;
  if (!Array.isArray(calendars)) return 'accepted, no tempo_like_calendars array';
  const entries = calendars.flatMap((c: unknown) =>
    isRecord(c) && Array.isArray(c.values) ? (c.values as unknown[]) : [],
  );
  const days = entries.map((entry) => {
    if (!isRecord(entry)) return '(not an object)';
    const fallback = 'fallback' in entry ? ` fallback=${flag(entry.fallback)}` : '';
    return `${dateTime(entry.start_date)}/${dateTime(entry.end_date)}${fallback}`;
  });
  return `accepted, ${calendars.length} calendar(s), ${entries.length} day(s)${days
    .map((d) => `\n  ${d}`)
    .join('')}`;
}

// Server text is shown only in the form the guide gives it.
const dateTime = (value: unknown) =>
  typeof value === 'string' && /^[\d:T+Z.-]{10,35}$/.test(value) ? value : '(not a date)';
const flag = (value: unknown) =>
  value === 'true' || value === 'false' ? value : `(${typeof value})`;
