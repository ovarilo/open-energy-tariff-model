import { Decimal } from 'decimal.js';
import { lossless, unsupported, type ConversionResult } from '../../domain/conversion.ts';
import type {
  CalendarDependency,
  DecimalString,
  EnergyCharge,
  FixedCharge,
  LocalDate,
  Provenance,
  TariffComponent,
  TariffDefinition,
  TariffVersion,
  TimeWindow,
} from '../../domain/tariff.ts';

/**
 * Importer for the Gladys Assistant energy-contracts `contracts.json` (v1)
 * format: `{ "<key>": { "<kVA>": [row, …] } }`.
 */

export const GLADYS_V1_FORMAT = 'gladys-energy-contracts/v1';

export interface GladysImportOptions {
  /** When the file was retrieved, ISO date or date-time. */
  readonly retrievedAt?: string;
  /** Where the file was retrieved from. */
  readonly uri?: string;
}

const ROW_FIELDS = [
  'contract',
  'price_type',
  'currency',
  'start_date',
  'end_date',
  'price',
  'hour_slots',
  'day_type',
] as const;

interface GladysRow {
  readonly contract: string;
  readonly price_type: 'consumption' | 'subscription';
  readonly currency: 'euro';
  readonly start_date: LocalDate;
  /** Inclusive; `null` when open-ended. */
  readonly end_date: LocalDate | null;
  /** EUR x 10 000. */
  readonly price: number;
  readonly hour_slots: string | null;
  readonly day_type: string | null;
}

type ContractType = 'base' | 'peak-off-peak' | 'edf-tempo';

const TEMPO_CALENDAR = 'FR_TEMPO';
const TEMPO_COLOURS: Readonly<Record<string, string>> = {
  blue: 'BLUE',
  white: 'WHITE',
  red: 'RED',
};
const OFF_PEAK_PLACEHOLDER = 'TO_REPLACE_OFF_PEAK';
const PEAK_PLACEHOLDER = 'TO_REPLACE_PEAK';
const SLOTS_PER_DAY = 48;

const SUBSCRIPTION_NOTE =
  'Gladys derives this monthly amount from the annual CRE price divided by 12 and rounds it ' +
  'to 0.0001 EUR; the annual price is not recoverable.';

/** Input the importer cannot represent; caught and reported, never thrown to the caller. */
class UnsupportedInput extends Error {}

function fail(message: string): never {
  throw new UnsupportedInput(message);
}

/**
 * Imports one contract key at one subscribed power from a Gladys v1 file.
 * Never throws: malformed or unknown input yields an `UNSUPPORTED` result.
 */
export function importGladysContract(
  file: unknown,
  key: string,
  kva: string,
  options: GladysImportOptions = {},
): ConversionResult<TariffDefinition> {
  try {
    return importOrFail(file, key, kva, options);
  } catch (error) {
    if (error instanceof UnsupportedInput) return unsupported([error.message]);
    throw error;
  }
}

