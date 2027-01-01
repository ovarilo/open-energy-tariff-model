/**
 * Stable codes of the Open Energy Tariff Model 0.1 semantic rules (specification
 * §13): what the JSON Schemas cannot express. Codes are never reused; a test
 * ties this list to the specification's rule table.
 */
export const SEMANTIC_RULE_CODES = [
  'ETP-SEM-001',
  'ETP-SEM-002',
  'ETP-SEM-003',
  'ETP-SEM-004',
  'ETP-SEM-005',
  'ETP-SEM-006',
  'ETP-SEM-007',
  'ETP-SEM-008',
  'ETP-SEM-009',
  'ETP-SEM-010',
  'ETP-SEM-011',
  'ETP-SEM-012',
  'ETP-SEM-013',
  'ETP-SEM-014',
  'ETP-SEM-015',
  'ETP-SEM-016',
  'ETP-SEM-017',
  'ETP-SEM-018',
  'ETP-SEM-019',
  'ETP-SEM-020',
  'ETP-SEM-021',
  'ETP-SEM-022',
  'ETP-SEM-023',
  'ETP-SEM-024',
  'ETP-SEM-025',
  'ETP-SEM-026',
  'ETP-SEM-027',
  'ETP-SEM-028',
  'ETP-SEM-029',
  'ETP-SEM-030',
  'ETP-SEM-031',
  'ETP-SEM-032',
  'ETP-SEM-033',
  'ETP-SEM-034',
  'ETP-SEM-035',
  'ETP-SEM-036',
] as const;
export type SemanticRuleCode = (typeof SEMANTIC_RULE_CODES)[number];
