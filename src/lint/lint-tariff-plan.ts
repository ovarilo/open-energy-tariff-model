import { Decimal } from 'decimal.js';
import { jsonPointer } from '../domain/json-pointer.ts';
import {
  DAYS_OF_WEEK,
  ENERGY_DIMENSIONS,
  type ComponentGroup,
  type ContractAge,
  type EnergyDimension,
  type PriceDimension,
  type TariffElement,
  type TariffPlan,
  type TariffPlanVersion,
} from '../domain/tariff-plan.ts';
import { energyPrices } from '../domain/consumption-tiers.ts';
import { type EpochRange, isEmpty, versionRanges } from '../domain/effective-range.ts';
import { isKnownTimeZone } from '../domain/tariff-day-range.ts';
import {
  heldSpans,
  holdsElement,
  type HeldSpan,
  type LintDates,
  type LintMoment,
} from './condition-space.ts';

export type { LintCalendarValue, LintMoment } from './condition-space.ts';

/** Rules of the tariff plan linter (docs/lint.md), in the order they are checked. */
export const LINT_RULE_CODES = [
  'VERSION_GAP',
  'UNUSED_DECLARATION',
  'OVERLAPPING_ELEMENTS',
  'UNPRICED_TIME',
  'UNREACHABLE_ELEMENT',
  'NEAR_ZERO_PRICE',
  'CHARGED_FEED_IN',
] as const;
export type LintRuleCode = (typeof LINT_RULE_CODES)[number];

/** Advice on a plan. It never makes the plan invalid. */
export interface LintFinding {
  readonly code: LintRuleCode;
  readonly severity: 'WARNING';
  /** JSON Pointer (RFC 6901) to the value of the plan it speaks of. */
  readonly path: string;
  /** Human-readable explanation; never parsed. */
  readonly detail: string;
  /**
   * First moment that shows the finding, for the rules about time. It may
   * never happen: the plan does not say which calendar values, holidays and
   * days of the week come together.
   */
  readonly example?: LintMoment;
}

/** A non-zero price per kWh closer to zero than this looks like a placeholder. */
const NEAR_ZERO = new Decimal('0.0001');

type Tokens = readonly (string | number)[];

const warning = (
  code: LintRuleCode,
  path: Tokens,
  detail: string,
  example?: LintMoment,
): LintFinding => ({
  code,
  severity: 'WARNING',
  path: jsonPointer(...path),
  detail,
  ...(example === undefined ? {} : { example }),
});

/**
 * Looks for likely mistakes in a tariff plan alone: two prices for one
 * moment, a moment without a price, an element that never applies. It needs
 * no period, contract, calendar observation or holiday, unlike `resolvePlan`,
 * which meets such a defect only when its period does.
 *
 * The plan must pass `validatePivotDocument` and `validatePivotSemantics`;
 * the findings on another plan mean nothing. Every finding is a warning: a
 * plan with findings stays valid, and some are intended.
 *
 * As in the resolver (§7.2), an EXCLUSIVE or FIRST_MATCH group with an ENERGY
 * price promises one for every moment, whatever the other groups give: a
 * surcharge that applies only at times belongs in a SUM group. Written as an
 * EXCLUSIVE group beside a base price, it is reported as UNPRICED_TIME, and
 * `resolvePlan` leaves a gap where it does not apply.
 *
 * Deterministic: findings come rule by rule for the plan, then version by
 * version in document order.
 */
export function lintTariffPlan(plan: TariffPlan): LintFinding[] {
  return [
    ...versionGaps(plan),
    ...unusedDeclarations(plan),
    ...plan.versions.flatMap((version, v) => lintVersion(plan, version, ['versions', v])),
  ];
}

