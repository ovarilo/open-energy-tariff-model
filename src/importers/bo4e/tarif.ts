import type { ConversionResult } from '../../domain/conversion.ts';
import type { DecimalString, PriceValue, TimeWindow } from '../../domain/pivot-common.ts';
import {
  DAYS_OF_WEEK,
  type ComponentGroup,
  type DayOfWeek,
  type PriceComponent,
  type SubscriptionPeriod,
  type TariffConditions,
  type TariffElement,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../domain/tariff-plan.ts';
import {
  BO4E_ENVELOPE_FIELDS,
  BO4E_SCHEMAS_REVISION,
  Findings,
  MALFORMED,
  arrayAt,
  checkVersion,
  effectiveOf,
  fail,
  guarded,
  isSet,
  optionalString,
  ownKey,
  pointer,
  readDecimal,
  readRegisteranzahl,
  recordAt,
  reportUnread,
  shiftDecimal,
  type Bo4eImportOptions,
  type Effective,
} from './common.ts';
import { buildPlan, headerOf, statedContext } from './plan.ts';
import { requireElectricity } from './tarifpreisblatt.ts';

/**
 * Importer for a standard BO4E 202607 `Tarif` (`bo/Tarif.json`): one region's
 * price, sliced in time (`Tarifpreiszeitscheibe`), with unit prices
 * (`EinheitsPreisposition`) and time-of-use prices
 * (`ZeitvariablePreisposition` on a `Zaehlzeitdefinition`).
 */

export const BO4E_TARIF_FORMAT = 'bo4e-tarif/v202607';

const TARIF_READ = new Set<string>([
  ...BO4E_ENVELOPE_FIELDS,
  'bezeichnung',
  'anbietername',
  'anbieter',
  'sparte',
  'zeitlicheGueltigkeit',
  'regionspreise',
  'registeranzahl',
  'dynamischePreispositionQuelle',
]);
const TARIF_CODES = {
  kundentypen: 'PRICING_RESTRICTION',
  tarifeinschraenkung: 'PRICING_RESTRICTION',
  preisgarantie: 'PRICING_RESTRICTION',
  zeitraumVermarktung: 'EFFECTIVE_DATES',
  zeitraumBelieferbarkeit: 'EFFECTIVE_DATES',
  anwendungVon: 'EFFECTIVE_DATES',
} as const;
const SLICE_READ = new Set<string>([
  ...BO4E_ENVELOPE_FIELDS,
  'zeitscheibengueltigkeit',
  'einheitsPreispositionen',
  'zeitvariablePreispositionen',
  'lastvariablePreispositionen',
  'relativePreispositionen',
]);
const POSITION_READ = new Set<string>([
  ...BO4E_ENVELOPE_FIELDS,
  'bezeichnung',
  'preis',
  'preisreferenz',
  'zaehlzeitdefinition',
  'zaehlzeitregister',
]);
const PREIS_READ = new Set<string>([...BO4E_ENVELOPE_FIELDS, 'wert', 'einheit', 'bezugswert']);

const ENERGY_SHIFT: Readonly<Record<string, number>> = { KWH: 0, MWH: 3, WH: -3 };
const PERIODS: Readonly<Record<string, SubscriptionPeriod>> = {
  TAG: 'DAY',
  MONAT: 'MONTH',
  QUARTAL: 'QUARTER',
  HALBJAHR: 'HALF_YEAR',
  JAHR: 'YEAR',
};
const CURRENCY_SHIFT: Readonly<Record<string, number>> = { EUR: 0, CT: 2 };

/** Days of each `Wiederholungstyp` the importer reads; `WERKTAGS` and `FEIERTAGS` are refused. */
const DAY_TYPES: Readonly<Record<string, readonly DayOfWeek[]>> = {
  TAEGLICH: DAYS_OF_WEEK,
  WOCHENENDE: ['SATURDAY', 'SUNDAY'],
  MONTAGS: ['MONDAY'],
  DIENSTAGS: ['TUESDAY'],
  MITTWOCHS: ['WEDNESDAY'],
  DONNERSTAGS: ['THURSDAY'],
  FREITAGS: ['FRIDAY'],
  SAMSTAGS: ['SATURDAY'],
  SONNTAGS: ['SUNDAY'],
};

type Priced =
  | { readonly kind: 'ENERGY'; readonly price: DecimalString }
  | {
      readonly kind: 'SUBSCRIPTION';
      readonly price: DecimalString;
      readonly period: SubscriptionPeriod;
    }
  | { readonly kind: 'OTHER'; readonly per: string };

/** Reads a `COM Preis` into an exact price per kWh or per period. */
function preisOf(value: unknown, path: string, findings: Findings): Priced {
  const preis = recordAt(value, path);
  const { einheit, bezugswert } = preis;
  if (typeof einheit !== 'string' || typeof bezugswert !== 'string') {
    fail(
      ['MISSING_PRICE_UNIT', 'MISSING_DATA'],
      `${path} must state einheit (EUR or CT) and bezugswert.`,
      path,
    );
  }
  const currency = ownKey(CURRENCY_SHIFT, einheit);
  if (currency === undefined) fail(MALFORMED, `${path}/einheit ${einheit} is unknown.`, path);
  if (preis.status === 'VORLAEUFIG') {
    findings.lose(
      'OTHER',
      'UNMAPPED_FIELD',
      pointer(path, 'status'),
      `${path} is provisional (VORLAEUFIG); 0.1 has no provisional price, so the price is ` +
        'carried as if final.',
    );
  }
  reportUnread(preis, new Set([...PREIS_READ, 'status']), path, findings);
  const wert = readDecimal(preis.wert, pointer(path, 'wert'), findings);
  const energyShift = ownKey(ENERGY_SHIFT, bezugswert);
  if (energyShift !== undefined) {
    return { kind: 'ENERGY', price: shiftDecimal(wert, currency + energyShift) };
  }
  const period = ownKey(PERIODS, bezugswert);
  if (period !== undefined) {
    return { kind: 'SUBSCRIPTION', price: shiftDecimal(wert, currency), period };
  }
  return { kind: 'OTHER', per: bezugswert };
}

/** `Preisreferenz` each priced kind must match, when the position states one. */
const REFERENCE_OF = { ENERGY: 'ENERGIEMENGE', SUBSCRIPTION: 'ZEITRAUM' } as const;

function unitPositions(
  positions: unknown,
  path: string,
  findings: Findings,
): { energy: ComponentGroup[]; fixed: ComponentGroup[] } {
  const energy: ComponentGroup[] = [];
  const fixed: ComponentGroup[] = [];
  arrayAt(positions, path).forEach((value, index) => {
    const where = pointer(path, index);
    const position = recordAt(value, where);
    const reference = optionalString(position.preisreferenz, pointer(where, 'preisreferenz'));
    if (reference === 'LEISTUNG') {
      findings.lose(
        'POWER_BASED_CHARGE',
        'UNSUPPORTED_FEATURE',
        where,
        `${where} is priced per power (Leistungspreis), which this importer does not map yet.`,
      );
      return;
    }
    reportUnread(position, POSITION_READ, where, findings);
    const priced = preisOf(position.preis, pointer(where, 'preis'), findings);
    if (priced.kind === 'OTHER' || reference === 'ANZAHL' || reference === 'PAUSCHAL') {
      findings.lose(
        'OTHER',
        'UNSUPPORTED_FEATURE',
        where,
        `${where} is priced per ${reference ?? (priced.kind === 'OTHER' ? priced.per : '')}; ` +
          '0.1 prices per kWh or per DAY, MONTH, QUARTER, HALF_YEAR or YEAR only.',
      );
      return;
    }
    if (reference !== undefined && reference !== REFERENCE_OF[priced.kind]) {
      fail(MALFORMED, `${where}: preisreferenz ${reference} contradicts its bezugswert.`, where);
    }
    if (priced.kind === 'ENERGY') {
      energy.push({
        id: `energy-unit-${index}`,
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: `energy-unit-${index}`,
            priceComponents: [{ dimension: 'ENERGY', price: priced.price }],
          },
        ],
      });
    } else {
      fixed.push({
        id: `subscription-${index}`,
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: `subscription-${index}`,
            priceComponents: [
              { dimension: 'SUBSCRIPTION', price: priced.price, period: priced.period },
            ],
          },
        ],
      });
    }
  });
  return { energy, fixed };
}

