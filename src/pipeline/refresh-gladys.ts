import type { DecimalString } from '../domain/pivot-common.ts';
import type { RefreshEventSource } from '../refresh/events.ts';
import type { RefreshSubscription } from '../refresh/plan.ts';
import {
  refreshProjections,
  type RefreshProjectionsInput,
  type RefreshProjectionsResult,
} from '../refresh/refresh.ts';
import { projectGladysTariffToOcpi221, type GladysToOcpiInput } from './gladys-to-ocpi.ts';

/** A projection of a Gladys contract onto OCPI 2.2.1. */
export interface ProjectionSubscription extends RefreshSubscription {
  readonly input: Omit<GladysToOcpiInput, 'observations' | 'period' | 'ocpi'>;
  readonly ocpi: {
    readonly countryCode: string;
    readonly partyId: string;
    readonly vatRatePercent: DecimalString;
  };
}

export interface RefreshTempoProjectionsInput extends Omit<
  RefreshProjectionsInput<ProjectionSubscription>,
  'project' | 'eventSource'
> {
  /** Producer of the projection events; defaults to `energy-tariff-ocpi/tempo-refresh`. */
  readonly eventSource?: RefreshEventSource;
}

export type RefreshTempoProjectionsResult = RefreshProjectionsResult;

/** Part of the events since #31: renaming it is a change for their consumers (ADR 0006). */
const DEFAULT_EVENT_SOURCE: RefreshEventSource = { id: 'energy-tariff-ocpi/tempo-refresh' };

/** {@link refreshProjections} for Gladys contracts projected onto OCPI 2.2.1. */
export function refreshTempoProjections(
  input: RefreshTempoProjectionsInput,
): Promise<RefreshTempoProjectionsResult> {
  return refreshProjections({
    ...input,
    eventSource: input.eventSource ?? DEFAULT_EVENT_SOURCE,
    project: (subscription, { observations, lastUpdated }) =>
      projectGladysTariffToOcpi221({
        ...subscription.input,
        observations: [observations],
        period: subscription.period,
        ocpi: { ...subscription.ocpi, tariffId: subscription.tariffIdBase, lastUpdated },
      }),
  });
}