function importOrFail(
  file: unknown,
  key: string,
  kva: string,
  options: GladysImportOptions,
): ConversionResult<TariffDefinition> {
  if (!/^\d+(\.\d+)?$/.test(kva)) fail(`Subscribed power "${kva}" is not a number of kVA.`);
  const rows = rowsOf(file, key, kva).map((row, index) => parseRow(row, `${key}/${kva}[${index}]`));
  const contract = contractTypeOf(rows, key);

  const versions = groupByRange(rows)
    .map((group) => toVersion(group, contract, key, kva))
    .sort((a, b) => a.effective.from.localeCompare(b.effective.from));
  assertNoOverlap(versions, key);

  const warnings = [
    `Gladys key "${key}" names a catalogue entry, not a supplier or an offer; the supplier is ` +
      'left unset.',
  ];
  if (contract === 'peak-off-peak') {
    warnings.push(
      `Peak and off-peak hours of "${key}" depend on the delivery point; supply them with ` +
        'ContractParameters.offPeakWindows.',
    );
  }

  return lossless<TariffDefinition>(
    {
      id: `${key}/${kva}kVA`,
      offer: key,
      currency: 'EUR',
      timeZone: 'Europe/Paris',
      priceBasis: 'TAX_INCLUDED',
      calendarDependencies: contract === 'edf-tempo' ? [tempoDependency()] : [],
      versions,
      provenance: provenance(key, options),
    },
    warnings,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rowsOf(file: unknown, key: string, kva: string): readonly unknown[] {
  if (!isRecord(file)) fail('The Gladys v1 file is not a JSON object.');
  const byPower = file[key];
  if (!isRecord(byPower)) fail(`Contract key "${key}" is missing from the Gladys v1 file.`);
  const rows = byPower[kva];
  if (rows === undefined) fail(`Subscribed power "${kva}" kVA is missing for "${key}".`);
  if (!Array.isArray(rows)) fail(`Rows of "${key}" at ${kva} kVA are not an array.`);
  if (rows.length === 0) fail(`"${key}" has no rows at ${kva} kVA.`);
  return rows;
}

function parseRow(value: unknown, where: string): GladysRow {
  if (!isRecord(value)) fail(`Row ${where} is not an object.`);
  const fields = Object.keys(value).sort();
  if (fields.join() !== [...ROW_FIELDS].sort().join()) {
    fail(`Row ${where} must have exactly the fields ${ROW_FIELDS.join(', ')}.`);
  }
  const { contract, price_type, currency, start_date, end_date, price, hour_slots, day_type } =
    value;
  if (typeof contract !== 'string') fail(`Row ${where}: contract is not a string.`);
  if (price_type !== 'consumption' && price_type !== 'subscription') {
    fail(`Row ${where}: unknown price_type ${JSON.stringify(price_type)}.`);
  }
  if (currency !== 'euro') fail(`Row ${where}: unsupported currency ${JSON.stringify(currency)}.`);
  const start = localDate(start_date, `${where}.start_date`);
  const end = end_date === null ? null : localDate(end_date, `${where}.end_date`);
  if (end !== null && Temporal.PlainDate.compare(end, start) < 0) {
    fail(`Row ${where}: end_date ${end} is before start_date ${start}.`);
  }
  if (typeof price !== 'number' || !Number.isSafeInteger(price) || price < 0) {
    fail(`Row ${where}: price ${JSON.stringify(price)} is not a non-negative integer.`);
  }
  if (hour_slots !== null && typeof hour_slots !== 'string') {
    fail(`Row ${where}: hour_slots is neither null nor a string.`);
  }
  if (day_type !== null && typeof day_type !== 'string') {
    fail(`Row ${where}: day_type is neither null nor a string.`);
  }
  return {
    contract,
    price_type,
    currency,
    start_date: start,
    end_date: end,
    price,
    hour_slots,
    day_type,
  };
}

function localDate(value: unknown, where: string): LocalDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(`${where} ${JSON.stringify(value)} is not a YYYY-MM-DD date.`);
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    fail(`${where} ${value} is not a calendar date.`);
  }
}

function contractTypeOf(rows: readonly GladysRow[], key: string): ContractType {
  const types = [...new Set(rows.map((row) => row.contract))];
  if (types.length !== 1) fail(`"${key}" mixes contract types: ${types.join(', ')}.`);
  const [type] = types;
  if (type !== 'base' && type !== 'peak-off-peak' && type !== 'edf-tempo') {
    fail(`Unknown Gladys contract type "${type}" in "${key}".`);
  }
  return type;
}

/** Rows sharing a (start_date, end_date) pair form one version, in input order. */
function groupByRange(rows: readonly GladysRow[]): GladysRow[][] {
  const groups = new Map<string, GladysRow[]>();
  for (const row of rows) {
    const rangeKey = `${row.start_date}/${row.end_date ?? ''}`;
    const group = groups.get(rangeKey) ?? [];
    group.push(row);
    groups.set(rangeKey, group);
  }
  return [...groups.values()];
}

