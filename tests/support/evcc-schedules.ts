import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { calendarFixtureSnapshot } from '../../scripts/calendar-fixture.ts';
import { resolvePlan, type ResolvedScheduleDocument, type TariffPlan } from '../../src/index.ts';
import { repositoryRoot } from './fixtures.ts';

const TIME_ZONE = 'Europe/Paris';

/** The synthetic Tempo plan of the examples, whose prices last change on `changesOn`. */
export function tempoPlan(changesOn: string): TariffPlan {
  const plan = JSON.parse(
    readFileSync(
      join(repositoryRoot, 'spec/examples/0.1/tariff-plan.gladys-synthetic-tempo-6kva.json'),
      'utf8',
    ),
  ) as TariffPlan;
  const [before, after] = plan.versions;
  return {
    ...plan,
    versions: [
      { ...before!, effective: { ...before!.effective, to: changesOn } },
      { ...after!, effective: { from: changesOn } },
    ],
  };
}

/** The plan resolved over the tariff days of `colours` from `from`; `null` is a day not observed. */
export function tempoSchedule(
  plan: TariffPlan,
  from: string,
  colours: readonly (string | null)[],
): ResolvedScheduleDocument {
  const first = Temporal.PlainDate.from(from);
  const day = (offset: number) => first.add({ days: offset }).toString();
  const { data, warnings } = resolvePlan({
    plan,
    observations: [
      calendarFixtureSnapshot(
        {
          calendar: 'FR_TEMPO',
          timeZone: TIME_ZONE,
          days: Object.fromEntries(
            colours.flatMap((colour, i) => (colour === null ? [] : [[day(i), colour]])),
          ),
          provenance: { sourceId: 'synthetic-evcc', licence: 'CC0-1.0' },
        },
        { retrievedAt: '2026-12-01T00:00:00Z' },
      ),
    ],
    period: { fromTariffDay: from, toTariffDay: day(colours.length) },
  });
  if (data === undefined) throw new Error(warnings.join('\n'));
  return data;
}

/** A schedule of one local day cut at `times`, one price per span. */
export function dailySchedule(
  date: string,
  times: readonly string[],
  prices: readonly string[],
  members: Partial<ResolvedScheduleDocument> = {},
): ResolvedScheduleDocument {
  const at = (time: string) =>
    time === '24:00'
      ? Temporal.PlainDate.from(date).add({ days: 1 }).toZonedDateTime(TIME_ZONE).toString()
      : Temporal.PlainDate.from(date)
          .toZonedDateTime({ timeZone: TIME_ZONE, plainTime: time })
          .toString();
  return {
    specVersion: '0.1',
    tariffId: 'synthetic-daily',
    currency: 'EUR',
    timeZone: TIME_ZONE,
    priceBasis: 'TAX_INCLUDED',
    period: { start: at(times[0]!), end: at(times.at(-1)!) },
    intervals: prices.map((price, i) => ({
      date,
      startTime: times[i]!,
      endTime: times[i + 1]!,
      start: at(times[i]!),
      end: at(times[i + 1]!),
      pricePerKwh: price,
      versionId: 'synthetic-daily@1',
      contributions: [{ groupId: 'energy', elementId: `e${i}`, price }],
    })),
    versionIds: ['synthetic-daily@1'],
    subscriptions: [],
    gaps: [],
    ...members,
  };
}
