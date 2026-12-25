import type { ConsolidatedRelease } from '../models/ConsolidatedRelease';
import { getCurrentPlan, getCurrentReleaseInputs, type ReleaseRecord } from '../models/ReleaseRecord';
import { buildCurrentForecastDataset, type CurrentForecastDataset } from './currentForecastDataset';
import type { DeliveryImpactEntry } from '../models/DeliveryImpactEntry';
import { buildReleaseChartDataset, type ReleaseChartDataset, type ReleaseChartPoint } from './releaseChartData';
import { buildEstablishedBaselineDataset } from './establishedBaselineDataset';
import { buildDeliveryImpactChart } from './deliveryImpactChart';
import { simulateDeliveryImpact, type DeliveryImpactSimulationResult } from './deliveryImpactSimulation';
import { summarizeReleaseCapacity, type ReleaseCapacitySummary } from './releaseCapacitySummary';
import type { TeamMember } from '../models/TeamMember';

/** Computation input: the latest SAVED records and (optional) confirmed impact registers.
 * Do not pass unsaved workspace form state. Neither input nor a frozen BL is modified.
 */
export interface ConsolidatedSource {
  readonly release: ReleaseRecord;
  /** When omitted, the caller has supplied no delivery impacts for this release. */
  readonly impacts?: readonly DeliveryImpactEntry[];
}

export type ScenarioName = 'optimistic' | 'realistic' | 'pessimistic';
export type ScenarioValues = Record<ScenarioName, number | null>;
export type CompletionSprints = Record<ScenarioName, number | null>;

export interface ConsolidatedChartPoint extends ReleaseChartPoint {
  currentScope: number;
  currentOptimistic: number | null;
  currentRealistic: number | null;
  currentPessimistic: number | null;
  simulatedOptimistic: number | null;
  simulatedRealistic: number | null;
  simulatedPessimistic: number | null;
}

export interface ConsolidatedSourceResult {
  readonly releaseId: string;
  readonly releaseName: string;
  readonly scopeStoryPoints: number;
  readonly completedStoryPoints: number;
  readonly completedSprints: number;
  readonly baselineScopeStoryPoints: number;
  readonly baselineStatus: ReleaseRecord['baselineStatus'];
  readonly baseline: ReleaseChartDataset;
  readonly currentForecast: CurrentForecastDataset | null;
  readonly currentForecastError: string | null;
  readonly capacity: ReleaseCapacitySummary;
  readonly simulation: ReturnType<typeof buildDeliveryImpactChart>;
}

export interface ConsolidatedRoleCapacity {
  readonly memberCount: number;
  readonly futureAvailableDaysPerSprint: number;
  readonly futureEffectiveDaysPerSprint: number;
}

export interface ConsolidatedCapacitySummary {
  readonly se: ConsolidatedRoleCapacity;
  readonly qa: ConsolidatedRoleCapacity;
  /** Source-qualified members; names/IDs are NOT assumed globally unique. */
  readonly members: ReadonlyArray<{ sourceReleaseId: string; member: TeamMember }>;
}

export interface ConsolidatedReleaseDataset {
  readonly consolidatedReleaseId: string;
  readonly name: string;
  readonly scopeStoryPoints: number;
  readonly completedStoryPoints: number;
  readonly remainingStoryPoints: number;
  readonly baselineScopeStoryPoints: number;
  readonly allEstablished: boolean;
  readonly draftSourceCount: number;
  readonly currentCompletionSprints: CompletionSprints | null;
  readonly currentForecastError: string | null;
  readonly completedSprints: number;
  readonly capacity: ConsolidatedCapacitySummary;
  /** Sum of incremental actuals per aligned sprint, never cumulative inputs. */
  readonly sprintActuals: number[];
  readonly chartData: ConsolidatedChartPoint[];
  readonly baselineCompletionSprints: CompletionSprints;
  readonly simulatedCompletionSprints: CompletionSprints | null;
  /** An impacted source with invalid/overlapping assumptions prevents simulated aggregation. */
  readonly simulationError: string | null;
  readonly sources: ConsolidatedSourceResult[];
}

const SCENARIOS = ['optimistic', 'realistic', 'pessimistic'] as const;
const EPSILON = 1e-7;

