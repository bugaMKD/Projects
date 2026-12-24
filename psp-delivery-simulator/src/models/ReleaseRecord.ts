import type { DraftBaselineConfig } from './DraftBaselineConfig';
import type { HistoricalData } from './HistoricalData';
import type { TeamMember } from './TeamMember';
import type { EstablishedBaseline } from './EstablishedBaseline';
import { isValidCurrentReleasePlan, type CurrentReleasePlan } from './CurrentReleasePlan';
import { getSprintResults, validateSprintResults, type SprintResult } from './SprintResult';

/** Version for the serialized release record, not the forecasting algorithm. */
export const RELEASE_SCHEMA_VERSION = 1 as const;

export interface ReleaseInputs {
  release: DraftBaselineConfig;
  historical: HistoricalData;
  /** Planned person-days PER FUTURE SPRINT; productivity is a 0..1 fraction. */
  sprintMembers: TeamMember[];
}

export interface ReleaseMetadata {
  id: string;
  schemaVersion: typeof RELEASE_SCHEMA_VERSION;
  createdAt: string; // ISO-8601 UTC, supplied by caller
  updatedAt: string; // ISO-8601 UTC, supplied by caller
  /** Per-sprint incremental completed story points, NOT cumulative. */
  completedSprintPoints: number[];
  /** Canonical per-sprint results; absent on legacy 5.4.8 saved records. */
  sprintResults?: SprintResult[];
}

export interface DraftReleaseRecord extends ReleaseMetadata {
  baselineStatus: 'draft';
  draft: ReleaseInputs;
  establishedBaseline: null;
}

export interface EstablishedReleaseRecord extends ReleaseMetadata {
  baselineStatus: 'established';
  /** The most recently committed inputs at the moment of establishment. */
  draft: ReleaseInputs;
  /** Frozen forecast snapshot from Iteration 4.3.4a; never recalculate on load. */
  establishedBaseline: EstablishedBaseline;
  /** Optional in v1: absent means the current plan inherits the frozen BL assumptions. */
  currentPlan?: CurrentReleasePlan;
}

export type ReleaseRecord = DraftReleaseRecord | EstablishedReleaseRecord;

/** This release-record collection is the intended storage payload for Iteration 5.2. */
export interface ReleaseCollectionV1 {
  schemaVersion: typeof RELEASE_SCHEMA_VERSION;
  releases: ReleaseRecord[];
}

function freezeSnapshot<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

function equalInputs(a: ReleaseInputs, b: EstablishedBaseline): boolean {
  return a.release.releaseName === b.release.releaseName &&
    a.release.scopeStoryPoints === b.release.scopeStoryPoints &&
    a.release.variationPercent === b.release.variationPercent &&
    a.historical.deliveredStoryPoints === b.historical.deliveredStoryPoints &&
    a.historical.seEffectiveDays === b.historical.seEffectiveDays &&
    a.historical.qaEffectiveDays === b.historical.qaEffectiveDays &&
    a.sprintMembers.length === b.sprintMembers.length &&
    a.sprintMembers.every((m, i) => {
      const n = b.sprintMembers[i];
      return m.id === n.id && m.name === n.name && m.role === n.role &&
        m.availableDays === n.availableDays && m.productivity === n.productivity;
    });
}

function cloneInputs(inputs: ReleaseInputs): ReleaseInputs {
  return {
    release: { ...inputs.release },
    historical: { ...inputs.historical },
    sprintMembers: inputs.sprintMembers.map(member => ({ ...member })),
  };
}

function validateMetadata(id: string, now: string): void {
  if (!id.trim()) throw new Error('Release ID must not be empty.');
  if (!Number.isFinite(Date.parse(now))) throw new Error('Invalid release timestamp.');
}

function validateActuals(completed: readonly number[]): void {
  if (completed.some(value => !Number.isFinite(value) || value < 0)) {
    throw new Error('Actual story points must be finite and non-negative.');
  }
}

/** Caller provides a stable unique ID and timestamp; this model has no browser dependency. */
export function createDraftRelease(
  id: string,
  now: string,
  inputs: ReleaseInputs,
  completedSprintPoints: readonly number[] = [],
): DraftReleaseRecord {
  validateMetadata(id, now);
  validateActuals(completedSprintPoints);
  return {
    id,
    schemaVersion: RELEASE_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
    completedSprintPoints: [...completedSprintPoints],
    sprintResults: completedSprintPoints.map(completedStoryPoints => ({ completedStoryPoints, seEffectiveDays: null, qaEffectiveDays: null })),
    baselineStatus: 'draft',
    draft: cloneInputs(inputs),
    establishedBaseline: null,
  };
}

