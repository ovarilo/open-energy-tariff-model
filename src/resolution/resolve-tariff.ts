import { Decimal } from 'decimal.js';
import type { CalendarObservations } from '../domain/calendar.ts';
import { lossless, partial, unsupported } from '../domain/conversion.ts';
import type { ConversionResult, UnmappedFeature } from '../domain/conversion.ts';
import type { ResolutionGap, ResolvedInterval, ResolvedSchedule } from '../domain/schedule.ts';
import type {
  ContractParameters,
  EnergyCharge,
  LocalDate,
  TariffDefinition,
  TariffVersion,
  TimeWindow,
} from '../domain/tariff.ts';

export interface ResolutionRequest {
  readonly definition: TariffDefinition;
  readonly contract?: ContractParameters;
  readonly calendars: readonly CalendarObservations[];
  /**
   * Half-open range of TARIFF days `[from, to)`. A tariff day starts at the
   * calendar dependency's `dayStartsAt` (06:00 for Tempo), or at 00:00 when the
   * definition has no calendar dependency.
   */
  readonly period: { readonly fromTariffDay: LocalDate; readonly toTariffDay: LocalDate };
}

/** A resolution result, with every period that could not be resolved, in order. */
export type ResolutionResult = ConversionResult<ResolvedSchedule> & {
  readonly gaps: readonly ResolutionGap[];
};

const MINUTES_PER_DAY = 24 * 60;

/** Half-open range of minutes of a local date, `[start, end)`, end up to 1440. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/** What a selected component contributes to an interval. */
type Pricing = Pick<
  ResolvedInterval,
  'pricePerKwh' | 'versionId' | 'componentId' | 'calendarValue'
>;

type Outcome =
  | { readonly kind: 'interval'; readonly interval: Pricing }
  | { readonly kind: 'gap'; readonly reason: ResolutionGap['reason']; readonly detail: string };

/**
 * Resolves the energy prices of a tariff over a bounded period of tariff days.
 *
 * ASSUMPTION (docs/architecture.md, open question): a version takes effect at
 * 00:00 local time on its effective date, even inside a tariff day that started
 * the day before (Tempo 00:00-06:00 slice).
 *
 * Deterministic: reads neither the clock nor any random source.
 */
