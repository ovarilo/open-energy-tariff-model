/**
 * A scripted step: a response (cloned per call, so the last step can repeat),
 * an error to reject with, `'hang'` until the request is aborted, or a factory
 * that builds a fresh response per call, for bodies that cannot be replayed.
 */
export type ScriptedStep = Response | Error | 'hang' | (() => Response);

export interface ScriptedCall {
  readonly url: string;
  readonly init: RequestInit;
  readonly headers: Headers;
}

/** Fake fetch answering each call with the next scripted step; the last step repeats. */
export function scriptedFetch(steps: readonly ScriptedStep[]) {
  const calls: ScriptedCall[] = [];
  const fetch = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {}, headers: new Headers(init?.headers) });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step === undefined) return Promise.reject(new Error('unexpected request'));
    if (step === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    if (typeof step === 'function') return Promise.resolve(step());
    return step instanceof Error ? Promise.reject(step) : Promise.resolve(step.clone());
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

/** A sleep that resolves at once and records every requested delay. */
export function recordingSleep() {
  const delays: number[] = [];
  const sleep = (ms: number) => {
    delays.push(ms);
    return Promise.resolve();
  };
  return { sleep, delays };
}