/** Only an explicit Save Draft action should call this; no automatic on-change writes. */
export function saveDraftRelease(
  record: DraftReleaseRecord,
  now: string,
  committedInputs: ReleaseInputs,
): DraftReleaseRecord {
  validateMetadata(record.id, now);
  return {
    ...record,
    updatedAt: now,
    draft: cloneInputs(committedInputs),
    completedSprintPoints: [...record.completedSprintPoints],
    sprintResults: getSprintResults(record),
    establishedBaseline: null,
  };
}

/**
 * The caller establishes the snapshot using Iteration 4.3.4a `establishBaseline`.
 * We copy the snapshot to protect against references being mutated elsewhere.
 * Persistence of this returned record happens automatically at the UI action in 5.4.
 */
export function establishRelease(
  record: DraftReleaseRecord,
  now: string,
  baseline: EstablishedBaseline,
): EstablishedReleaseRecord {
  validateMetadata(record.id, now);
  if (!equalInputs(record.draft, baseline)) {
    throw new Error('Cannot establish BL: snapshot inputs differ from the saved draft. Save Draft first.');
  }
  if (!baseline.forecast.points.length) throw new Error('Cannot establish an empty forecast.');
  return {
    ...record,
    updatedAt: now,
    completedSprintPoints: [...record.completedSprintPoints],
    sprintResults: getSprintResults(record),
    baselineStatus: 'established',
    draft: cloneInputs(record.draft),
    establishedBaseline: freezeSnapshot(structuredClone(baseline)),
  };
}

/**
 * Backward-compatible read: the current plan equals BL until it is explicitly
 * saved. No read-time database write or mutation of a legacy record is needed.
 */
export function getCurrentPlan(record: EstablishedReleaseRecord): CurrentReleasePlan {
  if (record.currentPlan !== undefined) return structuredClone(record.currentPlan);
  const baseline = record.establishedBaseline;
  return {
    scopeStoryPoints: baseline.release.scopeStoryPoints,
    variationPercent: baseline.release.variationPercent,
    sprintMembers: baseline.sprintMembers.map(({ id, name, role, availableDays, productivity }) =>
      ({ id, name, role, availableDays, productivity })),
  };
}

/** Effective planning inputs for the CF. Name and historical productivity stay in the BL. */
export function getCurrentReleaseInputs(record: ReleaseRecord): ReleaseInputs {
  if (record.baselineStatus === 'draft') return cloneInputs(record.draft);
  const plan = getCurrentPlan(record);
  return {
    release: {
      releaseName: record.establishedBaseline.release.releaseName,
      scopeStoryPoints: plan.scopeStoryPoints,
      variationPercent: plan.variationPercent,
    },
    historical: { ...record.establishedBaseline.historical },
    sprintMembers: plan.sprintMembers,
  };
}

/**
 * Explicit current-plan save. Never changes the immutable draft snapshot,
 * baseline curves, identity or recorded sprint results. A reduced scope may
 * be below delivered SP; actuals are never truncated to fit it.
 */
export function saveCurrentPlan(record: ReleaseRecord, now: string, plan: CurrentReleasePlan): EstablishedReleaseRecord {
  if (record.baselineStatus !== 'established') throw new Error('Establish the baseline before saving a current plan.');
  validateMetadata(record.id, now);
  if (!isValidCurrentReleasePlan(plan)) throw new Error('Invalid current release plan.');
  return {
    ...record,
    updatedAt: now,
    currentPlan: structuredClone(plan),
    completedSprintPoints: [...record.completedSprintPoints],
    ...(record.sprintResults === undefined ? {} : { sprintResults: getSprintResults(record) }),
  };
}

/** Actual delivery is independent of both Draft and Established BL. */
export function replaceReleaseActuals(
  record: ReleaseRecord,
  now: string,
  completedSprintPoints: readonly number[],
): ReleaseRecord {
  validateMetadata(record.id, now);
  validateActuals(completedSprintPoints);
  return {
    ...record,
    updatedAt: now,
    completedSprintPoints: [...completedSprintPoints],
    sprintResults: completedSprintPoints.map((completedStoryPoints, i) => ({
      ...(getSprintResults(record)[i] ?? { seEffectiveDays: null, qaEffectiveDays: null }),
      completedStoryPoints,
    })),
  };
}

/** Single explicit write of SP and actual SE/QA effort; preserves the frozen BL. */
export function replaceReleaseSprintResults(record: ReleaseRecord, now: string, results: readonly SprintResult[]): ReleaseRecord {
  validateMetadata(record.id, now);
  validateSprintResults(results);
  return { ...record, updatedAt: now, sprintResults: results.map(r => ({ ...r })),
    completedSprintPoints: results.map(r => r.completedStoryPoints) };
}
