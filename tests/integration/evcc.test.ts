// Runs a real evcc on the rates of the prototype (#190). Skipped unless
// EVCC_BIN names an evcc binary; see docs/research/evcc.md. Every schedule is
// synthetic and in the future: evcc drops the rates of the past.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { evccForecast, evccTariffYaml, type EvccRate } from '../../scripts/evcc/rates.ts';
import type { ResolvedScheduleDocument } from '../../src/index.ts';
import { indexArchive, indexedSchedule } from '../support/evcc-index-archive.ts';
import { dailySchedule, tempoPlan, tempoSchedule } from '../support/evcc-schedules.ts';

const bin = process.env.EVCC_BIN;
const QUARTER = 15 * 60_000;
const ms = (text: string) => Temporal.Instant.from(text).epochMilliseconds;

const listen = (server: Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });

interface RunningEvcc {
  /** What the source answers from now on: rates, or an HTTP error. */
  serve(next: readonly EvccRate[] | 'error'): void;
  /** Answers of the source so far. */
  served(): number;
  /** The rates of evcc's own API, or undefined when it gives none. */
  rates(): Promise<EvccRate[] | undefined>;
}

async function until<T>(read: () => Promise<T | undefined> | T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 150; attempt++) {
    const value = await read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('evcc did not reach the expected state');
}

