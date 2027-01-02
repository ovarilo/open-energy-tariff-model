// Alignment of the pivot v0.1 TypeScript model with its normative sources:
// every `enum` of spec/schemas/0.1 equals, in order, the matching exported
// const array, every schema enum is mapped here, and the semantic rule codes
// equal the table of the specification (§13), and the finding categories and
// those that mark a loss equal the table of §12.2. Either side drifting fails.
import { describe, expect, expectTypeOf, test } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  COMPOSITIONS,
  CONTRACT_TIME_BANDS,
  CRITERION_TYPES,
  CUSTOMER_TYPES,
  type ContractTimeBand,
  type ConversionStatus,
  CREDIT_CONDITION_TYPES,
  CREDIT_DELAY_STARTS,
  DAYS_OF_WEEK,
  ENERGY_SOURCES,
  ESTIMATED_PRICE_STATUSES,
  PRICE_CONFLICT_POLICIES,
  PRICE_CONFLICT_SETTLEMENTS,
  GREEN_DECLARATIONS,
  FINDING_CATEGORIES,
  GAP_REASONS,
  OBSERVATION_FINDING_CODES,
  METERING_PERIODS,
  OBSERVATION_STATUSES,
  POWER_UNITS,
  type ObservationFindingCode,
  type ObservationStatus,
  PRICE_BASES,
  PRICE_DIMENSIONS,
  PRICE_INDEX_FINDING_CODES,
  PRICE_INDEX_UNITS,
  PRICE_OBSERVATION_STATUSES,
  PRICE_SCOPE_PARTS,
  PRICE_SOURCE_AUTHORITIES,
  PRORATION_POLICIES,
  PUBLIC_HOLIDAY_STATUSES,
  type PriceBasis,
  REPORT_STATUSES,
  SEMANTIC_RULE_CODES,
  SOURCE_AUTHORITIES,
  SPEC_VERSION,
  SUBSCRIPTION_PERIODS,
  type SourceAuthority,
  TIER_COUNTED_ENERGIES,
  TIER_SELECTIONS,
} from '../../src/index.ts';
import { marksLoss } from '../../src/domain/conversion-report.ts';
import { REFUSED_LICENCE_KEYWORDS } from '../../src/domain/pivot-common.ts';
import { jsonFilesIn, readJson, repositoryRoot } from '../support/fixtures.ts';

const schemaDir = join(repositoryRoot, 'spec', 'schemas', '0.1');

const schemas = new Map(
  jsonFilesIn(schemaDir)
    .filter((path) => path.endsWith('.schema.json'))
    .map((path) => [basename(path), readJson(path)]),
);

/** Every `enum` keyword of a schema, keyed `<file>#<JSON Pointer of the keyword's parent>`. */
function enumsOf(file: string, node: unknown, pointer = ''): [string, unknown][] {
  if (Array.isArray(node)) return node.flatMap((item, i) => enumsOf(file, item, `${pointer}/${i}`));
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) =>
    key === 'enum'
      ? [[`${file}#${pointer}`, value] as [string, unknown]]
      : enumsOf(file, value, `${pointer}/${key}`),
  );
}

const schemaEnums = new Map([...schemas].flatMap(([file, schema]) => enumsOf(file, schema)));

const ALIGNED: Readonly<Record<string, readonly string[]>> = {
  'common.schema.json#/$defs/priceBasis': PRICE_BASES,
  'common.schema.json#/$defs/priceScope/items': PRICE_SCOPE_PARTS,
  'common.schema.json#/$defs/energyMix/properties/shares/propertyNames': ENERGY_SOURCES,
  'common.schema.json#/$defs/energyMix/properties/greenDeclaration': GREEN_DECLARATIONS,
  'common.schema.json#/$defs/conditionalCredit/properties/dueFrom': CREDIT_DELAY_STARTS,
  'common.schema.json#/$defs/creditCondition/properties/type': CREDIT_CONDITION_TYPES,
  'common.schema.json#/$defs/licence/not': REFUSED_LICENCE_KEYWORDS,
  'tariff-plan.schema.json#/$defs/applicability/properties/customerTypes/items': CUSTOMER_TYPES,
  'tariff-plan.schema.json#/$defs/criteria/items/properties/type': CRITERION_TYPES,
  'tariff-plan.schema.json#/$defs/criteria/items/if/properties/type': [
    'MEMBERSHIP',
    'OTHER_PURCHASE',
    'OTHER',
  ],
  'tariff-plan.schema.json#/$defs/componentGroup/properties/composition': COMPOSITIONS,
  'tariff-plan.schema.json#/$defs/conditions/properties/contractTimeBand': CONTRACT_TIME_BANDS,
  'tariff-plan.schema.json#/$defs/conditions/properties/publicHoliday': PUBLIC_HOLIDAY_STATUSES,
  'tariff-plan.schema.json#/$defs/conditions/properties/daysOfWeek/items': DAYS_OF_WEEK,
  'tariff-plan.schema.json#/$defs/priceComponent/properties/dimension': PRICE_DIMENSIONS,
  'tariff-plan.schema.json#/$defs/priceComponent/allOf/0/if/anyOf/1/properties/dimension': [
    'ENERGY',
    'FEED_IN_ENERGY',
    'SUBSCRIPTION',
  ],
  'tariff-plan.schema.json#/$defs/priceComponent/allOf/1/if/properties/dimension': [
    'SUBSCRIPTION',
    'CAPACITY',
    'DEMAND',
  ],
  'tariff-plan.schema.json#/$defs/priceComponent/allOf/2/if/properties/dimension': [
    'CAPACITY',
    'DEMAND',
  ],
  'resolved-schedule.schema.json#/$defs/powerCharge/properties/dimension': ['CAPACITY', 'DEMAND'],
  'tariff-plan.schema.json#/$defs/consumptionTiers/properties/selection': TIER_SELECTIONS,
  'tariff-plan.schema.json#/$defs/consumptionTiers/properties/counts': TIER_COUNTED_ENERGIES,
  'common.schema.json#/$defs/meteringPeriod': METERING_PERIODS,
  'common.schema.json#/$defs/powerUnit': POWER_UNITS,
  'common.schema.json#/$defs/subscriptionPeriod': SUBSCRIPTION_PERIODS,
  'common.schema.json#/$defs/prorationPolicy': PRORATION_POLICIES,
  'calendar-observation-snapshot.schema.json#/$defs/source/properties/authority':
    SOURCE_AUTHORITIES,
  'calendar-observation-snapshot.schema.json#/$defs/day/properties/status': OBSERVATION_STATUSES,
  'calendar-observation-snapshot.schema.json#/$defs/finding/properties/code':
    OBSERVATION_FINDING_CODES,
  'price-index-snapshot.schema.json#/$defs/index/properties/unit': PRICE_INDEX_UNITS,
  'price-index-snapshot.schema.json#/$defs/source/properties/authority': PRICE_SOURCE_AUTHORITIES,
  'price-index-snapshot.schema.json#/$defs/observation/properties/status':
    PRICE_OBSERVATION_STATUSES,
  'price-index-snapshot.schema.json#/$defs/finding/properties/code': PRICE_INDEX_FINDING_CODES,
  'price-index-snapshot.schema.json#/then/properties/observations/items/properties/status': [
    'FORECAST',
    'UNKNOWN',
  ],
  'resolved-schedule.schema.json#/$defs/priceSourceRanking/properties/onConflict':
    PRICE_CONFLICT_POLICIES,
  'resolved-schedule.schema.json#/$defs/priceConflict/properties/settledBy':
    PRICE_CONFLICT_SETTLEMENTS,
  'resolved-schedule.schema.json#/$defs/priceStatus': ESTIMATED_PRICE_STATUSES,
  'resolved-schedule.schema.json#/$defs/gap/properties/reason': GAP_REASONS,
  'conversion-report.schema.json#/properties/status': REPORT_STATUSES,
  'conversion-report.schema.json#/$defs/finding/properties/category': FINDING_CATEGORIES,
};