export function resolveTariff(request: ResolutionRequest): ResolutionResult {
  const { definition, contract, calendars, period } = request;
  const reject = (warning: string): ResolutionResult => ({ ...unsupported([warning]), gaps: [] });

  if (definition.calendarDependencies.length > 1) {
    return reject(
      `Tariff ${definition.id} depends on ${definition.calendarDependencies.length} calendars; ` +
        'resolution supports at most one calendar dependency in M0.',
    );
  }
  const dependency = definition.calendarDependencies[0];
  const dayStartsAt = dependency === undefined ? 0 : parseTime(dependency.dayStartsAt);
  if (dayStartsAt === undefined || dayStartsAt >= MINUTES_PER_DAY) {
    return reject(`Calendar day start ${dependency?.dayStartsAt} is not a valid HH:MM time.`);
  }

  const from = parseDate(period.fromTariffDay);
  const to = parseDate(period.toTariffDay);
  if (from === undefined || to === undefined) {
    return reject(
      `Period ${period.fromTariffDay}..${period.toTariffDay} does not hold valid local dates.`,
    );
  }
  if (Temporal.PlainDate.compare(from, to) >= 0) {
    return reject(`Period [${period.fromTariffDay}, ${period.toTariffDay}) is empty or inverted.`);
  }
  const timeZone = definition.timeZone;
  try {
    from.toZonedDateTime({ timeZone });
  } catch {
    return reject(`Time zone ${timeZone} is not a known IANA time zone.`);
  }

  const offPeak = contract?.offPeakWindows?.map(toSpans);
  if (offPeak?.some((spans) => spans === undefined)) {
    return reject('Contract off-peak windows are not valid HH:MM windows.');
  }
  const offPeakSpans = offPeak?.flat() as Span[] | undefined;

  const zoned = (date: Temporal.PlainDate, minute: number): string =>
    zonedAt(date, minute, timeZone).toString();

  const intervals: ResolvedInterval[] = [];
  const gaps: ResolutionGap[] = [];
  const versionsUsed: TariffVersion[] = [];
  const checkedPower = new Set<string>();

  for (let date = from; Temporal.PlainDate.compare(date, to) <= 0; date = date.add({ days: 1 })) {
    const lower = date.equals(from) ? dayStartsAt : 0;
    const upper = date.equals(to) ? dayStartsAt : MINUTES_PER_DAY;
    if (lower >= upper) continue;

    const version = effectiveVersion(definition, date);
    if (version !== undefined && contract?.subscribedPowerKva !== undefined) {
      if (!checkedPower.has(version.id)) {
        checkedPower.add(version.id);
        if (
          version.subscribedPowerKva !== undefined &&
          !samePower(version.subscribedPowerKva, contract.subscribedPowerKva)
        ) {
          return reject(
            `Contract subscribed power ${contract.subscribedPowerKva} kVA differs from ` +
              `${version.subscribedPowerKva} kVA of version ${version.id}.`,
          );
        }
      }
    }
    const energy = version?.components.filter((c): c is EnergyCharge => c.kind === 'ENERGY') ?? [];

    const cuts = new Set([0, dayStartsAt, MINUTES_PER_DAY, lower, upper]);
    for (const component of energy) {
      for (const window of component.applicability.timeWindows ?? []) {
        for (const span of toSpans(window) ?? []) {
          cuts.add(span.start).add(span.end);
        }
      }
    }
    for (const span of offPeakSpans ?? []) cuts.add(span.start).add(span.end);
    const points = [...cuts].filter((m) => m >= lower && m <= upper).sort((a, b) => a - b);

    const unsafe = points
      .map((minute) => ({ minute, kind: localTimeKind(date, minute, timeZone) }))
      .find((p) => p.kind !== undefined);
    if (unsafe !== undefined) {
      const local = zonedLocal(date, unsafe.minute);
      const tariffDay = unsafe.minute >= dayStartsAt ? date : date.subtract({ days: 1 });
      gaps.push({
        reason: 'AMBIGUOUS_LOCAL_TIME',
        start: zoned(date, lower),
        detail:
          `Tariff day ${tariffDay}: boundary at local time ${local.toPlainDate()} ` +
          `${formatTime(unsafe.minute % MINUTES_PER_DAY)} is ${unsafe.kind} in ${timeZone}; ` +
          'M0 does not resolve it. Use windows whose boundaries avoid the DST transition.',
      });
      continue;
    }

    let previous: Outcome | undefined;
    for (let k = 0; k + 1 < points.length; k++) {
      const span: Span = { start: points[k]!, end: points[k + 1]! };
      const tariffDay = span.start >= dayStartsAt ? date : date.subtract({ days: 1 });
      const outcome =
        version === undefined
          ? gap('NO_EFFECTIVE_VERSION', `No version of ${definition.id} is effective on ${date}.`)
          : select(version, energy, span, tariffDay, calendars, contract, offPeakSpans);

      if (outcome.kind === 'interval') {
        const interval: ResolvedInterval = {
          ...outcome.interval,
          date: date.toString(),
          startTime: formatTime(span.start),
          endTime: formatTime(span.end),
          start: zoned(date, span.start),
          end: zoned(date, span.end),
        };
        const last = intervals.at(-1);
        if (last !== undefined && sameSlot(last, interval)) {
          intervals[intervals.length - 1] = {
            ...last,
            endTime: interval.endTime,
            end: interval.end,
          };
        } else {
          intervals.push(interval);
          if (version !== undefined && !versionsUsed.includes(version)) versionsUsed.push(version);
        }
      } else {
        const sameAsPrevious =
          previous?.kind === 'gap' &&
          previous.reason === outcome.reason &&
          previous.detail === outcome.detail;
        if (!sameAsPrevious) {
          gaps.push({
            reason: outcome.reason,
            start: zoned(date, span.start),
            detail: `Tariff day ${tariffDay}: ${outcome.detail}`,
          });
        }
      }
      previous = outcome;
    }
  }

  if (gaps.length > 0) {
    const first = gaps[0]!;
    return {
      ...unsupported([
        `Cannot resolve from ${first.start} (${first.reason}). ${first.detail} ` +
          'Shrink the period to end before this tariff day.',
      ]),
      gaps,
    };
  }

  const schedule: ResolvedSchedule = {
    tariffId: definition.id,
    currency: definition.currency,
    timeZone,
    priceBasis: definition.priceBasis,
    period: { start: zoned(from, dayStartsAt), end: zoned(to, dayStartsAt) },
    intervals,
    versionIds: versionsUsed.map((v) => v.id),
  };
  const fixed: UnmappedFeature[] = versionsUsed.flatMap((v) =>
    v.components.flatMap((c) =>
      c.kind === 'FIXED'
        ? [
            {
              code: 'FIXED_SUBSCRIPTION_CHARGE' as const,
              source: c.id,
              detail:
                `Version ${v.id} charges ${c.amount} ${definition.currency} per ${c.period}; ` +
                'a resolved schedule carries energy prices only.',
            },
          ]
        : [],
    ),
  );
  return { ...(fixed.length > 0 ? partial(schedule, fixed) : lossless(schedule)), gaps: [] };
}

