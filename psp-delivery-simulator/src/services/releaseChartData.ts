import type { HistoricalData } from '../models/HistoricalData';
import type { TeamMember } from '../models/TeamMember';
import { calculateSprintForecastScenarios } from './forecastScenarios';
import { generateCumulativeForecast, ForecastHorizonError, type CumulativeForecast } from './cumulativeForecast';
import type { DeliveryImpactEntry } from '../models/DeliveryImpactEntry';
import { simulateDeliveryImpact } from './deliveryImpactSimulation';

/** Recharts-compatible structure used by the existing burn-up component. */
export interface ReleaseChartPoint {
  sprint: string;
  sprintNumber: number;
  scope: number;
  optimistic: number | null;
  realistic: number | null;
  pessimistic: number | null;
  actual: number | null;
}

export interface ReleaseChartDataInput {
  /** Original scope and capacities must be kept fixed during the release. */
  originalScopeStoryPoints: number;
  historical: HistoricalData;
  originalSprintMembers: TeamMember[];
  /** Planning assumption, not a confidence interval; default ±15%. */
  variationPercent?: number;
  /** Each entry is NEW story points completed in one finished sprint. */
  completedSprintPoints: readonly number[];
  /** Included draft assumptions shape the BL from Start, independent of actuals. */
  impactEntries?: readonly DeliveryImpactEntry[];
}

export interface ReleaseChartDataset {
  chartData: ReleaseChartPoint[];
  /** Absent on legacy calculations; explicit empty array means no included impacts. */
  baselineImpactEntries?: readonly Readonly<DeliveryImpactEntry>[];
  /** Invalid assumptions cannot be established or displayed as a valid BL. */
  forecastError?: string;
  completed: number;
  remaining: number;
  originalAtCurrentSprint: {
    optimistic: number | null;
    realistic: number | null;
    pessimistic: number | null;
  };
  forecastFinishes: {
    optimistic: number | null;
    realistic: number | null;
    pessimistic: number | null;
  };
  forecastStatus: 'forecastable' | 'not-forecastable';
  /** Realistically expected throughput and both variants (SP/sprint). */
  scenarioThroughputs: {
    optimistic: number;
    realistic: number;
    pessimistic: number;
  };
}

/**
 * Step 3.4.1: compose the EXISTING verified forecasting services and actuals.
 * This module does not modify the original baseline, UI, or actuals.
 *
 * Forecast horizon = max(last predicted completion sprint, last actual sprint).
 * When actuals extend beyond the original forecast, the original lines remain
 * flat at scope. Actuals stop at the final finished sprint, with null afterward.
 */