/** VERSION_GAP: dates between two versions that none covers, reported at the later one. */
function versionGaps(plan: TariffPlan): LintFinding[] {
  const ranges = versionRanges(plan);
  const ordered = plan.versions
    .map((version, v) => ({ version, v, range: ranges[v]! }))
    .sort((a, b) => (a.range.start < b.range.start ? -1 : a.range.start > b.range.start ? 1 : 0));
  return ordered.slice(1).flatMap(({ version, v, range }, i) => {
    const { version: previous, range: before } = ordered[i]!;
    const { to } = previous.effective;
    const { from } = version.effective;
    if (before.end >= range.start) return [];
    return [
      warning(
        'VERSION_GAP',
        ['versions', v, 'effective', 'from'],
        `no version covers [${to}, ${from}), between ${quoted(previous.id)} and ${quoted(version.id)}`,
      ),
    ];
  });
}

/**
 * The local dates a range of instants reaches, for the lint to look at. One
 * without a start is read over its last 28 years, in which every day of the year
 * falls on every weekday; one without bounds, from 2000.
 */
function datesOf({ start, end }: EpochRange, timeZone: string): LintDates {
  const zone = isKnownTimeZone(timeZone) ? timeZone : 'UTC';
  const local = (instant: number) =>
    Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(zone);
  // The last instant is the one before the end.
  const last = end === Infinity ? undefined : local(end - 1).toPlainDate();
  const first =
    start === -Infinity
      ? (last?.subtract({ years: 28 }) ?? Temporal.PlainDate.from('2000-01-01'))
      : local(start).toPlainDate();
  return { first, ...(last === undefined ? {} : { last }) };
}

/** UNUSED_DECLARATION: a calendar, an option, one of their values, a time band or a holiday calendar no condition reads. */
function unusedDeclarations(plan: TariffPlan): LintFinding[] {
  const conditions = plan.versions.flatMap(({ componentGroups }) =>
    componentGroups.flatMap(({ elements }) => elements.map((element) => element.conditions ?? {})),
  );
  const read = conditions.flatMap(({ calendarValue }) => calendarValue ?? []);
  const chosen = conditions.flatMap(({ contractOption }) => contractOption ?? []);
  const unread = (
    at: readonly (string | number)[],
    name: string,
    values: readonly string[],
    used: ReadonlySet<string>,
  ) =>
    used.size === 0
      ? [warning('UNUSED_DECLARATION', at, `no element reads ${name}`)]
      : values.flatMap((value, i) =>
          used.has(value)
            ? []
            : [
                warning(
                  'UNUSED_DECLARATION',
                  [...at, 'values', i],
                  `no element reads value ${quoted(value)} of ${name}`,
                ),
              ],
        );
  const calendars = plan.calendarReferences.flatMap(({ calendarId, values }, c) =>
    unread(
      ['calendarReferences', c],
      `calendar ${quoted(calendarId)}`,
      values,
      new Set(read.filter((r) => r.calendarId === calendarId).map((r) => r.value)),
    ),
  );
  const options = (plan.contractOptions ?? []).flatMap(({ id, values }, o) =>
    unread(
      ['contractOptions', o],
      `option ${quoted(id)}`,
      values,
      new Set(chosen.filter((c) => c.optionId === id).map((c) => c.value)),
    ),
  );
  const bands = (plan.contractTimeBands ?? []).flatMap(({ id }, i) =>
    conditions.some((c) => c.namedTimeBand === id)
      ? []
      : [
          warning(
            'UNUSED_DECLARATION',
            ['contractTimeBands', i],
            `no element reads time band ${quoted(id)}`,
          ),
        ],
  );
  const holidays = plan.publicHolidayCalendarId;
  return holidays === undefined || conditions.some((c) => c.publicHoliday !== undefined)
    ? [...calendars, ...options, ...bands]
    : [
        ...calendars,
        ...options,
        ...bands,
        warning(
          'UNUSED_DECLARATION',
          ['publicHolidayCalendarId'],
          `no element reads public holiday calendar ${quoted(holidays)}`,
        ),
      ];
}

const prices = (element: TariffElement, dimension: PriceDimension): boolean =>
  element.priceComponents.some((component) => component.dimension === dimension);