function select(
  version: TariffVersion,
  energy: readonly EnergyCharge[],
  span: Span,
  tariffDay: Temporal.PlainDate,
  calendars: readonly CalendarObservations[],
  contract: ContractParameters | undefined,
  offPeakSpans: readonly Span[] | undefined,
): Outcome {
  const candidates: {
    component: EnergyCharge;
    calendarValue?: ResolvedInterval['calendarValue'];
  }[] = [];
  for (const component of energy) {
    const { calendarValue, timeWindows, contractTimeBand } = component.applicability;
    let observed: ResolvedInterval['calendarValue'];
    if (calendarValue !== undefined) {
      const day = tariffDay.toString();
      const value = calendars.find((c) => c.calendar === calendarValue.calendar)?.days[day];
      if (value === undefined) {
        return gap(
          'MISSING_CALENDAR_VALUE',
          `no ${calendarValue.calendar} observation for ${day}.`,
        );
      }
      if (value !== calendarValue.value) continue;
      observed = { calendar: calendarValue.calendar, calendarDay: day, value };
    }
    if (timeWindows !== undefined && !timeWindows.some((w) => covers(toSpans(w) ?? [], span))) {
      continue;
    }
    if (contractTimeBand !== undefined) {
      if (offPeakSpans === undefined) {
        return gap(
          'MISSING_CONTRACT_PARAMETER',
          contract === undefined
            ? `component ${component.id} needs the contract off-peak windows; no contract given.`
            : `component ${component.id} needs the contract off-peak windows; none given.`,
        );
      }
      const isOffPeak = covers(offPeakSpans, span);
      if ((contractTimeBand === 'OFF_PEAK') !== isOffPeak) continue;
    }
    candidates.push(
      observed === undefined ? { component } : { component, calendarValue: observed },
    );
  }

  if (candidates.length === 0) {
    return gap('NO_APPLICABLE_COMPONENT', `no energy component of ${version.id} applies.`);
  }
  if (candidates.length > 1) {
    return gap(
      'AMBIGUOUS_COMPONENTS',
      `components ${candidates.map((c) => c.component.id).join(', ')} of ${version.id} all apply.`,
    );
  }
  const { component, calendarValue } = candidates[0]!;
  return {
    kind: 'interval',
    interval: {
      pricePerKwh: component.pricePerKwh,
      versionId: version.id,
      componentId: component.id,
      ...(calendarValue === undefined ? {} : { calendarValue }),
    },
  };
}

