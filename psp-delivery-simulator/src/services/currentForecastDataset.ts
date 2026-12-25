import { isValidCurrentReleasePlan, type CurrentReleasePlan } from '../models/CurrentReleasePlan';
import type { EstablishedBaseline } from '../models/EstablishedBaseline';
import { buildEstablishedBaselineDataset } from './establishedBaselineDataset';
import { calculateSprintForecastScenarios } from './forecastScenarios';
import { generateCumulativeForecast, ForecastHorizonError, type CumulativeForecast } from './cumulativeForecast';
import type { ReleaseChartDataset, ReleaseChartPoint } from './releaseChartData';

/** BL keys retain their original meaning. CF is a separate projection from Now. */
export interface CurrentForecastChartPoint extends ReleaseChartPoint {
  currentScope: number;
  currentOptimistic: number | null;
  currentRealistic: number | null;
  currentPessimistic: number | null;
}

export interface CurrentForecastDataset {
  chartData: CurrentForecastChartPoint[];
  nowSprint: number;
  scopeStoryPoints: number;
  completed: number;
  remaining: number;
  forecastFinishes: ReleaseChartDataset['forecastFinishes'];
  scenarioThroughputs: ReleaseChartDataset['scenarioThroughputs'];
  forecastStatus: ReleaseChartDataset['forecastStatus'];
  unavailableReason: 'no-capacity' | 'horizon-exceeded' | null;
}

/**
 * Current Forecast (CF), before delivery-impact integration.
 * - Reuse frozen historical productivity, with current scope, capacity and variation.
 * - Anchor all CF scenarios at completed actual delivery at the last completed sprint.
 * - Historical chart points are actuals and BL only; CF is null before Now.
 * - BL curves and original scope are copied from the established snapshot, never recalculated.
 * - Current scope is today's target, not a reconstructed scope history.
 * - Completion uses absolute sprint numbers, not the number of future sprints.
 * - If current scope is already met or exceeded, finish at Now; never reduce delivered SP.
 * - Zero capacity or excessive forecast horizon does not invent a completion date.
 * - Pure calculation: no persistence, no mutation of the inputs, no React dependency.
 */
export function buildCurrentForecastDataset(
  baseline: EstablishedBaseline,
  plan: CurrentReleasePlan,
  completedSprintPoints: readonly number[],
): CurrentForecastDataset {
  if (!isValidCurrentReleasePlan(plan)) throw new Error('Invalid current release plan.');
  const bl = buildEstablishedBaselineDataset(baseline, completedSprintPoints);
  const nowSprint = completedSprintPoints.length;
  const completed = bl.completed;
  if (!Number.isFinite(completed)) throw new Error('Cumulative actual delivery must be finite.');
  const scopeStoryPoints = plan.scopeStoryPoints;
  const remaining = Math.max(0, scopeStoryPoints - completed);
  const scenarios = calculateSprintForecastScenarios(baseline.historical, plan.sprintMembers, plan.variationPercent);
  const scenarioThroughputs = {
    optimistic: scenarios.optimisticStoryPointsPerSprint,
    realistic: scenarios.realisticStoryPointsPerSprint,
    pessimistic: scenarios.pessimisticStoryPointsPerSprint,
  };

  // The existing forecast generator requires starting delivery <= its scope.
  // When scope was reduced below delivered SP, use delivered SP as the internal
  // completed target so it can return the Now point without truncating actuals.
  // The chart's currentScope and public scopeStoryPoints still reflect the plan.
  const start = { startSprint: nowSprint, startingCompletedStoryPoints: completed };
  let forecast: CumulativeForecast;
  let unavailableReason: CurrentForecastDataset['unavailableReason'] = null;
  try {
    forecast = generateCumulativeForecast(Math.max(scopeStoryPoints, completed), scenarios, start);
    if (forecast.status === 'not-forecastable') unavailableReason = 'no-capacity';
  } catch (error) {
    if (!(error instanceof ForecastHorizonError)) throw error;
    unavailableReason = 'horizon-exceeded';
    forecast = {
      status: 'not-forecastable',
      scopeStoryPoints,
      completionSprints: { optimistic: null, realistic: null, pessimistic: null },
      points: [{
        sprintNumber: nowSprint, sprint: nowSprint === 0 ? 'Start' : `S${nowSprint}`,
        scope: scopeStoryPoints, optimistic: completed, realistic: completed, pessimistic: completed,
      }],
    };
  }
  const lastForecast = forecast.points[forecast.points.length - 1];
  const horizon = Math.max(bl.chartData.length - 1, lastForecast.sprintNumber);
  const blFallback = bl.forecastStatus === 'forecastable' ? baseline.release.scopeStoryPoints : null;
  // Keep completed forecast lines flat through the other series' horizon.
  // An unforecastable series instead stops at Now.
  const cfFallback = forecast.status === 'forecastable' ? lastForecast : null;
  const chartData: CurrentForecastChartPoint[] = Array.from({ length: horizon + 1 }, (_, sprintNumber) => {
    const base = bl.chartData[sprintNumber];
    const current = sprintNumber >= nowSprint
      ? forecast.points[sprintNumber - nowSprint] ?? cfFallback
      : null;
    return {
      sprintNumber,
      sprint: sprintNumber === 0 ? 'Start' : `S${sprintNumber}`,
      scope: base?.scope ?? baseline.release.scopeStoryPoints,
      optimistic: base ? base.optimistic : blFallback,
      realistic: base ? base.realistic : blFallback,
      pessimistic: base ? base.pessimistic : blFallback,
      actual: base?.actual ?? null,
      currentScope: scopeStoryPoints,
      currentOptimistic: current?.optimistic ?? null,
      currentRealistic: current?.realistic ?? null,
      currentPessimistic: current?.pessimistic ?? null,
    };
  });
  return {
    chartData, nowSprint, scopeStoryPoints, completed, remaining, scenarioThroughputs,
    forecastStatus: forecast.status,
    forecastFinishes: forecast.completionSprints,
    unavailableReason,
  };
}