/** Runs evcc on the rates of `schedule`, fetched every `interval` (an hour by default). */
async function withEvcc<T>(
  schedule: ResolvedScheduleDocument,
  use: (evcc: RunningEvcc) => Promise<T>,
  interval?: string,
): Promise<T> {
  const { data } = evccForecast(schedule);
  if (data === undefined) throw new Error('no rates to serve');
  let answer: readonly EvccRate[] | 'error' = data.rates;
  let served = 0;
  const source = createServer((_, response) => {
    served++;
    response.writeHead(answer === 'error' ? 503 : 200);
    response.end(JSON.stringify(answer));
  });
  const placeholder = createServer();
  const [sourcePort, port] = [await listen(source), await listen(placeholder)];
  await new Promise((resolve) => placeholder.close(resolve));

  const directory = mkdtempSync(join(tmpdir(), 'oetm-evcc-'));
  const config = join(directory, 'evcc.yaml');
  const tariffs = evccTariffYaml(data, `http://127.0.0.1:${sourcePort}/`);
  writeFileSync(
    config,
    `network:\n  port: ${port}\n${tariffs}${interval === undefined ? '' : `    interval: ${interval}\n`}`,
  );
  const evcc = spawn(
    bin!,
    [
      '--config',
      config,
      '--database',
      join(directory, 'evcc.db'),
      '--disable-auth',
      '--disable-eebus',
      '--disable-ocpp',
      '--disable-semp',
    ],
    { cwd: directory, env: { ...process.env, NO_PROXY: '127.0.0.1' }, stdio: 'ignore' },
  );
  const exited = new Promise((resolve) => evcc.once('exit', resolve));
  const rates = async () => {
    if (evcc.exitCode !== null) throw new Error(`evcc exited with ${evcc.exitCode}`);
    const response = await fetch(`http://127.0.0.1:${port}/api/tariff/${data.usage}`).catch(
      () => undefined,
    );
    if (!response?.ok) return undefined;
    return ((await response.json()) as { rates: EvccRate[] }).rates;
  };
  try {
    await until(rates);
    return await use({ serve: (next) => void (answer = next), served: () => served, rates });
  } finally {
    evcc.kill('SIGKILL');
    await exited;
    source.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

/** The rates evcc holds after reading those of `schedule`. */
const ratesInEvcc = (schedule: ResolvedScheduleDocument) =>
  withEvcc(schedule, ({ rates }) => until(rates));

/** Waits until evcc holds exactly the prices of `schedule`. */
const reaches = (rates: RunningEvcc['rates'], schedule: ResolvedScheduleDocument) =>
  until(async () => {
    const held = await rates();
    if (held === undefined) return undefined;
    const same = JSON.stringify(slotsOf(held)) === JSON.stringify(expectedSlots(schedule));
    return same ? true : undefined;
  });

/** One price per quarter of an hour of the schedule, as evcc rounds it. */
function expectedSlots({ intervals }: ResolvedScheduleDocument): [number, number][] {
  return intervals.flatMap(({ start, end, pricePerKwh }) => {
    const slots = (ms(end) - ms(start)) / QUARTER;
    return Array.from({ length: slots }, (_, i): [number, number] => [
      ms(start) + i * QUARTER,
      // Half away from zero, like evcc.
      (Math.sign(Number(pricePerKwh)) * Math.round(Math.abs(Number(pricePerKwh)) * 1e6)) / 1e6,
    ]);
  });
}

const slotsOf = (rates: readonly EvccRate[]) =>
  rates.map(({ start, value }): [number, number] => [ms(start), value]);

const paris = Temporal.Now.zonedDateTimeISO('Europe/Paris');
const transition = paris.getTimeZoneTransition('next')!;
const transitions = [transition, transition.getTimeZoneTransition('next')!];
const nextWeek = paris.toPlainDate().add({ days: 7 }).toString();

describe.skipIf(!bin)('evcc reads the rates of a resolved schedule', () => {
  test.each(transitions.map((at) => [at.toPlainDate().toString(), at.offset] as const))(
    'Tempo over the clock change of %s (to %s), with a price change the next day',
    async (date) => {
      const day = Temporal.PlainDate.from(date);
      const plan = tempoPlan(day.add({ days: 1 }).toString());
      const from = day.subtract({ days: 1 }).toString();
      const schedule = tempoSchedule(plan, from, ['WHITE', 'RED', 'BLUE']);
      const expected = expectedSlots(schedule);

      expect([4 * 71, 4 * 73]).toContain(expected.length);
      expect(slotsOf(await ratesInEvcc(schedule))).toEqual(expected);
    },
    30_000,
  );

  test('negative, zero and long feed-in prices', async () => {
    const schedule = dailySchedule(
      nextWeek,
      ['00:00', '06:00', '12:15', '24:00'],
      ['-0.0512344', '0', '0.1234567'],
      { dimension: 'FEED_IN_ENERGY' },
    );

    expect(slotsOf(await ratesInEvcc(schedule))).toEqual(expectedSlots(schedule));
  }, 30_000);

  test('no rate from the first unknown day on', async () => {
    const schedule = tempoSchedule(tempoPlan('2026-08-01'), nextWeek, ['RED', null, 'BLUE']);
    const rates = await ratesInEvcc(schedule);

    expect(rates).toHaveLength(96);
    expect(ms(rates.at(-1)!.end)).toBe(ms(schedule.gaps[0]!.start));
  }, 30_000);

  test('prices next to a rounding midpoint, as the report states them', async () => {
    const schedule = dailySchedule(
      nextWeek,
      ['00:00', '12:00', '24:00'],
      ['0.100001499999999999', '-0.100001499999999999'],
    );

    const values = (await ratesInEvcc(schedule)).map(({ value }) => value);
    expect([...new Set(values)]).toEqual([0.100002, -0.100002]);
  }, 30_000);

  // The limit of the go decision: a failed refresh withdraws nothing by itself.
  test('a failed refresh keeps the last rates, and a later answer corrects or withdraws them', async () => {
    const spans = ['00:00', '12:00', '24:00'];
    const first = dailySchedule(nextWeek, spans, ['0.1', '0.2']);
    const corrected = dailySchedule(nextWeek, spans, ['0.1', '0.3']);
    const shortened = dailySchedule(nextWeek, ['00:00', '12:00'], ['0.1']);
    await withEvcc(
      first,
      async ({ serve, served, rates }) => {
        serve('error');
        const before = served();
        await until(() => (served() > before ? true : undefined));
        expect(slotsOf((await rates())!)).toEqual(expectedSlots(first));
        // Two intervals without an answer: the API gives the rates no more.
        await until(async () => ((await rates()) === undefined ? true : undefined));

        serve(evccForecast(corrected).data!.rates);
        await reaches(rates, corrected);
        serve(evccForecast(shortened).data!.rates);
        await reaches(rates, shortened);
      },
      '3s',
    );
  }, 90_000);

  test.each(transitions.map((at) => at.toPlainDate().toString()))(
    'index prices over the clock change of %s, as they are published and corrected',
    async (day) => {
      const archive = indexArchive(day, paris.toInstant().toString());
      const at = (instant: string) => indexedSchedule(archive, archive.snapshots, instant);
      const servedOf = (schedule: ResolvedScheduleDocument): ResolvedScheduleDocument => {
        const end = ms(schedule.gaps[0]?.start ?? schedule.period.end);
        return { ...schedule, intervals: schedule.intervals.filter((i) => ms(i.start) < end) };
      };

      await withEvcc(
        at(archive.forecast),
        async ({ serve, rates }) => {
          await reaches(rates, servedOf(at(archive.forecast)));
          for (const instant of [archive.incomplete, archive.corrected, archive.forecast]) {
            serve(evccForecast(at(instant)).data!.rates);
            await reaches(rates, servedOf(at(instant)));
          }
        },
        '3s',
      );
      expect(at(archive.corrected).gaps).toEqual([]);
    },
    60_000,
  );
});