function gap(reason: ResolutionGap['reason'], detail: string): Outcome {
  return { kind: 'gap', reason, detail };
}

function effectiveVersion(
  definition: TariffDefinition,
  date: Temporal.PlainDate,
): TariffVersion | undefined {
  return definition.versions.find(
    (v) =>
      Temporal.PlainDate.compare(Temporal.PlainDate.from(v.effective.from), date) <= 0 &&
      (v.effective.to === undefined ||
        Temporal.PlainDate.compare(date, Temporal.PlainDate.from(v.effective.to)) < 0),
  );
}

function sameSlot(a: ResolvedInterval, b: ResolvedInterval): boolean {
  return (
    a.date === b.date &&
    a.end === b.start &&
    a.versionId === b.versionId &&
    a.componentId === b.componentId &&
    a.pricePerKwh === b.pricePerKwh &&
    a.calendarValue?.calendar === b.calendarValue?.calendar &&
    a.calendarValue?.calendarDay === b.calendarValue?.calendarDay &&
    a.calendarValue?.value === b.calendarValue?.value
  );
}

/** Whether `span` lies inside one of `spans`. */
function covers(spans: readonly Span[], span: Span): boolean {
  return spans.some((s) => s.start <= span.start && span.end <= s.end);
}

/** A window as spans of one local date; a window whose end precedes its start wraps midnight. */
function toSpans(window: TimeWindow): Span[] | undefined {
  const start = parseTime(window.start);
  const end = parseTime(window.end);
  if (start === undefined || end === undefined || start >= MINUTES_PER_DAY || start === end) {
    return undefined;
  }
  if (start < end) return [{ start, end }];
  const wrapped: Span[] = [{ start, end: MINUTES_PER_DAY }];
  if (end > 0) wrapped.unshift({ start: 0, end });
  return wrapped;
}

function parseTime(value: string): number | undefined {
  const match = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(value);
  if (match === null) return undefined;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes > MINUTES_PER_DAY ? undefined : minutes;
}

function formatTime(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

function parseDate(value: string): Temporal.PlainDate | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    return undefined;
  }
}

/** Local date-time of `date` at `minute` of the day; 1440 is 00:00 of the next date. */
function zonedLocal(date: Temporal.PlainDate, minute: number): Temporal.PlainDateTime {
  const day = minute === MINUTES_PER_DAY ? date.add({ days: 1 }) : date;
  const m = minute % MINUTES_PER_DAY;
  return day.toPlainDateTime(new Temporal.PlainTime(Math.floor(m / 60), m % 60));
}

/** Local `date` at `minute` of the day; 1440 is 00:00 of the next date. */
function zonedAt(date: Temporal.PlainDate, minute: number, timeZone: string) {
  return zonedLocal(date, minute).toZonedDateTime(timeZone, { disambiguation: 'compatible' });
}

/**
 * Whether the local date-time at `minute` of `date` does not exist (spring
 * gap) or occurs twice (autumn overlap) in `timeZone`; undefined when it maps
 * to exactly one instant.
 */
function localTimeKind(
  date: Temporal.PlainDate,
  minute: number,
  timeZone: string,
): 'nonexistent' | 'repeated' | undefined {
  const local = zonedLocal(date, minute);
  const earlier = local.toZonedDateTime(timeZone, { disambiguation: 'earlier' });
  const later = local.toZonedDateTime(timeZone, { disambiguation: 'later' });
  if (earlier.epochNanoseconds === later.epochNanoseconds) return undefined;
  return earlier.toPlainDateTime().equals(local) ? 'repeated' : 'nonexistent';
}

function samePower(a: string, b: string): boolean {
  try {
    return new Decimal(a).equals(new Decimal(b));
  } catch {
    return a === b;
  }
}