function baselineFor(record: ReleaseRecord): ReleaseChartDataset {
  if (record.baselineStatus === 'established') {
    return buildEstablishedBaselineDataset(record.establishedBaseline, record.completedSprintPoints);
  }
  return buildReleaseChartDataset({
    originalScopeStoryPoints: record.draft.release.scopeStoryPoints,
    historical: record.draft.historical,
    originalSprintMembers: record.draft.sprintMembers,
    variationPercent: record.draft.release.variationPercent,
    completedSprintPoints: record.completedSprintPoints,
  });
}

function includedImpacts(entries: readonly DeliveryImpactEntry[]): DeliveryImpactEntry[] {
  return entries.filter(e => !e.isDeleted && e.isAffectingDelivery);
}

/** Extend a saved BL line only when its own source forecast is forecastable. */
function baselineValue(dataset: ReleaseChartDataset, scope: number, sprint: number, scenario: ScenarioName): number | null {
  const point = dataset.chartData[sprint];
  if (point) return point[scenario];
  return dataset.forecastStatus === 'forecastable' ? scope : null;
}

/** Preserve nulls: a missing team forecast is not equivalent to zero delivery. */
function sumKnown(values: readonly (number | null)[]): number | null {
  return values.every(v => v !== null && Number.isFinite(v))
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
}

function completionFromPoints(points: readonly ConsolidatedChartPoint[], scope: number, key: keyof ConsolidatedChartPoint): number | null {
  const first = points.find(point => typeof point[key] === 'number' && (point[key] as number) >= scope - EPSILON);
  return first?.sprintNumber ?? null;
}

/**
 * A read-only aggregation over 2+ INDIVIDUAL releases. Every source uses PSP's
 * current validated engine (or immutable established baseline snapshot).
 * Source membership is validated explicitly; no nested aggregates or duplicate
 * inputs are accepted. Sprint alignment is a human prerequisite, not inferred.
 */
