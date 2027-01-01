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
import { dailySchedule, tempoPlan, tempoSchedule } from '../support/evcc-schedules.ts';

const bin = process.env.EVCC_BIN;
const QUARTER = 15 * 60_000;
const ms = (text: string) => Temporal.Instant.from(text).epochMilliseconds;

const listen = (server: Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });

/** The rates evcc holds after reading those of `schedule`, from its own API. */
async function ratesInEvcc(schedule: ResolvedScheduleDocument): Promise<EvccRate[]> {
  const { data } = evccForecast(schedule);
  if (data === undefined) throw new Error('no rates to serve');
  const source = createServer((_, response) => response.end(JSON.stringify(data.rates)));
  const placeholder = createServer();
  const [sourcePort, port] = [await listen(source), await listen(placeholder)];
  await new Promise((resolve) => placeholder.close(resolve));

  const directory = mkdtempSync(join(tmpdir(), 'oetm-evcc-'));
  const config = join(directory, 'evcc.yaml');
  writeFileSync(
    config,
    `network:\n  port: ${port}\n${evccTariffYaml(data, `http://127.0.0.1:${sourcePort}/`)}`,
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
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      const answer = await fetch(`http://127.0.0.1:${port}/api/tariff/${data.usage}`).catch(
        () => undefined,
      );
      if (answer?.ok) return ((await answer.json()) as { rates: EvccRate[] }).rates;
      if (evcc.exitCode !== null) throw new Error(`evcc exited with ${evcc.exitCode}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('evcc did not publish the tariff');
  } finally {
    evcc.kill('SIGKILL');
    await exited;
    source.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

/** One price per quarter of an hour of the schedule, as evcc rounds it. */
function expectedSlots({ intervals }: ResolvedScheduleDocument): [number, number][] {
  return intervals.flatMap(({ start, end, pricePerKwh }) => {
    const slots = (ms(end) - ms(start)) / QUARTER;
    return Array.from({ length: slots }, (_, i): [number, number] => [
      ms(start) + i * QUARTER,
      Math.round(Number(pricePerKwh) * 1e6) / 1e6,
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
});