function lintVersion(plan: TariffPlan, version: TariffPlanVersion, at: Tokens): LintFinding[] {
  // No date, no price: ETP-SEM-005 reports the empty range.
  const range = versionRanges({ ...plan, versions: [version] })[0]!;
  if (isEmpty(range)) return [];
  const dates = datesOf(range, plan.timeZone);

  // Each energy dimension on its own, as the resolver selects it (§7.2).
  const scopes = ENERGY_DIMENSIONS.map((dimension) => ({
    dimension,
    groups: version.componentGroups.map((group, g): GroupScope => {
      const elements = group.elements
        .map((element, e) => ({ element, e }))
        .filter(({ element }) => prices(element, dimension));
      return {
        group,
        at: [...at, 'componentGroups', g],
        dimension,
        elements,
        spans: heldSpans(
          elements.map(({ element }) => element),
          dates,
          plan,
        ),
      };
    }),
  }));
  const priced = scopes.filter(({ groups }) => groups.some(({ elements }) => elements.length > 0));
  // A version that prices no energy at all is looked at as one that prices consumption.
  const findings = (priced.length > 0 ? priced : scopes.slice(0, 1)).flatMap(
    ({ dimension, groups }) => {
      const found = groups.flatMap((scope) =>
        scope.elements.length === 0 ? [] : [...overlaps(scope), ...unpricedInGroup(scope)],
      );
      // Only an EXCLUSIVE or FIRST_MATCH group promises a price for every moment (§7.2).
      if (groups.some(({ group, elements }) => group.composition !== 'SUM' && elements.length > 0))
        return found;
      const spans = heldSpans(
        groups.flatMap(({ elements }) => elements.map(({ element }) => element)),
        dates,
        plan,
      );
      const subject = `no group of version ${quoted(version.id)}`;
      return [...found, ...unpriced(spans, [...at, 'componentGroups'], subject, dimension)];
    },
  );
  const unreached = version.componentGroups.flatMap((_, g) =>
    unreachable(
      plan,
      scopes.map(({ groups }) => groups[g]!),
      dates,
    ),
  );
  return [...findings, ...unreached, ...nearZeroPrices(version, at), ...chargedFeedIn(version, at)];
}

interface GroupScope {
  readonly group: ComponentGroup;
  readonly at: Tokens;
  readonly dimension: EnergyDimension;
  /** The elements with a price for `dimension`, each with its index in the group. */
  readonly elements: readonly { readonly element: TariffElement; readonly e: number }[];
  readonly spans: readonly HeldSpan[];
}

/**
 * OVERLAPPING_ELEMENTS: elements of an EXCLUSIVE group that can hold
 * together, whatever their prices. Reported once, at each element that meets
 * an earlier one. The other compositions allow it.
 */
function overlaps({ group, at, elements, spans }: GroupScope): LintFinding[] {
  if (group.composition !== 'EXCLUSIVE') return [];
  return elements.flatMap(({ element, e }, later) => {
    const met = spans.filter(({ held }) => holdsElement(held, later));
    const shared = elements
      .slice(0, later)
      .map((earlier, i) => ({ earlier, i }))
      .filter(({ i }) => met.some(({ held }) => holdsElement(held, i)));
    if (shared.length === 0) return [];
    const moments = met.filter(({ held }) => shared.some(({ i }) => holdsElement(held, i)));
    const others = shared.map(({ earlier }) => quoted(earlier.element.id)).join(', ');
    return [
      warning(
        'OVERLAPPING_ELEMENTS',
        [...at, 'elements', e],
        `element ${quoted(element.id)} applies together with ${others} in EXCLUSIVE group ` +
          `${quoted(group.id)}, ${described(moments)}`,
        moments[0]!.moment,
      ),
    ];
  });
}

/** UNPRICED_TIME in a group that must price every moment. */
function unpricedInGroup({ group, at, dimension, spans }: GroupScope): LintFinding[] {
  if (group.composition === 'SUM') return [];
  const subject = `no element of ${group.composition} group ${quoted(group.id)}`;
  return unpriced(spans, at, subject, dimension);
}