export function aggregateConsolidatedRelease(
  consolidated: Pick<ConsolidatedRelease, 'id' | 'name' | 'sourceReleaseIds'>,
  suppliedSources: readonly ConsolidatedSource[],
): ConsolidatedReleaseDataset {
  const ids = consolidated.sourceReleaseIds;
  if (ids.length < 2 || new Set(ids).size !== ids.length) throw new Error('Consolidation requires at least two distinct individual releases.');
  if (suppliedSources.length !== ids.length || new Set(suppliedSources.map(s => s.release.id)).size !== ids.length) {
    throw new Error('Provide each selected individual release exactly once.');
  }
  const sourceMap = new Map(suppliedSources.map(s => [s.release.id, s]));
  if (ids.some(id => !sourceMap.has(id))) throw new Error('A selected individual release is missing.');

  const ordered = ids.map(id => sourceMap.get(id)!);
  // Teams own alignment. Do not fabricate missing completed-sprint actuals.
  const actualCounts = ordered.map(({ release }) => release.completedSprintPoints.length);
  if (new Set(actualCounts).size !== 1) {
    throw new Error('Participating releases have different recorded sprint counts. Align and record each completed sprint (including 0 SP) before consolidating actuals.');
  }
  const completedSprints = actualCounts[0];
  const draftSourceCount = ordered.filter(s => s.release.baselineStatus === 'draft').length;
  const allEstablished = draftSourceCount === 0;
  const allDraft = draftSourceCount === ordered.length;
  const sources: ConsolidatedSourceResult[] = ordered.map(({ release, impacts = [] }) => {
    const baseline = baselineFor(release);
    const inputs = getCurrentReleaseInputs(release);
    const scope = inputs.release.scopeStoryPoints;
    const baselineScopeStoryPoints = release.baselineStatus === 'established'
      ? release.establishedBaseline.release.scopeStoryPoints : scope;
    let currentForecast: CurrentForecastDataset | null = null;
    let currentForecastError: string | null = null;
    if (release.baselineStatus === 'established') {
      try {
        currentForecast = buildCurrentForecastDataset(release.establishedBaseline, getCurrentPlan(release), release.completedSprintPoints, impacts);
        if (currentForecast.unavailableReason) {
          currentForecastError = currentForecast.unavailableReason === 'no-capacity'
            ? 'No forecastable capacity.' : 'Forecast horizon exceeded.';
        }
      } catch (cause) {
        currentForecastError = cause instanceof Error ? cause.message : 'Unable to calculate Current Forecast.';
      }
    }
    // Retain the legacy draft preview only for an entirely draft consolidation.
    const simulation = buildDeliveryImpactChart(baseline, baselineScopeStoryPoints, release.completedSprintPoints, allDraft ? impacts : []);
    const capacity = summarizeReleaseCapacity(inputs.historical, inputs.sprintMembers);
    return {
      releaseId: release.id,
      releaseName: inputs.release.releaseName,
      baselineStatus: release.baselineStatus,
      baselineScopeStoryPoints, currentForecast, currentForecastError,
      scopeStoryPoints: scope,
      completedStoryPoints: baseline.completed,
      completedSprints,
      baseline, capacity,
      simulation,
    };
  });
  const capacityRole = (role: 'se' | 'qa'): ConsolidatedRoleCapacity => ({
    memberCount: sources.reduce((sum, s) => sum + s.capacity[role].memberCount, 0),
    futureAvailableDaysPerSprint: sources.reduce((sum, s) => sum + s.capacity[role].futureAvailableDaysPerSprint, 0),
    futureEffectiveDaysPerSprint: sources.reduce((sum, s) => sum + s.capacity[role].futureEffectiveDaysPerSprint, 0),
  });
  const capacity: ConsolidatedCapacitySummary = {
    se: capacityRole('se'), qa: capacityRole('qa'),
    members: ordered.flatMap(s => {
      const members = getCurrentReleaseInputs(s.release).sprintMembers;
      return members.map(member => ({ sourceReleaseId: s.release.id, member: { ...member } }));
    }),
  };
  const scopeStoryPoints = sources.reduce((sum, s) => sum + s.scopeStoryPoints, 0);
  const baselineScopeStoryPoints = sources.reduce((sum, s) => sum + s.baselineScopeStoryPoints, 0);
  const currentForecastError = allEstablished
    ? sources.filter(s => s.currentForecastError).map(s => `${s.releaseName}: ${s.currentForecastError}`).join('; ') || null
    : null;
  // All sources must finish: overdelivery in A cannot offset unfinished scope in B.
  const currentCompletionSprints: CompletionSprints | null = allEstablished
    ? Object.fromEntries(SCENARIOS.map(name => {
        const finishes = sources.map(s => s.currentForecast?.forecastFinishes[name] ?? null);
        return [name, finishes.every(f => f !== null) ? Math.max(...finishes.map(f => f!)) : null];
      })) as CompletionSprints
    : null;
  const completedStoryPoints = sources.reduce((sum, s) => sum + s.completedStoryPoints, 0);
  const sprintActuals = Array.from({ length: completedSprints }, (_, i) =>
    ordered.reduce((sum, source) => sum + source.release.completedSprintPoints[i], 0));
  const cumulativeActuals = [0];
  for (const actual of sprintActuals) cumulativeActuals.push(cumulativeActuals.at(-1)! + actual);

  const anyIncluded = allDraft && ordered.some(s => includedImpacts(s.impacts ?? []).length > 0);
  const failing = sources.find(s => s.simulation.error !== null);
  const simulationError = failing ? `${failing.releaseName}: ${failing.simulation.error}` : null;
  const simulations = new Map<string, DeliveryImpactSimulationResult>();
  if (anyIncluded && !simulationError) {
    for (const item of ordered) {
      // Even an unaffected team must forecast forward from its own CURRENT actuals.
      // This prevents incorrectly using its historical BL curve for the simulated overlay.
      if (includedImpacts(item.impacts ?? []).length > 0) continue;
      const source = sources.find(s => s.releaseId === item.release.id)!;
      simulations.set(item.release.id, simulateDeliveryImpact({
        scopeStoryPoints: source.scopeStoryPoints,
        completedSprintPoints: item.release.completedSprintPoints,
        baselineThroughputs: source.baseline.scenarioThroughputs,
        periods: [],
      }));
    }
  }

  const horizon = Math.max(completedSprints,
    ...sources.map(s => s.baseline.chartData.length - 1),
    ...(allEstablished ? sources.map(s => (s.currentForecast?.chartData.length ?? 1) - 1) : []),
    ...(anyIncluded && !simulationError ? sources.map(s => {
      const simulation = simulations.get(s.releaseId);
      return simulation ? simulation.points.length - 1 : s.simulation.chartData.length - 1;
    }) : []));

  const chartData: ConsolidatedChartPoint[] = Array.from({ length: horizon + 1 }, (_, sprintNumber) => {
    const baselineScenarios = Object.fromEntries(SCENARIOS.map(name => [name, sumKnown(sources.map(s =>
      baselineValue(s.baseline, s.baselineScopeStoryPoints, sprintNumber, name)))])) as ScenarioValues;
    const current = (name: ScenarioName): number | null => {
      if (!allEstablished || sprintNumber < completedSprints) return null;
      const key = `current${name[0].toUpperCase()}${name.slice(1)}` as 'currentOptimistic' | 'currentRealistic' | 'currentPessimistic';
      return sumKnown(sources.map(source => {
        const cf = source.currentForecast;
        if (!cf) return null;
        if (sprintNumber < cf.chartData.length) return cf.chartData[sprintNumber][key];
        return cf.forecastFinishes[name] !== null ? cf.chartData.at(-1)![key] : null;
      }));
    };
    const simulated = (name: ScenarioName): number | null => {
      if (!anyIncluded || simulationError || sprintNumber < completedSprints) return null;
      return sumKnown(sources.map(source => {
        const separate = simulations.get(source.releaseId);
        if (separate) {
          const value = separate.points[sprintNumber]?.[name];
          return value ?? (separate.completionSprints[name] !== null ? source.scopeStoryPoints : null);
        }
        const key = `simulated${name[0].toUpperCase()}${name.slice(1)}` as
          'simulatedOptimistic' | 'simulatedRealistic' | 'simulatedPessimistic';
        const point = source.simulation.chartData[sprintNumber];
        if (point?.[key] != null) return point[key];
        const finish = source.simulation.completionSprints?.[name];
        return finish != null && sprintNumber >= finish ? source.scopeStoryPoints : null;
      }));
    };
    return {
      sprintNumber, sprint: sprintNumber === 0 ? 'Start' : `S${sprintNumber}`,
      scope: baselineScopeStoryPoints,
      currentScope: scopeStoryPoints,
      currentOptimistic: current('optimistic'),
      currentRealistic: current('realistic'),
      currentPessimistic: current('pessimistic'),
      optimistic: baselineScenarios.optimistic,
      realistic: baselineScenarios.realistic,
      pessimistic: baselineScenarios.pessimistic,
      actual: sprintNumber <= completedSprints ? cumulativeActuals[sprintNumber] : null,
      simulatedOptimistic: simulated('optimistic'),
      simulatedRealistic: simulated('realistic'),
      simulatedPessimistic: simulated('pessimistic'),
    };
  });

  const baselineCompletionSprints: CompletionSprints = {
    optimistic: completionFromPoints(chartData, baselineScopeStoryPoints, 'optimistic'),
    realistic: completionFromPoints(chartData, baselineScopeStoryPoints, 'realistic'),
    pessimistic: completionFromPoints(chartData, baselineScopeStoryPoints, 'pessimistic'),
  };
  const simulatedCompletionSprints = anyIncluded && !simulationError ? {
    optimistic: completionFromPoints(chartData, scopeStoryPoints, 'simulatedOptimistic'),
    realistic: completionFromPoints(chartData, scopeStoryPoints, 'simulatedRealistic'),
    pessimistic: completionFromPoints(chartData, scopeStoryPoints, 'simulatedPessimistic'),
  } : null;
  return {
    consolidatedReleaseId: consolidated.id, name: consolidated.name,
    scopeStoryPoints, completedStoryPoints,
    baselineScopeStoryPoints, allEstablished, draftSourceCount, currentCompletionSprints, currentForecastError,
    remainingStoryPoints: sources.reduce((sum, s) => sum + Math.max(0, s.scopeStoryPoints - s.completedStoryPoints), 0),
    completedSprints, capacity, sprintActuals, chartData,
    baselineCompletionSprints, simulatedCompletionSprints, simulationError, sources,
  };
}
