// Test-only helpers for the conformance suites: schema compilation and the
// pivot run context. Kept apart from fixtures.ts so loading a fixture does
// not pull in ajv or the reference implementation.
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import type { RunContext } from '../../scripts/conformance/runner.ts';
import { referenceImplementation } from '../../scripts/conformance/reference.ts';
import { conformanceDir } from './fixtures.ts';

/** Compiles `schema` with ajv 2020-12 in strict mode, all errors, and formats. */
export function compileSchema(schema: object) {
  // ajv ships CommonJS; under NodeNext the default import is `module.exports`.
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  return ajv.compile(schema);
}

/** Runs pivot cases of 0.1 against the reference implementation. */
export const pivotContext: RunContext = {
  baseDir: conformanceDir,
  scope: { kind: 'pivot' },
  implementation: referenceImplementation(),
};