function unpriced(
  spans: readonly HeldSpan[],
  at: Tokens,
  subject: string,
  dimension: EnergyDimension,
): LintFinding[] {
  const empty = spans.filter(({ held }) => held === 0n);
  if (empty.length === 0) return [];
  // A longer gap can be cut in one-minute spans, at a day start or at midnight.
  const ends = new Set(empty.map(({ moment }) => moment.endTime.replace('24:00', '00:00')));
  const minute = empty.every(({ moment }) => lastsOneMinute(moment) && !ends.has(moment.startTime))
    ? '; the bounds may have been written as inclusive ends, while a window excludes its end'
    : '';
  return [
    warning(
      'UNPRICED_TIME',
      at,
      `${subject} gives ${dimension === 'ENERGY' ? 'an' : 'a'} ${dimension} price, ${described(empty)}${minute}`,
      empty[0]!.moment,
    ),
  ];
}

/**
 * UNREACHABLE_ELEMENT: an element whose conditions never hold together on a
 * date of the version, or that an earlier one of a FIRST_MATCH group always
 * masks. The resolver selects per dimension (§7.2), so an element with two
 * prices can lose only one of them: that price is reported instead.
 */
function unreachable(
  plan: TariffPlan,
  scopes: readonly GroupScope[],
  dates: LintDates,
): LintFinding[] {
  const { group, at } = scopes[0]!;
  const firstMatch = group.composition === 'FIRST_MATCH';
  const held = new Set<number>();
  const applied: Record<PriceDimension, Set<number>> = {
    ENERGY: new Set(),
    FEED_IN_ENERGY: new Set(),
    SUBSCRIPTION: new Set(),
    CAPACITY: new Set(),
    DEMAND: new Set(),
  };
  for (const { dimension, elements, spans } of scopes) {
    for (const { held: set } of spans) {
      const indexes = elements.flatMap(({ e }, i) => (holdsElement(set, i) ? [e] : []));
      for (const e of indexes) held.add(e);
      for (const e of firstMatch ? indexes.slice(0, 1) : indexes) applied[dimension].add(e);
    }
  }
  for (const dimension of ['SUBSCRIPTION', 'CAPACITY'] as const) {
    const standing = group.elements.flatMap((element, e) =>
      prices(element, dimension) ? [{ element, e }] : [],
    );
    // Their conditions depend on the contract alone (ETP-SEM-013), so any date shows them all.
    const spans = heldSpans(
      standing.map(({ element }) => element),
      dates,
      plan,
    );
    for (const { held: set } of spans) {
      const indexes = standing.flatMap(({ e }, i) => (holdsElement(set, i) ? [e] : []));
      for (const e of indexes) held.add(e);
      for (const e of firstMatch ? indexes.slice(0, 1) : indexes) applied[dimension].add(e);
    }
  }
  // The conditions of a demand select measurements (§4.7.1) and are not checked here.
  for (const [e, element] of group.elements.entries()) {
    if (!prices(element, 'DEMAND')) continue;
    held.add(e);
    if (!firstMatch || applied.DEMAND.size === 0) applied.DEMAND.add(e);
  }

  return group.elements.flatMap((element, e) => {
    const never = element.priceComponents.flatMap(({ dimension }, c) =>
      applied[dimension].has(e) ? [] : [{ dimension, c }],
    );
    const masked =
      `earlier elements of FIRST_MATCH group ${quoted(group.id)} ` +
      'apply whenever its conditions hold';
    if (never.length < element.priceComponents.length) {
      return never.map(({ dimension, c }) =>
        warning(
          'UNREACHABLE_ELEMENT',
          [...at, 'elements', e, 'priceComponents', c],
          `the ${dimension} price of element ${quoted(element.id)} never applies: ${masked}`,
        ),
      );
    }
    return [
      warning(
        'UNREACHABLE_ELEMENT',
        [...at, 'elements', e],
        `element ${quoted(element.id)} never applies: ` +
          (held.has(e) ? masked : 'its conditions hold together at no moment of the version'),
      ),
    ];
  });
}

