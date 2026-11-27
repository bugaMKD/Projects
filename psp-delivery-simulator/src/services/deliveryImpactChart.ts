import type { ReleaseChartDataset, ReleaseChartPoint } from './releaseChartData';
import type { DeliveryImpactEntry } from '../models/DeliveryImpactEntry';
import { simulateDeliveryImpact } from './deliveryImpactSimulation';

export interface ImpactChartPoint extends ReleaseChartPoint {
  simulatedOptimistic: number | null;
  simulatedRealistic: number | null;
  simulatedPessimistic: number | null;
}

export interface ImpactChartResult {
  chartData: ImpactChartPoint[];
  error: string | null;
  completionSprints: { optimistic: number | null; realistic: number | null; pessimistic: number | null } | null;
}

/**
 * Read-only overlay on the existing chart. Never changes original baseline,
 * historical actuals, or the persisted release record.
 */
export function buildDeliveryImpactChart(
  baseline: ReleaseChartDataset,
  scopeStoryPoints: number,
  actualSprintPoints: readonly number[],
  entries: readonly DeliveryImpactEntry[],
): ImpactChartResult {
  const plain = (): ImpactChartPoint[] => baseline.chartData.map(p => ({
    ...p, simulatedOptimistic: null, simulatedRealistic: null, simulatedPessimistic: null,
  }));
  // Unresolved/resolved status is independent of the specified impact window.
  // Old session-only fixtures without flags remain active for compatibility.
  entries = entries.filter(e => e.isDeleted !== true && e.isAffectingDelivery !== false);
  if (entries.length === 0) return { chartData: plain(), error: null, completionSprints: null };

  try {
    const throughput = entries.filter(e => e.mechanism === 'throughput');
    const blocked = entries.filter(e => e.mechanism === 'blockedScope');
    if (blocked.length > 1) throw new Error('Multiple blocked-scope assumptions need a team-agreed combined scope. Use one combined blocked-scope entry for this preview.');
    const boundaries = entries.map(e => e.end);
    const horizon = Math.min(500, Math.max(
      baseline.chartData.length - 1 + 20,
      actualSprintPoints.length + 50,
      Math.ceil(Math.max(0, ...boundaries)) + 30,
    ));
    const result = simulateDeliveryImpact({
      scopeStoryPoints,
      completedSprintPoints: actualSprintPoints,
      baselineThroughputs: baseline.scenarioThroughputs,
      periods: throughput.map(e => ({
        start: e.start, end: e.end, deliveryAffectedPercent: e.deliveryAffectedPercent!,
      })),
      blockedScope: blocked.length ? {
        start: blocked[0].start, end: blocked[0].end,
        blockedStoryPoints: blocked[0].blockedStoryPoints!,
      } : undefined,
      maxForecastSprints: horizon,
    });
    const bySprint = new Map(result.points.map(p => [p.sprintNumber, p]));
    const last = Math.max(baseline.chartData.length - 1, result.points.length - 1);
    const actualCount = actualSprintPoints.length;
    const chartData: ImpactChartPoint[] = [];
    for (let sprintNumber = 0; sprintNumber <= last; sprintNumber++) {
      const base = baseline.chartData[sprintNumber];
      const point = bySprint.get(sprintNumber);
      // Until the 'Now' point, actuals alone represent historical delivery.
      const showSimulation = sprintNumber >= actualCount && !!point;
      chartData.push({
        sprintNumber,
        sprint: sprintNumber === 0 ? 'Start' : `S${sprintNumber}`,
        scope: base?.scope ?? scopeStoryPoints,
        optimistic: base?.optimistic ?? (baseline.forecastStatus === 'forecastable' ? scopeStoryPoints : null),
        realistic: base?.realistic ?? (baseline.forecastStatus === 'forecastable' ? scopeStoryPoints : null),
        pessimistic: base?.pessimistic ?? (baseline.forecastStatus === 'forecastable' ? scopeStoryPoints : null),
        actual: base?.actual ?? null,
        simulatedOptimistic: showSimulation ? point.optimistic : null,
        simulatedRealistic: showSimulation ? point.realistic : null,
        simulatedPessimistic: showSimulation ? point.pessimistic : null,
      });
    }
    return { chartData, error: null, completionSprints: result.completionSprints };
  } catch (cause) {
    return { chartData: plain(), error: cause instanceof Error ? cause.message : 'Unable to calculate simulated forecast.', completionSprints: null };
  }
}