interface Segment {
  readonly start: number;
  readonly end: number;
  readonly register: string;
}

const SWITCH_TIME = /^([01]\d|2[0-3]):([0-5]\d)(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

function minutes(label: number): string {
  if (label === 24 * 60) return '24:00';
  const h = String(Math.floor(label / 60)).padStart(2, '0');
  return `${h}:${String(label % 60).padStart(2, '0')}`;
}

/** Reads the `umschaltzeiten` of a day type into segments that fill the day. */
function segmentsOf(value: unknown, path: string, findings: Findings): Segment[] {
  const switches = arrayAt(value, path).map((entry, index) => {
    const where = pointer(path, index);
    const record = recordAt(entry, where);
    const register = optionalString(record.registercode, pointer(where, 'registercode'));
    const time = optionalString(record.umschaltzeit, pointer(where, 'umschaltzeit'));
    if (register === undefined || time === undefined) {
      fail(
        ['MISSING_SWITCH_TIME', 'MISSING_DATA'],
        `${where} needs registercode and umschaltzeit.`,
      );
    }
    const match = SWITCH_TIME.exec(time);
    const subMinute = (match?.[3] ?? '00') !== '00' || /[1-9]/.test(match?.[4] ?? '');
    if (match === null || subMinute) {
      fail(MALFORMED, `${where}/umschaltzeit ${time} is not a whole-minute time of day.`, where);
    }
    if (match[5] !== undefined) {
      findings.warnOnce(
        'SWITCH_TIME_OFFSET_AS_WALL_CLOCK',
        pointer(where, 'umschaltzeit'),
        `${time} carries a fixed UTC offset; it is read as a local wall-clock time in the ` +
          "plan's zone, so a switch time does not move by an hour when daylight saving time " +
          'changes the offset.',
        true,
      );
    }
    return { at: Number(match[1]) * 60 + Number(match[2]), register };
  });
  switches.sort((a, b) => a.at - b.at);
  if (switches[0]?.at !== 0 || new Set(switches.map((s) => s.at)).size !== switches.length) {
    fail(
      ['INCOMPLETE_SWITCHING_DAY', 'UNSUPPORTED_FEATURE'],
      `${path} must start at 00:00 and switch at distinct times to fill the whole day.`,
      path,
    );
  }
  return switches.map((s, i) => ({
    start: s.at,
    end: switches[i + 1]?.at ?? 24 * 60,
    register: s.register,
  }));
}

function timeOfUse(
  positions: unknown,
  path: string,
  findings: Findings,
): ComponentGroup | undefined {
  const list = arrayAt(positions, path);
  if (list.length === 0) return undefined;
  const records = list.map((value, index) => recordAt(value, pointer(path, index)));
  const schemes = new Set(records.map((r) => JSON.stringify(r.zaehlzeitdefinition ?? null)));
  if (schemes.size !== 1) {
    fail(
      ['MIXED_SWITCHING_SCHEMES', 'UNSUPPORTED_FEATURE'],
      `${path} uses more than one Zaehlzeitdefinition; one register scheme per slice is read.`,
      path,
    );
  }
  const definitionPath = pointer(path, 0, 'zaehlzeitdefinition');
  const definition = recordAt(records[0]!.zaehlzeitdefinition, definitionPath);
  const saisons = arrayAt(definition.saisons, pointer(definitionPath, 'saisons'));
  if (saisons.length !== 1) {
    fail(
      ['SEASONAL_SWITCHING', 'UNSUPPORTED_FEATURE'],
      `${definitionPath} has ${saisons.length} seasons; the dates of each season are named by ` +
        'the free-text saisonprofil, which no document defines.',
      pointer(definitionPath, 'saisons'),
    );
  }
  if (isSet(definition.saisonprofil)) {
    findings.warn(
      'SINGLE_SEASON_ALL_YEAR',
      pointer(definitionPath, 'saisonprofil'),
      'The scheme has one season; it is read as applying all year whatever saisonprofil names.',
    );
  }
  reportUnread(
    definition,
    new Set([...BO4E_ENVELOPE_FIELDS, 'saisons', 'saisonprofil']),
    definitionPath,
    findings,
  );
  const saisonPath = pointer(definitionPath, 'saisons', 0);
  const saison = recordAt(saisons[0], saisonPath);
  reportUnread(
    saison,
    new Set([...BO4E_ENVELOPE_FIELDS, 'tagtypen', 'bezeichnung']),
    saisonPath,
    findings,
  );

  const covered = new Set<DayOfWeek>();
  const dayTypes = arrayAt(saison.tagtypen, pointer(saisonPath, 'tagtypen')).map((value, i) => {
    const where = pointer(saisonPath, 'tagtypen', i);
    const record = recordAt(value, where);
    const tagtyp = optionalString(record.tagtyp, pointer(where, 'tagtyp'));
    if (tagtyp === 'FEIERTAGS') {
      fail(
        ['PUBLIC_HOLIDAY_DAY_TYPE', 'UNSUPPORTED_FEATURE'],
        `${where} switches on public holidays (FEIERTAGS), which this importer does not map ` +
          'yet: the feiertagskalender is a free-text name.',
        where,
      );
    }
    if (tagtyp === 'WERKTAGS') {
      fail(
        ['AMBIGUOUS_WORKING_DAYS', 'UNSUPPORTED_FEATURE'],
        `${where} is WERKTAGS; BO4E does not say whether Saturday is a Werktag.`,
        where,
      );
    }
    const days = ownKey(DAY_TYPES, tagtyp);
    if (days === undefined) fail(MALFORMED, `${where}: unknown tagtyp ${String(tagtyp)}.`, where);
    for (const day of days) {
      if (covered.has(day)) {
        fail(
          ['OVERLAPPING_DAY_TYPES', 'UNSUPPORTED_FEATURE'],
          `${where} (${tagtyp}) overlaps another day type on ${day}; BO4E states no precedence.`,
          where,
        );
      }
      covered.add(day);
    }
    return {
      tagtyp,
      days,
      segments: segmentsOf(record.umschaltzeiten, pointer(where, 'umschaltzeiten'), findings),
    };
  });
  if (covered.size < DAYS_OF_WEEK.length) {
    findings.lose(
      'OTHER',
      'MISSING_DATA',
      pointer(saisonPath, 'tagtypen'),
      `The switching scheme covers no register on ${DAYS_OF_WEEK.filter((d) => !covered.has(d)).join(', ')}.`,
    );
  }

  const prices = new Map<string, PriceValue>();
  records.forEach((record, index) => {
    const where = pointer(path, index);
    const register = optionalString(record.zaehlzeitregister, pointer(where, 'zaehlzeitregister'));
    if (register === undefined) {
      fail(['MISSING_REGISTER', 'MISSING_DATA'], `${where} has no zaehlzeitregister.`, where);
    }
    if (prices.has(register)) fail(MALFORMED, `${where}: register ${register} is priced twice.`);
    const reference = optionalString(record.preisreferenz, pointer(where, 'preisreferenz'));
    reportUnread(record, POSITION_READ, where, findings);
    const priced = preisOf(record.preis, pointer(where, 'preis'), findings);
    if (priced.kind !== 'ENERGY' || (reference !== undefined && reference !== 'ENERGIEMENGE')) {
      fail(
        ['NON_ENERGY_TIME_OF_USE', 'UNSUPPORTED_FEATURE'],
        `${where} is a time-of-use price not per energy; 0.1 conditions only energy prices on time.`,
        where,
      );
    }
    prices.set(register, priced.price);
  });

  const used = new Set<string>();
  const elements: TariffElement[] = [];
  for (const { tagtyp, days, segments } of dayTypes) {
    const registers = [...new Set(segments.map((s) => s.register))];
    for (const register of registers) {
      used.add(register);
      const windows: TimeWindow[] = segments
        .filter((s) => s.register === register)
        .map((s) => ({ start: minutes(s.start), end: minutes(s.end) }));
      let price = prices.get(register);
      if (price === undefined) {
        findings.lose(
          'OTHER',
          'MISSING_DATA',
          path,
          `Register ${register} is switched on ${tagtyp} but has no price; it is carried as null.`,
        );
        price = null;
      }
      const wholeDay = windows.length === 1 && windows[0]!.start === '00:00';
      const conditions: TariffConditions = {
        ...(tagtyp === 'TAEGLICH' ? {} : { daysOfWeek: days }),
        ...(wholeDay && windows[0]!.end === '24:00' ? {} : { timeWindows: windows }),
      };
      const component: PriceComponent = { dimension: 'ENERGY', price };
      elements.push({
        id: `energy-${slug(register)}-${slug(tagtyp!)}`,
        ...(Object.keys(conditions).length === 0 ? {} : { conditions }),
        priceComponents: [component],
      });
    }
  }
  for (const register of prices.keys()) {
    if (!used.has(register)) {
      findings.lose(
        'OTHER',
        'UNMAPPED_FIELD',
        path,
        `Register ${register} is priced but never switched on; its price is not carried.`,
      );
    }
  }
  return { id: 'energy-time-of-use', composition: 'EXCLUSIVE', elements };
}

function slug(value: string): string {
  return value.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-');
}

function tieredPositions(positions: unknown, path: string, findings: Findings): ComponentGroup[] {
  return arrayAt(positions, path).map((_, index) => {
    const where = pointer(path, index);
    findings.lose(
      'CONSUMPTION_TIERS',
      'UNSUPPORTED_FEATURE',
      where,
      `${where} prices by consumption or demand tiers (LastvariablePreisposition), which ` +
        'this importer does not map yet, so the price is carried as null.',
    );
    return {
      id: `energy-tiered-${index}`,
      composition: 'EXCLUSIVE',
      elements: [
        { id: `energy-tiered-${index}`, priceComponents: [{ dimension: 'ENERGY', price: null }] },
      ],
    };
  });
}

function sliceVersion(
  value: unknown,
  path: string,
  fallback: Effective | undefined,
  planId: string,
  findings: Findings,
): TariffPlanVersion {
  const slice = recordAt(value, path);
  const effective = isSet(slice.zeitscheibengueltigkeit)
    ? effectiveOf(slice.zeitscheibengueltigkeit, pointer(path, 'zeitscheibengueltigkeit'), findings)
    : fallback;
  if (effective === undefined) {
    fail(
      ['MISSING_VALIDITY_START', 'MISSING_DATA'],
      `${path} has no zeitscheibengueltigkeit and the Tarif no single validity to fall back on.`,
      path,
    );
  }
  const units = unitPositions(
    slice.einheitsPreispositionen,
    pointer(path, 'einheitsPreispositionen'),
    findings,
  );
  const tou = timeOfUse(
    slice.zeitvariablePreispositionen,
    pointer(path, 'zeitvariablePreispositionen'),
    findings,
  );
  const tiered = tieredPositions(
    slice.lastvariablePreispositionen,
    pointer(path, 'lastvariablePreispositionen'),
    findings,
  );
  if (isSet(slice.relativePreispositionen)) {
    findings.lose(
      'OTHER',
      'UNSUPPORTED_FEATURE',
      pointer(path, 'relativePreispositionen'),
      'RelativePreispositionen multiply other positions (a 20 % discount is 0.8); 0.1 has no ' +
        'relative price, so the other prices are carried before that factor.',
    );
  }
  reportUnread(slice, SLICE_READ, path, findings);
  const energyGroups = units.energy.length + (tou === undefined ? 0 : 1);
  if (energyGroups > 1) {
    findings.warn(
      'UNIT_PRICES_ADD_UP',
      path,
      `${path} holds ${energyGroups} energy prices (unit prices and time-of-use prices); BO4E ` +
        'does not say how they combine. They are carried as separate groups that add up.',
      true,
    );
  }
  const groups = [...(tou === undefined ? [] : [tou]), ...units.energy, ...tiered, ...units.fixed];
  if (groups.length === 0) {
    fail(['NO_PRICES', 'MISSING_DATA'], `${path} carries no price 0.1 can hold.`, path);
  }
  return { id: `${planId}@${effective.from}`, effective, componentGroups: groups };
}

const laterOf = (a: string, b: string) => (a > b ? a : b);

/**
 * Restricts each version to the tariff's own `zeitlicheGueltigkeit`: a price
 * slice cannot apply where the tariff does not. A version outside it is
 * dropped. Each change is an `ASSUMPTION` (the reading of two nested ranges).
 */
function clipToValidity(
  versions: readonly TariffPlanVersion[],
  validity: Effective,
  planId: string,
  findings: Findings,
): TariffPlanVersion[] {
  return versions.flatMap((version) => {
    const from = laterOf(version.effective.from, validity.from);
    const ends = [version.effective.to, validity.to].filter((d) => d !== undefined).sort();
    const to = ends[0];
    if (from === version.effective.from && to === version.effective.to) return [version];
    const empty = to !== undefined && from >= to;
    findings.warn(
      'TARIFF_VALIDITY_CLIPS_SLICE',
      '/zeitlicheGueltigkeit',
      `Version ${version.id} reaches outside the Tarif's zeitlicheGueltigkeit; it is ` +
        (empty ? 'dropped.' : `restricted to [${from}, ${to ?? 'open'}).`),
    );
    if (empty) return [];
    return [
      {
        ...version,
        id: `${planId}@${from}`,
        effective: to === undefined ? { from } : { from, to },
      },
    ];
  });
}

/** `registeranzahl` against the versions: a time-of-use group needs ZWEITARIF or MEHRTARIF. */
function checkTariffRegisters(value: unknown, versions: readonly TariffPlanVersion[]): void {
  const registers = readRegisteranzahl(value, '/registeranzahl');
  if (registers === undefined) return;
  const timeOfUse = versions.some((v) =>
    v.componentGroups.some((g) => g.id === 'energy-time-of-use'),
  );
  if ((registers === 'EINTARIF') === timeOfUse) {
    fail(
      ['INCONSISTENT_REGISTER_PRICES', 'UNSUPPORTED_FEATURE'],
      `/registeranzahl is ${registers} but the Tarif ${timeOfUse ? 'has' : 'has no'} ` +
        'time-of-use prices.',
      '/registeranzahl',
    );
  }
}

/**
 * Imports a standard BO4E 202607 `Tarif` with one `Regionspreis`, one version
 * per `Tarifpreiszeitscheibe`. Time zone and price basis are not in the
 * document and must be supplied. Never throws on malformed input.
 */
export function importBo4eTarif(
  document: unknown,
  options: Bo4eImportOptions = {},
): ConversionResult<TariffPlan> {
  return guarded(() => {
    const findings = new Findings();
    const tarif = recordAt(document, '');
    if (tarif._typ !== 'TARIF') {
      fail(
        ['NOT_A_TARIF', 'UNSUPPORTED_FEATURE'],
        `_typ ${JSON.stringify(tarif._typ)} is not TARIF.`,
        '/_typ',
      );
    }
    checkVersion(tarif, '');
    requireElectricity(tarif.sparte, '/sparte', true);
    if (isSet(tarif.dynamischePreispositionQuelle)) {
      fail(
        ['DYNAMIC_TARIFF', 'UNSUPPORTED_FEATURE'],
        `dynamischePreispositionQuelle ${JSON.stringify(tarif.dynamischePreispositionQuelle)}: ` +
          'the price follows an external index, and the DynamischePreisposition COM the schema ' +
          'refers to does not exist in v202607.1.0.',
        '/dynamischePreispositionQuelle',
      );
    }
    const context = statedContext(options, findings);
    const header = headerOf(tarif, '', options);
    const regions = arrayAt(tarif.regionspreise, '/regionspreise');
    if (regions.length !== 1) {
      fail(
        regions.length === 0
          ? ['NO_PRICES', 'MISSING_DATA']
          : ['MULTIPLE_REGIONS', 'UNSUPPORTED_FEATURE'],
        `The Tarif has ${regions.length} Regionspreise; one plan holds one region's price.`,
        '/regionspreise',
      );
    }
    const region = recordAt(regions[0], '/regionspreise/0');
    if (isSet(region.regionszeitscheiben)) {
      findings.lose(
        'PRICING_RESTRICTION',
        'UNSUPPORTED_FEATURE',
        '/regionspreise/0/regionszeitscheiben',
        'The price holds in named regions only, which the plan states as text only, not ' +
          'as areas.',
      );
    }
    reportUnread(
      region,
      new Set([...BO4E_ENVELOPE_FIELDS, 'regionszeitscheiben', 'tarifpreiszeitscheiben']),
      '/regionspreise/0',
      findings,
    );
    const slicesPath = '/regionspreise/0/tarifpreiszeitscheiben';
    const slices = arrayAt(region.tarifpreiszeitscheiben, slicesPath);
    const validity = isSet(tarif.zeitlicheGueltigkeit)
      ? effectiveOf(tarif.zeitlicheGueltigkeit, '/zeitlicheGueltigkeit', findings)
      : undefined;
    const sliced = slices.map((slice, index) =>
      sliceVersion(
        slice,
        pointer(slicesPath, index),
        slices.length === 1 ? validity : undefined,
        header.id,
        findings,
      ),
    );
    const versions =
      validity === undefined ? sliced : clipToValidity(sliced, validity, header.id, findings);
    if (versions.length === 0) {
      fail(['NO_PRICES', 'MISSING_DATA'], 'The Regionspreis has no Tarifpreiszeitscheibe.');
    }
    checkTariffRegisters(tarif.registeranzahl, versions);
    reportUnread(tarif, TARIF_READ, '', findings, TARIF_CODES);
    const plan = buildPlan(
      header,
      context,
      versions,
      {
        format: BO4E_TARIF_FORMAT,
        sourceId: header.id,
        notes: [
          `Read against BO4E-Schemas ${BO4E_SCHEMAS_REVISION}.`,
          'BO4E Zeitraum.enddatum is inclusive; effective.to is the day after it.',
        ],
      },
      options,
      [
        { path: '', record: tarif },
        { path: '/regionspreise/0', record: region },
      ],
      findings,
    );
    return findings.result(plan);
  });
}