function toVersion(
  rows: readonly GladysRow[],
  contract: ContractType,
  key: string,
  kva: string,
): TariffVersion {
  const [first] = rows;
  if (first === undefined) fail(`"${key}" has an empty version.`);
  const from = first.start_date;
  const where = `"${key}" version ${from}`;
  // Gladys end_date is inclusive; the IR range is half-open.
  const to = first.end_date === null ? undefined : nextDay(first.end_date);

  const consumption = rows.filter((row) => row.price_type === 'consumption');
  const subscriptions = rows.filter((row) => row.price_type === 'subscription');
  if (subscriptions.length > 1) fail(`${where} has more than one subscription row.`);
  for (const row of subscriptions) {
    if (row.hour_slots !== null || row.day_type !== null) {
      fail(`${where}: a subscription row carries hour_slots or day_type.`);
    }
  }

  const components: TariffComponent[] = [
    ...energyCharges(consumption, contract, where),
    ...subscriptions.map(fixedCharge),
  ];
  return {
    id: `${key}/${kva}kVA@${from}`,
    effective: to === undefined ? { from } : { from, to },
    subscribedPowerKva: kva,
    components,
  };
}

function nextDay(date: LocalDate): LocalDate {
  return Temporal.PlainDate.from(date).add({ days: 1 }).toString();
}

function energyCharges(
  rows: readonly GladysRow[],
  contract: ContractType,
  where: string,
): EnergyCharge[] {
  if (rows.length === 0) fail(`${where} has no consumption price.`);
  switch (contract) {
    case 'base':
      return baseCharges(rows, where);
    case 'peak-off-peak':
      return peakOffPeakCharges(rows, where);
    case 'edf-tempo':
      return tempoCharges(rows, where);
  }
}

function baseCharges(rows: readonly GladysRow[], where: string): EnergyCharge[] {
  const [row, ...others] = rows;
  if (row === undefined || others.length > 0) fail(`${where} has more than one BASE price.`);
  if (row.hour_slots !== null || row.day_type !== null) {
    fail(`${where}: a BASE row carries hour_slots or day_type.`);
  }
  return [
    { kind: 'ENERGY', id: 'energy', pricePerKwh: decimalPrice(row.price), applicability: {} },
  ];
}

function peakOffPeakCharges(rows: readonly GladysRow[], where: string): EnergyCharge[] {
  const placeholders = rows.map((row) => row.hour_slots);
  if (
    rows.length !== 2 ||
    !placeholders.includes(OFF_PEAK_PLACEHOLDER) ||
    !placeholders.includes(PEAK_PLACEHOLDER)
  ) {
    fail(`${where} needs one ${OFF_PEAK_PLACEHOLDER} and one ${PEAK_PLACEHOLDER} row.`);
  }
  return rows.map((row) => {
    if (row.day_type !== null) fail(`${where}: a peak-off-peak row carries a day_type.`);
    const offPeak = row.hour_slots === OFF_PEAK_PLACEHOLDER;
    return {
      kind: 'ENERGY',
      id: offPeak ? 'energy-off-peak' : 'energy-peak',
      pricePerKwh: decimalPrice(row.price),
      applicability: { contractTimeBand: offPeak ? 'OFF_PEAK' : 'PEAK' },
    };
  });
}

function tempoCharges(rows: readonly GladysRow[], where: string): EnergyCharge[] {
  const byColour = new Map<string, { row: GladysRow; slots: number[] }[]>();
  for (const row of rows) {
    const colour = row.day_type === null ? undefined : TEMPO_COLOURS[row.day_type];
    if (colour === undefined)
      fail(`${where}: unknown Tempo day_type ${JSON.stringify(row.day_type)}.`);
    const entries = byColour.get(colour) ?? [];
    entries.push({ row, slots: parseSlots(row.hour_slots, where) });
    byColour.set(colour, entries);
  }

  const charges = new Map<GladysRow, EnergyCharge>();
  for (const [colour, entries] of byColour) {
    const used = new Set<number>();
    for (const slot of entries.flatMap((entry) => entry.slots)) {
      if (used.has(slot)) fail(`${where}: ${colour} prices overlap at slot ${slotLabel(slot)}.`);
      used.add(slot);
    }
    // Gladys tells the bands apart by size: the row with fewer slots is off-peak.
    const [offPeak, peak, ...others] = [...entries].sort((a, b) => a.slots.length - b.slots.length);
    if (
      offPeak === undefined ||
      peak === undefined ||
      others.length > 0 ||
      offPeak.slots.length === peak.slots.length
    ) {
      fail(`${where}: ${colour} needs one off-peak and one longer peak row.`);
    }
    for (const [entry, band] of [
      [offPeak, 'off-peak'],
      [peak, 'peak'],
    ] as const) {
      charges.set(entry.row, {
        kind: 'ENERGY',
        id: `energy-${colour.toLowerCase()}-${band}`,
        pricePerKwh: decimalPrice(entry.row.price),
        applicability: {
          calendarValue: { calendar: TEMPO_CALENDAR, value: colour },
          timeWindows: mergeSlots(entry.slots),
        },
      });
    }
  }
  return rows.map((row) => charges.get(row)).filter((charge) => charge !== undefined);
}