export function buildReleaseChartDataset(input: ReleaseChartDataInput): ReleaseChartDataset {
  for (const points of input.completedSprintPoints) {
    if (!Number.isFinite(points) || points < 0) {
      throw new Error('Completed sprint story points must be finite and non-negative.');
    }
  }

  const scenarios = calculateSprintForecastScenarios(
    input.historical,
    input.originalSprintMembers,
    input.variationPercent ?? 15,
  );
  const scope = input.originalScopeStoryPoints;
  const baselineImpactEntries = input.impactEntries?.filter(e => !e.isDeleted && e.isAffectingDelivery).map(e => ({ ...e }));
  const rates = { optimistic: scenarios.optimisticStoryPointsPerSprint, realistic: scenarios.realisticStoryPointsPerSprint,
    pessimistic: scenarios.pessimisticStoryPointsPerSprint };
  let forecast: CumulativeForecast;
  let forecastError: string | undefined;
  try {
    forecast = generateCumulativeForecast(scope, scenarios);
    if (baselineImpactEntries?.length) {
      const blocked = baselineImpactEntries.filter(e => e.mechanism === 'blockedScope');
      if (blocked.length > 1) throw new Error('Multiple blocked-scope assumptions need a team-agreed combined scope. Use one combined blocked-scope entry.');
      if (blocked.some(e => e.blockedStoryPoints !== null && e.blockedStoryPoints > scope)) {
        throw new Error('Blocked scope exceeds the draft release scope. Edit or exclude the impact before establishing BL.');
      }
      // BL plans from Start, never from actuals. Keep nominal scenario rates for CF.
      const impacted = simulateDeliveryImpact({
        scopeStoryPoints: scope, completedSprintPoints: [], baselineThroughputs: rates,
        periods: baselineImpactEntries.filter(e => e.mechanism === 'throughput').map(e => ({
          start: e.start, end: e.end, deliveryAffectedPercent: e.deliveryAffectedPercent!,
        })),
        blockedScope: blocked.length ? { start: blocked[0].start, end: blocked[0].end, blockedStoryPoints: blocked[0].blockedStoryPoints! } : undefined,
        maxForecastSprints: forecast.status === 'forecastable' ? 10000 : 0,
      });
      if (forecast.status === 'forecastable') {
        if (Object.values(impacted.completionSprints).some(finish => finish === null)) throw new ForecastHorizonError('Impacted draft BL exceeds the safe forecast horizon.');
        forecast = {
          status: 'forecastable', scopeStoryPoints: scope, completionSprints: impacted.completionSprints,
          points: impacted.points.map(p => ({ ...p, scope, optimistic: p.optimistic!, realistic: p.realistic!, pessimistic: p.pessimistic! })),
        };
      }
    }
  } catch (cause) {
    if (input.impactEntries === undefined) throw cause; // preserve legacy generator contract
    forecastError = cause instanceof Error ? cause.message : 'Unable to calculate draft baseline.';
    forecast = { status:'not-forecastable', scopeStoryPoints:scope,
      completionSprints:{optimistic:null,realistic:null,pessimistic:null},
      points:[{sprintNumber:0,sprint:'Start',scope,optimistic:0,realistic:0,pessimistic:0}] };
  }
  const actualLastSprint = input.completedSprintPoints.length;
  const lastForecastSprint = forecast.points[forecast.points.length - 1].sprintNumber;
  const horizon = Math.max(lastForecastSprint, actualLastSprint);

  const actualCumulative: number[] = [0];
  for (const points of input.completedSprintPoints) {
    actualCumulative.push(actualCumulative[actualCumulative.length - 1] + points);
  }
  const completed = actualCumulative[actualLastSprint];
  const chartData: ReleaseChartPoint[] = Array.from({ length: horizon + 1 }, (_, sprintNumber) => {
    const originalPoint = forecast.points[sprintNumber];
    // A normal forecast ends when all lines hit scope. Past that point,
    // original forecasts remain flat, even when more actuals are recorded.
    const fullyForecastable = forecast.status === 'forecastable';
    const fallback = fullyForecastable ? input.originalScopeStoryPoints : null;
    return {
      sprintNumber,
      sprint: sprintNumber === 0 ? 'Start' : `S${sprintNumber}`,
      scope: input.originalScopeStoryPoints,
      optimistic: originalPoint?.optimistic ?? fallback,
      realistic: originalPoint?.realistic ?? fallback,
      pessimistic: originalPoint?.pessimistic ?? fallback,
      actual: sprintNumber <= actualLastSprint ? actualCumulative[sprintNumber] : null,
    };
  });

  const current = chartData[actualLastSprint];
  return {
    chartData,
    ...(baselineImpactEntries === undefined ? {} : { baselineImpactEntries }),
    ...(forecastError ? { forecastError } : {}),
    completed,
    remaining: Math.max(0, input.originalScopeStoryPoints - completed),
    originalAtCurrentSprint: {
      optimistic: current.optimistic,
      realistic: current.realistic,
      pessimistic: current.pessimistic,
    },
    forecastFinishes: forecast.completionSprints,
    forecastStatus: forecast.status,
    scenarioThroughputs: {
      optimistic: scenarios.optimisticStoryPointsPerSprint,
      realistic: scenarios.realisticStoryPointsPerSprint,
      pessimistic: scenarios.pessimisticStoryPointsPerSprint,
    },
  };
}
