/**
 * Delivery Impact Simulation — first, isolated calculation slice.
 * Does not change the persisted release record or established baseline.
 * All period coordinates are sprint boundaries: 3 = end of S3 / start of S4,
 * 3.5 = halfway through S4. Both fractional and whole sprints are supported.
 */
export interface DeliveryImpactPeriod {
  start: number;
  end: number;
  /** User-agreed EFFECTIVE impact, not the sum of individual risk percentages. */
  deliveryAffectedPercent: number;
}

/** Scope unavailable until a dependency is resolved. Coordinates are sprint boundaries.
 * If delivery has already passed the nominal unblocked ceiling, it is preserved.
 * One blocked-scope event is supported in this iteration; multiple events need
 * explicit overlap and scope-intersection rules.
 */
export interface BlockedScopePeriod {
  start: number;
  end: number;
  blockedStoryPoints: number;
}

export interface SimulatedPoint {
  sprintNumber: number;
  sprint: string;
  optimistic: number | null;
  realistic: number | null;
  pessimistic: number | null;
}

export interface DeliveryImpactSimulationInput {
  scopeStoryPoints: number;
  /** Historical actuals are incremental per completed sprint. */
  completedSprintPoints: readonly number[];
  /** Base scenario rates (SP/sprint): immutable BL for the legacy preview, current plan for CF. */
  baselineThroughputs: Readonly<{
    optimistic: number;
    realistic: number;
    pessimistic: number;
  }>;
  /** Non-overlapping effective-impact periods. Overlaps require team agreement first. */
  periods: readonly DeliveryImpactPeriod[];
  /** Optional blocked scope; unaffected work continues until exhausted. */
  blockedScope?: BlockedScopePeriod;
  maxForecastSprints?: number;
}

export interface DeliveryImpactSimulationResult {
  points: SimulatedPoint[];
  completionSprints: { optimistic: number | null; realistic: number | null; pessimistic: number | null };
}

const EPSILON = 1e-8;

function validate(input: DeliveryImpactSimulationInput): DeliveryImpactPeriod[] {
  if (!Number.isFinite(input.scopeStoryPoints) || input.scopeStoryPoints <= 0) throw new Error('Scope must be positive.');
  if (input.completedSprintPoints.some(v => !Number.isFinite(v) || v < 0)) throw new Error('Invalid sprint actuals.');
  if (Object.values(input.baselineThroughputs).some(v => !Number.isFinite(v) || v < 0)) throw new Error('Invalid baseline throughput.');
  const periods = input.periods.map(p => ({ ...p })).sort((a, b) => a.start - b.start);
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    if (!Number.isFinite(p.start) || !Number.isFinite(p.end) || p.start < 0 || p.end <= p.start ||
        !Number.isFinite(p.deliveryAffectedPercent) || p.deliveryAffectedPercent < 0 || p.deliveryAffectedPercent > 100) {
      throw new Error('Invalid delivery impact period.');
    }
    if (i > 0 && periods[i - 1].end > p.start + EPSILON) {
      throw new Error('Overlapping impact periods: agree an effective combined percentage for the overlap.');
    }
  }
  const block = input.blockedScope;
  if (block && (!Number.isFinite(block.start) || !Number.isFinite(block.end) ||
      block.start < 0 || block.end <= block.start ||
      !Number.isFinite(block.blockedStoryPoints) || block.blockedStoryPoints < 0 ||
      block.blockedStoryPoints > input.scopeStoryPoints)) {
    throw new Error('Invalid blocked scope period.');
  }
  return periods;
}

function forecastAtTime(
  fromTime: number,
  toTime: number,
  startingPoints: number,
  velocity: number,
  scope: number,
  periods: readonly DeliveryImpactPeriod[],
  block: BlockedScopePeriod | undefined,
  blockState: { ceiling: number | null },
): number {
  if (startingPoints >= scope) return startingPoints;
  let value = startingPoints;
  let cursor = fromTime;
  // Integrate piecewise-constant delivery capacity over fractional sprint intervals.
  const boundaries = [fromTime, toTime, ...periods.flatMap(p => [p.start, p.end]),
    ...(block ? [block.start, block.end] : [])]
    .filter(x => x > fromTime && x < toTime).sort((a,b) => a-b);
  boundaries.push(toTime);
  for (const next of boundaries) {
    if (next <= cursor) continue;
    const middle = (cursor + next) / 2;
    const impact = periods.find(p => p.start <= middle && middle < p.end)?.deliveryAffectedPercent ?? 0;
    const potential = Math.min(scope, value + (next-cursor) * velocity * (1-impact/100));
    if (block && block.start <= middle && middle < block.end) {
      // Capture the available unblocked scope when the dependency becomes active.
      // The ceiling stays constant until resolution, even across multiple sprints.
      if (blockState.ceiling === null) blockState.ceiling = Math.max(scope - block.blockedStoryPoints, value);
      value = Math.min(potential, blockState.ceiling);
    } else {
      value = potential;
    }
    cursor = next;
  }
  return value;
}

/** Forecast from the last completed sprint, preserving all actuals and baseline assumptions. */
export function simulateDeliveryImpact(input: DeliveryImpactSimulationInput): DeliveryImpactSimulationResult {
  const periods = validate(input);
  const actualCount = input.completedSprintPoints.length;
  const delivered = input.completedSprintPoints.reduce((sum, v) => sum + v, 0);
  const cap = input.maxForecastSprints ?? 500;
  if (!Number.isSafeInteger(cap) || cap < actualCount || cap - actualCount > 10000) throw new Error('Invalid forecast horizon.');
  const names = ['optimistic', 'realistic', 'pessimistic'] as const;
  const values: Record<(typeof names)[number], number> = {
    optimistic: delivered, realistic: delivered, pessimistic: delivered,
  };
  const finishes: DeliveryImpactSimulationResult['completionSprints'] = {
    optimistic: delivered >= input.scopeStoryPoints ? actualCount : null,
    realistic: delivered >= input.scopeStoryPoints ? actualCount : null,
    pessimistic: delivered >= input.scopeStoryPoints ? actualCount : null,
  };
  const blockStates: Record<(typeof names)[number], { ceiling: number | null }> = {
    optimistic: { ceiling: null }, realistic: { ceiling: null }, pessimistic: { ceiling: null },
  };
  const points: SimulatedPoint[] = [];
  const actualCumulative = [0];
  for (const deliveredThisSprint of input.completedSprintPoints) actualCumulative.push(actualCumulative.at(-1)! + deliveredThisSprint);
  for (let sprint = 0; sprint <= cap; sprint++) {
    if (sprint <= actualCount) {
      for (const name of names) values[name] = actualCumulative[sprint];
    } else {
      for (const name of names) {
        if (finishes[name] !== null) continue;
        const previous = values[name];
        values[name] = forecastAtTime(sprint-1,sprint,previous,input.baselineThroughputs[name],input.scopeStoryPoints,periods,input.blockedScope,blockStates[name]);
        if (values[name] >= input.scopeStoryPoints - EPSILON) {
          values[name] = input.scopeStoryPoints;
          finishes[name] = sprint;
        }
      }
    }
    points.push({sprintNumber:sprint,sprint:sprint === 0 ? 'Start' : `S${sprint}`,
      optimistic: values.optimistic, realistic: values.realistic, pessimistic: values.pessimistic});
    if (sprint >= actualCount && names.every(name => finishes[name] !== null)) break;
  }
  return {points,completionSprints:finishes};
}