describe('pivot v0.1 enums', () => {
  test('finds the enums of the schemas', () => {
    expect(schemaEnums.size).toBeGreaterThan(0);
  });

  test('maps every schema enum to a const array, and only existing ones', () => {
    expect([...schemaEnums.keys()].sort()).toEqual(Object.keys(ALIGNED).sort());
  });

  test.each(Object.entries(ALIGNED))('%s equals its const array', (location, values) => {
    expect(values).toEqual(schemaEnums.get(location));
  });

  test('spec version equals the schema constant', () => {
    const common = schemas.get('common.schema.json') as {
      $defs: { specVersion: { const: string } };
    };
    expect(SPEC_VERSION).toBe(common.$defs.specVersion.const);
  });

  test('legacy unions reused by the pivot model have exactly the array members', () => {
    expectTypeOf<(typeof PRICE_BASES)[number]>().toEqualTypeOf<PriceBasis>();
    expectTypeOf<(typeof CONTRACT_TIME_BANDS)[number]>().toEqualTypeOf<ContractTimeBand>();
    expectTypeOf<(typeof OBSERVATION_STATUSES)[number]>().toEqualTypeOf<ObservationStatus>();
    expectTypeOf<(typeof SOURCE_AUTHORITIES)[number]>().toEqualTypeOf<SourceAuthority>();
    expectTypeOf<
      (typeof OBSERVATION_FINDING_CODES)[number]
    >().toEqualTypeOf<ObservationFindingCode>();
    expectTypeOf<(typeof REPORT_STATUSES)[number]>().toEqualTypeOf<ConversionStatus>();
  });
});

describe('pivot v0.1 semantic rule codes', () => {
  test('equal the codes of the rule table of the specification, in order', () => {
    const rfc = readFileSync(
      join(repositoryRoot, 'spec', 'open-energy-tariff-model-0.1.md'),
      'utf8',
    );
    const section = rfc.slice(rfc.indexOf('## 13. Semantic rules'), rfc.indexOf('## 14.'));
    const tableCodes = [...section.matchAll(/^\| (ETP-SEM-\d{3}) \|/gm)].map((m) => m[1]);
    expect(tableCodes.length).toBeGreaterThan(0);
    expect(SEMANTIC_RULE_CODES).toEqual(tableCodes);
  });
});

describe('pivot v0.1 finding categories', () => {
  const rfc = readFileSync(join(repositoryRoot, 'spec', 'open-energy-tariff-model-0.1.md'), 'utf8');
  const section = rfc.slice(rfc.indexOf('### 12.2 Findings'), rfc.indexOf('### 12.3'));
  const rows = [...section.matchAll(/^\| `([A-Z_]+)` +\|[^|]+\| (yes|no) +\|$/gm)].map(
    (m) => [m[1]!, m[2] === 'yes'] as const,
  );

  test('equal the categories of the table of the specification (§12.2), in order', () => {
    expect(rows.map(([category]) => category)).toEqual(FINDING_CATEGORIES);
  });

  test('mark a loss exactly where the table of the specification says so (§12.2)', () => {
    const marked = rows.filter(([, loss]) => loss).map(([category]) => category);
    expect(marked.length).toBeGreaterThan(0);
    // Every category of the enum and every row of the table, keyed by
    // category, so that a category missing on either side fails too.
    const verdicts = Object.fromEntries(
      FINDING_CATEGORIES.map((category) => [category, marksLoss({ category })]),
    );
    expect(verdicts).toEqual(Object.fromEntries(rows));
  });
});
