import { Decimal } from 'decimal.js';
import type { Contract } from '../../domain/contract.ts';
import type { ConversionFinding, FindingCategory } from '../../domain/conversion-report.ts';
import {
  lossless,
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import {
  LICENCE_NOT_STATED,
  SPEC_VERSION,
  type DecimalString,
  type LocalDate,
  type TariffPlanProvenance,
  type TimeWindow,
} from '../../domain/pivot-common.ts';
import type {
  CalendarReference,
  ComponentGroup,
  TariffElement,
  TariffPlan,
  TariffPlanVersion,
} from '../../domain/tariff-plan.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';

/**
 * Importer for the Gladys Assistant energy-contracts `contracts.json` (v1)
 * format: `{ "<key>": { "<kVA>": [row, …] } }`.
 */

/** A Gladys contract key at one subscribed power, as Energy Tariff Pivot 0.1 documents. */
export interface GladysImport {
  readonly plan: TariffPlan;
  /** The subscribed power the plan was imported at. */
  readonly contract: Contract;
}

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
  'Gladys derives each monthly subscription amount from the annual CRE price divided by 12 ' +
  'and rounds it to 0.0001 EUR; the annual price is not recoverable.';

/**
 * Input the importer cannot represent, with its finding; caught and reported,
 * never thrown to the caller.
 */
class UnsupportedInput extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

/** Fields whose value is malformed are not carried: `UNMAPPED_FIELD`. */
const MALFORMED = ['MALFORMED_FIELD', 'UNMAPPED_FIELD'] as const;
/** Rows laid out in a way the importer does not model. */
const ROW_LAYOUT = ['UNSUPPORTED_ROW_LAYOUT', 'UNSUPPORTED_FEATURE'] as const;
/** The file, or a power's rows, is not shaped as a Gladys v1 file. */
const NOT_A_FILE = ['NOT_A_GLADYS_V1_FILE', 'UNSUPPORTED_FEATURE'] as const;
/** A row is not an object with exactly the Gladys v1 fields. */
const MALFORMED_ROW = ['MALFORMED_ROW', 'UNSUPPORTED_FEATURE'] as const;

function fail([code, category]: readonly [string, FindingCategory], detail: string): never {
  throw new UnsupportedInput({ code, category, detail });
}

/**
 * Imports one contract key at one subscribed power from a Gladys v1 file.
 * Never throws: malformed or unknown input yields an `UNSUPPORTED` result.
 * Every warning is classified (`classifiedWarnings`).
 */
export function importGladysContract(
  file: unknown,
  key: string,
  kva: string,
  options: GladysImportOptions = {},
): ConversionResult<GladysImport> {
  try {
    return importOrFail(file, key, kva, options);
  } catch (error) {
    if (error instanceof UnsupportedInput) {
      return withClassifiedWarnings<GladysImport>(unsupported, [error.finding]);
    }
    throw error;
  }
}

function importOrFail(
  file: unknown,
  key: string,
  kva: string,
  options: GladysImportOptions,
): ConversionResult<GladysImport> {
  if (!/^\d+(\.\d+)?$/.test(kva)) {
    fail(
      ['INVALID_SUBSCRIBED_POWER', 'MISSING_DATA'],
      `Subscribed power "${kva}" is not a number of kVA.`,
    );
  }
  const rows = rowsOf(file, key, kva).map((row, index) => parseRow(row, `${key}/${kva}[${index}]`));
  const contract = contractTypeOf(rows, key);

  const versions = groupByRange(rows)
    .map((group) => toVersion(group, contract, key, kva))
    .sort((a, b) => a.effective.from.localeCompare(b.effective.from));
  assertNoOverlap(versions, key);

  // Both are readings of the source, not losses: the import stays LOSSLESS.
  const warnings: ConversionFinding[] = [
    {
      code: 'KEY_IS_NOT_A_SUPPLIER',
      category: 'ASSUMPTION',
      path: jsonPointer(key),
      detail:
        `Gladys key "${key}" names a catalogue entry, not a supplier or an offer; the supplier ` +
        'is left unset.',
    },
  ];
  if (contract === 'peak-off-peak') {
    warnings.push({
      code: 'CONTRACT_TIME_BANDS',
      category: 'ASSUMPTION',
      path: jsonPointer(key, kva),
      detail:
        `Peak and off-peak hours of "${key}" depend on the delivery point; supply them with ` +
        'Contract.parameters.offPeakWindows.',
    });
  }

  const id = `${key}/${kva}kVA`;
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    name: key,
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: contract === 'edf-tempo' ? [tempoReference()] : [],
    versions,
    provenance: provenance(key, options, versions),
  };
  const subscribed: Contract = {
    specVersion: SPEC_VERSION,
    tariffPlanId: id,
    parameters: { subscribedPowerKva: kva },
  };
  return withClassifiedWarnings(
    (details) => lossless({ plan, contract: subscribed }, details),
    warnings,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rowsOf(file: unknown, key: string, kva: string): readonly unknown[] {
  if (!isRecord(file)) fail(NOT_A_FILE, 'The Gladys v1 file is not a JSON object.');
  const byPower = file[key];
  if (!isRecord(byPower)) {
    fail(
      ['MISSING_CONTRACT_KEY', 'MISSING_DATA'],
      `Contract key "${key}" is missing from the Gladys v1 file.`,
    );
  }
  const rows = byPower[kva];
  if (rows === undefined) {
    fail(
      ['MISSING_SUBSCRIBED_POWER', 'MISSING_DATA'],
      `Subscribed power "${kva}" kVA is missing for "${key}".`,
    );
  }
  if (!Array.isArray(rows)) fail(NOT_A_FILE, `Rows of "${key}" at ${kva} kVA are not an array.`);
  if (rows.length === 0) fail(['NO_ROWS', 'MISSING_DATA'], `"${key}" has no rows at ${kva} kVA.`);
  return rows;
}

function parseRow(value: unknown, where: string): GladysRow {
  if (!isRecord(value)) fail(MALFORMED_ROW, `Row ${where} is not an object.`);
  const fields = Object.keys(value).sort();
  if (fields.join() !== [...ROW_FIELDS].sort().join()) {
    fail(MALFORMED_ROW, `Row ${where} must have exactly the fields ${ROW_FIELDS.join(', ')}.`);
  }
  const { contract, price_type, currency, start_date, end_date, price, hour_slots, day_type } =
    value;
  if (typeof contract !== 'string') fail(MALFORMED, `Row ${where}: contract is not a string.`);
  if (price_type !== 'consumption' && price_type !== 'subscription') {
    fail(
      ['UNKNOWN_PRICE_TYPE', 'UNSUPPORTED_FEATURE'],
      `Row ${where}: unknown price_type ${JSON.stringify(price_type)}.`,
    );
  }
  if (currency !== 'euro') {
    fail(
      ['UNSUPPORTED_CURRENCY', 'UNSUPPORTED_FEATURE'],
      `Row ${where}: unsupported currency ${JSON.stringify(currency)}.`,
    );
  }
  const start = localDate(start_date, `${where}.start_date`);
  const end = end_date === null ? null : localDate(end_date, `${where}.end_date`);
  if (end !== null && Temporal.PlainDate.compare(end, start) < 0) {
    fail(MALFORMED, `Row ${where}: end_date ${end} is before start_date ${start}.`);
  }
  if (typeof price !== 'number' || !Number.isSafeInteger(price) || price < 0) {
    fail(MALFORMED, `Row ${where}: price ${JSON.stringify(price)} is not a non-negative integer.`);
  }
  if (hour_slots !== null && typeof hour_slots !== 'string') {
    fail(MALFORMED, `Row ${where}: hour_slots is neither null nor a string.`);
  }
  if (day_type !== null && typeof day_type !== 'string') {
    fail(MALFORMED, `Row ${where}: day_type is neither null nor a string.`);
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
    fail(MALFORMED, `${where} ${JSON.stringify(value)} is not a YYYY-MM-DD date.`);
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    fail(MALFORMED, `${where} ${value} is not a calendar date.`);
  }
}

function contractTypeOf(rows: readonly GladysRow[], key: string): ContractType {
  const types = [...new Set(rows.map((row) => row.contract))];
  if (types.length !== 1) {
    fail(
      ['MIXED_CONTRACT_TYPES', 'UNSUPPORTED_FEATURE'],
      `"${key}" mixes contract types: ${types.join(', ')}.`,
    );
  }
  const [type] = types;
  if (type !== 'base' && type !== 'peak-off-peak' && type !== 'edf-tempo') {
    fail(
      ['UNKNOWN_CONTRACT_TYPE', 'UNSUPPORTED_FEATURE'],
      `Unknown Gladys contract type "${type}" in "${key}".`,
    );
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

/**
 * One version: an `EXCLUSIVE` group `energy-group` of energy elements, and an
 * `EXCLUSIVE` group `subscription-group` holding the subscription, if any.
 */
function toVersion(
  rows: readonly GladysRow[],
  contract: ContractType,
  key: string,
  kva: string,
): TariffPlanVersion {
  const [first] = rows;
  if (first === undefined) fail(['NO_ROWS', 'MISSING_DATA'], `"${key}" has an empty version.`);
  const from = first.start_date;
  const where = `"${key}" version ${from}`;
  // Gladys end_date is inclusive; the plan's effective range is half-open.
  const to = first.end_date === null ? undefined : nextDay(first.end_date);

  const consumption = rows.filter((row) => row.price_type === 'consumption');
  const subscriptions = rows.filter((row) => row.price_type === 'subscription');
  if (subscriptions.length > 1) fail(ROW_LAYOUT, `${where} has more than one subscription row.`);
  for (const row of subscriptions) {
    if (row.hour_slots !== null || row.day_type !== null) {
      fail(ROW_LAYOUT, `${where}: a subscription row carries hour_slots or day_type.`);
    }
  }

  const groups: ComponentGroup[] = [
    {
      id: 'energy-group',
      composition: 'EXCLUSIVE',
      elements: energyElements(consumption, contract, where),
    },
    ...(subscriptions.length === 0
      ? []
      : [
          {
            id: 'subscription-group',
            composition: 'EXCLUSIVE' as const,
            elements: subscriptions.map(subscriptionElement),
          },
        ]),
  ];
  return {
    id: `${key}/${kva}kVA@${from}`,
    effective: to === undefined ? { from } : { from, to },
    parameters: { subscribedPowerKva: kva },
    componentGroups: groups,
  };
}

function nextDay(date: LocalDate): LocalDate {
  return Temporal.PlainDate.from(date).add({ days: 1 }).toString();
}

function energyElements(
  rows: readonly GladysRow[],
  contract: ContractType,
  where: string,
): TariffElement[] {
  if (rows.length === 0) {
    fail(['MISSING_ENERGY_PRICE', 'MISSING_DATA'], `${where} has no consumption price.`);
  }
  switch (contract) {
    case 'base':
      return baseElements(rows, where);
    case 'peak-off-peak':
      return peakOffPeakElements(rows, where);
    case 'edf-tempo':
      return tempoElements(rows, where);
  }
}

function energyElement(
  id: string,
  row: GladysRow,
  conditions?: TariffElement['conditions'],
): TariffElement {
  return {
    id,
    ...(conditions === undefined ? {} : { conditions }),
    priceComponents: [{ dimension: 'ENERGY', price: decimalPrice(row.price) }],
  };
}

function baseElements(rows: readonly GladysRow[], where: string): TariffElement[] {
  const [row, ...others] = rows;
  if (row === undefined || others.length > 0) {
    fail(ROW_LAYOUT, `${where} has more than one BASE price.`);
  }
  if (row.hour_slots !== null || row.day_type !== null) {
    fail(ROW_LAYOUT, `${where}: a BASE row carries hour_slots or day_type.`);
  }
  return [energyElement('energy', row)];
}

function peakOffPeakElements(rows: readonly GladysRow[], where: string): TariffElement[] {
  const placeholders = rows.map((row) => row.hour_slots);
  if (
    rows.length !== 2 ||
    !placeholders.includes(OFF_PEAK_PLACEHOLDER) ||
    !placeholders.includes(PEAK_PLACEHOLDER)
  ) {
    fail(ROW_LAYOUT, `${where} needs one ${OFF_PEAK_PLACEHOLDER} and one ${PEAK_PLACEHOLDER} row.`);
  }
  return rows.map((row) => {
    if (row.day_type !== null) {
      fail(ROW_LAYOUT, `${where}: a peak-off-peak row carries a day_type.`);
    }
    const offPeak = row.hour_slots === OFF_PEAK_PLACEHOLDER;
    return energyElement(offPeak ? 'energy-off-peak' : 'energy-peak', row, {
      contractTimeBand: offPeak ? 'OFF_PEAK' : 'PEAK',
    });
  });
}

function tempoElements(rows: readonly GladysRow[], where: string): TariffElement[] {
  const byColour = new Map<string, { row: GladysRow; slots: number[] }[]>();
  for (const row of rows) {
    const colour = row.day_type === null ? undefined : TEMPO_COLOURS[row.day_type];
    if (colour === undefined) {
      fail(
        ['UNKNOWN_TEMPO_DAY_TYPE', 'UNSUPPORTED_FEATURE'],
        `${where}: unknown Tempo day_type ${JSON.stringify(row.day_type)}.`,
      );
    }
    const entries = byColour.get(colour) ?? [];
    entries.push({ row, slots: parseSlots(row.hour_slots, where) });
    byColour.set(colour, entries);
  }

  const elements = new Map<GladysRow, TariffElement>();
  for (const [colour, entries] of byColour) {
    const used = new Set<number>();
    for (const slot of entries.flatMap((entry) => entry.slots)) {
      if (used.has(slot)) {
        fail(ROW_LAYOUT, `${where}: ${colour} prices overlap at slot ${slotLabel(slot)}.`);
      }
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
      fail(ROW_LAYOUT, `${where}: ${colour} needs one off-peak and one longer peak row.`);
    }
    for (const [entry, band] of [
      [offPeak, 'off-peak'],
      [peak, 'peak'],
    ] as const) {
      elements.set(
        entry.row,
        energyElement(`energy-${colour.toLowerCase()}-${band}`, entry.row, {
          calendarValue: { calendarId: TEMPO_CALENDAR, value: colour },
          timeWindows: mergeSlots(entry.slots),
        }),
      );
    }
  }
  return rows.map((row) => elements.get(row)).filter((element) => element !== undefined);
}

/** Parses a comma list of 30-minute slot labels (`"22:00,22:30"`) into sorted slot indices. */
function parseSlots(hourSlots: string | null, where: string): number[] {
  if (hourSlots === null || hourSlots === OFF_PEAK_PLACEHOLDER || hourSlots === PEAK_PLACEHOLDER) {
    fail(
      ['MISSING_HOUR_SLOTS', 'MISSING_DATA'],
      `${where}: a Tempo row needs an explicit list of hour slots.`,
    );
  }
  const slots = hourSlots.split(',').map((label) => {
    const match = /^([01]\d|2[0-3]):(00|30)$/.exec(label.trim());
    if (match === null) fail(MALFORMED, `${where}: invalid hour slot ${JSON.stringify(label)}.`);
    return Number(match[1]) * 2 + (match[2] === '30' ? 1 : 0);
  });
  if (new Set(slots).size !== slots.length) fail(MALFORMED, `${where}: duplicated hour slot.`);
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

function subscriptionElement(row: GladysRow): TariffElement {
  return {
    id: 'subscription',
    priceComponents: [
      { dimension: 'SUBSCRIPTION', price: decimalPrice(row.price), period: 'MONTH' },
    ],
  };
}

function assertNoOverlap(versions: readonly TariffPlanVersion[], key: string): void {
  versions.forEach((version, index) => {
    const next = versions[index + 1];
    if (next === undefined) return;
    const end = version.effective.to;
    if (end === undefined || Temporal.PlainDate.compare(end, next.effective.from) > 0) {
      fail(
        ['OVERLAPPING_VERSIONS', 'UNSUPPORTED_FEATURE'],
        `Versions of "${key}" overlap: ${version.id} and ${next.id}.`,
      );
    }
  });
}

function tempoReference(): CalendarReference {
  return {
    calendarId: TEMPO_CALENDAR,
    dayStartsAt: '06:00',
    values: Object.values(TEMPO_COLOURS),
  };
}

/**
 * The subscription rounding note travels here: a 0.1 price component has no
 * notes, and the note describes the source, not a loss of this import.
 */
function provenance(
  key: string,
  options: GladysImportOptions,
  versions: readonly TariffPlanVersion[],
): TariffPlanProvenance {
  const subscribed = versions.some((v) => v.componentGroups.length > 1);
  return {
    format: GLADYS_V1_FORMAT,
    sourceId: key,
    ...(options.uri === undefined ? {} : { uri: options.uri }),
    ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
    licence: LICENCE_NOT_STATED,
    notes: [
      'The Gladys v1 format carries no time zone; Gladys hard-codes Europe/Paris.',
      'Gladys keeps only tax-included (TTC) prices, as integers in units of 0.0001 EUR.',
      ...(subscribed ? [SUBSCRIPTION_NOTE] : []),
      'The energy-contracts repository declares no licence for its data; reuse rights follow ' +
        'the upstream source (CRE for the EDF keys).',
    ],
  };
}
