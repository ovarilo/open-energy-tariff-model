// `bun run rte:probe`: what RTE's Tempo API answers where its guide is silent.
// Needs RTE_CLIENT_ID and RTE_CLIENT_SECRET; see docs/tempo-live.md.
import { USAGE_EXIT_CODE } from './tempo-cli-common.ts';
import { runRteProbe } from './rte-probe-run.ts';

const { RTE_CLIENT_ID: clientId, RTE_CLIENT_SECRET: clientSecret } = process.env;
if (!clientId || !clientSecret) {
  console.error('rte:probe: set RTE_CLIENT_ID and RTE_CLIENT_SECRET.');
  process.exitCode = USAGE_EXIT_CODE;
} else {
  const { lines, exitCode } = await runRteProbe({
    clientId,
    clientSecret,
    fetch: globalThis.fetch,
    now: () => Temporal.Now.instant().toString(),
  });
  console.log(lines.join('\n'));
  process.exitCode = exitCode;
}
