import type { ImpactRegister } from '../models/DeliveryImpactAudit';
import { createImpact, updateImpact, setImpactFlags, softDeleteImpact, restoreImpact } from '../models/DeliveryImpactAudit';
import type { ImpactEntryDraft, DeliveryImpactEntry } from '../models/DeliveryImpactEntry';
import { parseDeliveryImpactEntry } from '../models/DeliveryImpactEntry';

/** Identity is common across owners; impact records and audit events remain per-source. */
export type SharedAction = 'create' | 'edit' | 'archive' | 'restore' | 'set-inclusion';
export interface SharedTarget {
  readonly releaseId: string;
  readonly releaseName: string;
  readonly scopeStoryPoints: number;
  readonly register: ImpactRegister;
}
export interface SharedCommand {
  readonly action: SharedAction;
  readonly impactId: string;
  readonly targets: readonly SharedTarget[];
  readonly draft?: ImpactEntryDraft;
  readonly included?: boolean;
  readonly flags?: Pick<DeliveryImpactEntry, 'isActive' | 'isAffectingDelivery'>;
}

/** Validate ALL destinations before any network write, including team-specific blocked-scope limits.
 * Reusing the same ID is intentional and is the only cross-team linkage in v3.
 */
export function prepareSharedImpact(command: SharedCommand, actor: string, at: string, auditIds: readonly string[]): readonly { releaseId: string; before: ImpactRegister; after: ImpactRegister }[] {
  if (!command.impactId.trim()) throw new Error('Impact ID is required.');
  if (command.targets.length < 2 || new Set(command.targets.map(t => t.releaseId)).size !== command.targets.length) {
    throw new Error('Choose at least two distinct participating releases.');
  }
  if (auditIds.length !== command.targets.length || new Set(auditIds).size !== auditIds.length) throw new Error('One unique audit ID is required for each release.');
  if (!command.targets.every(t => t.releaseId.trim() && Number.isFinite(t.scopeStoryPoints) && t.scopeStoryPoints > 0)) {
    throw new Error('Source releases must have a valid scope and ID.');
  }
  if ((command.action === 'create' || command.action === 'edit') && !command.draft) throw new Error('Impact details are required.');
  if (command.action === 'set-inclusion' && typeof command.included !== 'boolean') throw new Error('Forecast inclusion must be specified.');
  return command.targets.flatMap((target, i) => {
    const before = target.register;
    const current = before.entries.find(e => e.id === command.impactId);
    if (command.action === 'create' && current) throw new Error(`Impact already exists for ${target.releaseName}.`);
    if (command.action !== 'create' && (!current || (command.action !== 'restore' && current.isDeleted))) {
      throw new Error(`The linked impact is missing or archived for ${target.releaseName}. Refresh before editing.`);
    }
    if (command.draft) parseDeliveryImpactEntry(command.draft, command.impactId, target.scopeStoryPoints);
    let after: ImpactRegister;
    switch (command.action) {
      case 'create':
        after = createImpact(before, command.draft!, target.scopeStoryPoints, command.impactId, actor, at, auditIds[i]);
        break;
      case 'edit':
        after = updateImpact(before, command.impactId, command.draft!, target.scopeStoryPoints,
          command.flags ?? { isActive: current!.isActive, isAffectingDelivery: current!.isAffectingDelivery }, actor, at, auditIds[i]);
        break;
      case 'set-inclusion':
        // A flags-only command must also permit excluding an impact whose blocked
        // scope is now larger than the saved release scope. Never rewrite assumptions.
        after = setImpactFlags(before, command.impactId, { isAffectingDelivery: command.included! }, actor, at, auditIds[i]);
        break;
      case 'archive':
        after = softDeleteImpact(before, command.impactId, actor, at, auditIds[i]);
        break;
      case 'restore':
        if (!current?.isDeleted) throw new Error(`Impact is not archived for ${target.releaseName}.`);
        after = restoreImpact(before, command.impactId, actor, at, auditIds[i]);
        break;
    }
    if (after === before && command.action === 'set-inclusion') return [];
    if (after === before) throw new Error(`No changes for ${target.releaseName}. All linked entries must be updated together.`);
    return [{ releaseId: target.releaseId, before, after }];
  });
}

/** Cross-source operations are NOT atomic with the existing per-release Supabase RPC.
 * Confirm one release at a time and preserve each confirmed result for recovery.
 */
export async function applySharedImpact(
  changes: readonly { releaseId: string; before: ImpactRegister; after: ImpactRegister }[],
  apply: (releaseId: string, before: ImpactRegister, after: ImpactRegister) => Promise<ImpactRegister>,
  onConfirmed: (releaseId: string, confirmed: ImpactRegister) => void,
): Promise<void> {
  const completed: string[] = [];
  for (const change of changes) {
    try {
      const confirmed = await apply(change.releaseId, change.before, change.after);
      onConfirmed(change.releaseId, confirmed);
      completed.push(change.releaseId);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : 'Unknown error';
      throw new Error(`Shared impact only partially saved. Confirmed releases: ${completed.join(', ') || 'none'}. Failed release: ${change.releaseId}. ${detail}. Refresh all registers and reconcile the affected releases before retrying.`);
    }
  }
}
