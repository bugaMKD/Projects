import { DRAFT_VARIATION_MIN, DRAFT_VARIATION_MAX } from './DraftBaselineConfig';
import type { TeamMember } from './TeamMember';

/**
 * Mutable delivery assumptions after BL establishment. Name and historical
 * productivity deliberately do not belong here: they remain frozen in the BL.
 * Scenario lines are derived from this plan, actuals and included impacts.
 */
export interface CurrentReleasePlan {
  scopeStoryPoints: number;
  variationPercent: number;
  sprintMembers: TeamMember[];
}

const object = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const nonEmpty = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0;
const exactKeys = (x: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x, k));

/** Shared runtime validator for model saves and both JSON repositories. */
export function isValidCurrentReleasePlan(value: unknown): value is CurrentReleasePlan {
  if (!object(value) || !exactKeys(value, ['scopeStoryPoints', 'variationPercent', 'sprintMembers'])) return false;
  if (!finite(value.scopeStoryPoints) || value.scopeStoryPoints <= 0 ||
      !finite(value.variationPercent) || value.variationPercent < DRAFT_VARIATION_MIN ||
      value.variationPercent > DRAFT_VARIATION_MAX ||
      !Array.isArray(value.sprintMembers) || value.sprintMembers.length === 0) return false;
  const ids = new Set<string>();
  for (const member of value.sprintMembers) {
    if (!object(member) || !exactKeys(member, ['id', 'name', 'role', 'availableDays', 'productivity']) ||
        !nonEmpty(member.id) || !nonEmpty(member.name) ||
        (member.role !== 'SE' && member.role !== 'QA') ||
        !finite(member.availableDays) || member.availableDays < 0 ||
        !finite(member.productivity) || member.productivity < 0 || member.productivity > 1 ||
        ids.has(member.id.trim())) return false;
    ids.add(member.id.trim());
  }
  return true;
}