/** Parses a comma list of 30-minute slot labels (`"22:00,22:30"`) into sorted slot indices. */
function parseSlots(hourSlots: string | null, where: string): number[] {
  if (hourSlots === null || hourSlots === OFF_PEAK_PLACEHOLDER || hourSlots === PEAK_PLACEHOLDER) {
    fail(`${where}: a Tempo row needs an explicit list of hour slots.`);
  }
  const slots = hourSlots.split(',').map((label) => {
    const match = /^([01]\d|2[0-3]):(00|30)$/.exec(label.trim());
    if (match === null) fail(`${where}: invalid hour slot ${JSON.stringify(label)}.`);
    return Number(match[1]) * 2 + (match[2] === '30' ? 1 : 0);
  });
  if (new Set(slots).size !== slots.length) fail(`${where}: duplicated hour slot.`);
  return slots.sort((a, b) => a - b);
}

/** Merges sorted slot indices into contiguous half-open windows. */
function mergeSlots(slots: readonly number[]): TimeWindow[] {
  const windows: { start: number; end: number }[] = [];
  for (const slot of slots) {
    const last = windows.at(-1);
    if (last !== undefined && last.end === slot) last.end = slot + 1;
    else windows.push({ start: slot, end: slot + 1 });
  }
  return windows.map(({ start, end }) => ({ start: slotLabel(start), end: slotLabel(end) }));
}

function slotLabel(slot: number): string {
  if (slot === SLOTS_PER_DAY) return '24:00';
  const hours = String(Math.floor(slot / 2)).padStart(2, '0');
  return `${hours}:${slot % 2 === 0 ? '00' : '30'}`;
}

/** Gladys prices are integers in units of 0.0001 EUR. */
function decimalPrice(price: number): DecimalString {
  return new Decimal(price).dividedBy(10_000).toFixed(4);
}

function fixedCharge(row: GladysRow): FixedCharge {
  return {
    kind: 'FIXED',
    id: 'subscription',
    amount: decimalPrice(row.price),
    period: 'MONTH',
    notes: [SUBSCRIPTION_NOTE],
  };
}

function assertNoOverlap(versions: readonly TariffVersion[], key: string): void {
  versions.forEach((version, index) => {
    const next = versions[index + 1];
    if (next === undefined) return;
    const end = version.effective.to;
    if (end === undefined || Temporal.PlainDate.compare(end, next.effective.from) > 0) {
      fail(`Versions of "${key}" overlap: ${version.id} and ${next.id}.`);
    }
  });
}

function tempoDependency(): CalendarDependency {
  return {
    calendar: TEMPO_CALENDAR,
    dayStartsAt: '06:00',
    values: Object.values(TEMPO_COLOURS),
  };
}

function provenance(key: string, options: GladysImportOptions): Provenance {
  return {
    format: GLADYS_V1_FORMAT,
    sourceId: key,
    ...(options.uri === undefined ? {} : { uri: options.uri }),
    ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
    licence: 'NOASSERTION',
    notes: [
      'The Gladys v1 format carries no time zone; Gladys hard-codes Europe/Paris.',
      'Gladys keeps only tax-included (TTC) prices, as integers in units of 0.0001 EUR.',
      'The energy-contracts repository declares no licence for its data; reuse rights follow ' +
        'the upstream source (CRE for the EDF keys).',
    ],
  };
}