/** NEAR_ZERO_PRICE: a non-zero price per kWh too small to be one. */
function nearZeroPrices({ componentGroups }: TariffPlanVersion, at: Tokens): LintFinding[] {
  return componentGroups.flatMap(({ elements }, g) =>
    elements.flatMap(({ priceComponents }, e) =>
      priceComponents.flatMap((component, c) => {
        if (component.dimension !== 'ENERGY' && component.dimension !== 'FEED_IN_ENERGY') return [];
        const where = [...at, 'componentGroups', g, 'elements', e, 'priceComponents', c];
        return energyPrices(component).flatMap(({ price, path }) => {
          if (price === null) return [];
          const value = new Decimal(price);
          return value.isZero() || value.abs().gte(NEAR_ZERO)
            ? []
            : [
                warning(
                  'NEAR_ZERO_PRICE',
                  [...where, ...path],
                  `price ${price} per kWh is not zero but looks like a placeholder for it`,
                ),
              ];
        });
      }),
    ),
  );
}

/**
 * CHARGED_FEED_IN: a version whose feed-in prices never pay the customer.
 * A price is what the customer pays (§9.4), so a remuneration copied with the
 * sign of its source becomes a charge. A positive price beside a negative
 * one is a two-way tariff, which charges some hours and pays others.
 */
function chargedFeedIn({ componentGroups }: TariffPlanVersion, at: Tokens): LintFinding[] {
  const feedIn = componentGroups.flatMap(({ elements }, g) =>
    elements.flatMap(({ priceComponents }, e) =>
      priceComponents.flatMap(({ dimension, price }, c) =>
        dimension === 'FEED_IN_ENERGY' && price !== null && price !== undefined
          ? [{ price: new Decimal(price), at: [g, 'elements', e, 'priceComponents', c, 'price'] }]
          : [],
      ),
    ),
  );
  const charged = feedIn.find(({ price }) => price.gt(0));
  if (charged === undefined || feedIn.some(({ price }) => price.lt(0))) return [];
  return [
    warning(
      'CHARGED_FEED_IN',
      [...at, 'componentGroups', ...charged.at],
      `price ${charged.price.toFixed()} per kWh charges the customer for the energy injected, and ` +
        'no feed-in price of the version pays it; a remuneration is negative',
    ),
  ];
}

const quoted = (id: string) => JSON.stringify(id);

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

const lastsOneMinute = ({ startTime, endTime }: LintMoment) =>
  minutes(endTime) - minutes(startTime) === 1;

/** The hours of the spans, adjacent ones joined, and the other inputs of the first. */
const describedAge = ({ from, to }: ContractAge): string =>
  from === undefined
    ? `less than ${to}`
    : `${from} or more${to === undefined ? '' : `, less than ${to}`}`;

function described(spans: readonly HeldSpan[]): string {
  const hours: { start: string; end: string }[] = [];
  for (const { moment } of spans) {
    const last = hours.at(-1);
    if (last !== undefined && moment.startTime <= last.end) last.end = moment.endTime;
    else hours.push({ start: moment.startTime, end: moment.endTime });
  }
  const {
    date,
    calendarValues = {},
    publicHoliday,
    contractTimeBand,
    contractOptions = {},
    namedTimeBands = {},
    contractAge,
  } = spans[0]!.moment;
  const inputs = [
    `on ${DAYS_OF_WEEK[Temporal.PlainDate.from(date).dayOfWeek - 1]} ${date}`,
    ...Object.entries(calendarValues).map(([calendar, { tariffDay, value }]) =>
      tariffDay === date
        ? `with ${calendar} ${value}`
        : `with ${calendar} ${value} for tariff day ${tariffDay}`,
    ),
    ...Object.entries(contractOptions).map(([id, value]) => `with option ${id} ${value}`),
    ...(publicHoliday === undefined ? [] : [`as ${publicHoliday}`]),
    ...(contractTimeBand === undefined ? [] : [`in contract band ${contractTimeBand}`]),
    ...Object.entries(namedTimeBands).map(
      ([id, inside]) => `${inside ? 'inside' : 'outside'} band ${quoted(id)}`,
    ),
    ...(contractAge === undefined ? [] : [`with a contract aged ${describedAge(contractAge)}`]),
  ];
  return (
    `at ${hours.map(({ start, end }) => `${start}-${end}`).join(', ')}; ` +
    `first example ${inputs.join(' ')}`
  );
}
