import type { DeliveryImpactEntry } from '../models/DeliveryImpactEntry';
import { setImpactFlags, type ImpactRegister } from '../models/DeliveryImpactAudit';
import { prepareSharedImpact, applySharedImpact, type SharedTarget } from './sharedDeliveryImpact';
import type { SupabaseDeliveryImpactRepository } from '../repositories/SupabaseDeliveryImpactRepository';

export type ImpactOverviewSource = SharedTarget & { readonly completedSprints: number };
export type ImpactOverviewOwnerMap = ReadonlyMap<string, ReadonlySet<string>>;
export interface ImpactOverviewRow {
  readonly id: string;
  readonly title: string;
  readonly shared: boolean;
  readonly members: readonly { source: ImpactOverviewSource; entry: DeliveryImpactEntry }[];
  readonly inclusion: 'included' | 'excluded' | 'mixed';
  readonly disabledReason: string | null;
}

/** One row per impact identity; archived-only groups are omitted. Keep archived
 * members in the ownership check so a toggle cannot change only part of a group. */
export function buildImpactOverview(sources: readonly ImpactOverviewSource[], owners: ImpactOverviewOwnerMap): ImpactOverviewRow[] {
  const groups = new Map<string, { source: ImpactOverviewSource; entry: DeliveryImpactEntry }[]>();
  for (const source of sources) {
    for (const entry of source.register.entries) {
      const members = groups.get(entry.id) ?? [];
      members.push({ source, entry });
      groups.set(entry.id, members);
    }
  }
  return [...groups].flatMap(([id, members]): ImpactOverviewRow[] => {
    const visible = members.filter(member => !member.entry.isDeleted);
    if (!visible.length) return [];
    const allOwners = owners.get(id);
    const shared = id.startsWith('shared-') || members.length > 1 || (allOwners?.size ?? 0) > 1;
    const fullGroup = allOwners?.size === members.length && members.every(member => allOwners?.has(member.source.releaseId) === true);
    const disabledReason = !fullGroup || (shared && members.length < 2)
      ? 'Not all linked releases are present. Use a consolidation containing all owners.'
      : visible.length !== members.length ? 'Some linked entries are archived. Manage this impact in Delivery Impacts.' : null;
    const included = visible.filter(member => member.entry.isAffectingDelivery).length;
    return [{ id, title: visible[0].entry.title, shared, members: visible,
      inclusion: included === visible.length ? 'included' : included === 0 ? 'excluded' : 'mixed',
      disabledReason }];
  });
}

/** Write only inclusion, using exactly the existing per-release audit commands.
 * Recheck ownership immediately before writing to avoid a partial shared group. */
export async function saveOverviewImpactInclusion(
  row: ImpactOverviewRow, included: boolean,
  repositoryFor: (id: string) => SupabaseDeliveryImpactRepository,
  onConfirmed: (id: string, confirmed: ImpactRegister) => void,
  actor: string, at: string, auditIds: readonly string[],
): Promise<void> {
  if (row.disabledReason) throw new Error(row.disabledReason);
  const targets = row.members.map(member => member.source);
  const repository = repositoryFor(targets[0].releaseId);
  const owners = await repository.findImpactOwners([row.id]);
  const checked = buildImpactOverview(targets, owners).find(item => item.id === row.id);
  if (!checked || checked.disabledReason || checked.shared !== row.shared) {
    throw new Error('Impact ownership changed. Refresh outlook before editing.');
  }
  if (row.shared) {
    const changes = prepareSharedImpact({ action: 'set-inclusion', impactId: row.id, targets, included }, actor, at, auditIds);
    await applySharedImpact(changes,
      (id, before, after) => repositoryFor(id).apply(id, before, after, { sharedOperation: true }),
      onConfirmed);
  } else {
    const target = targets[0];
    const before = target.register;
    const after = setImpactFlags(before, row.id, { isAffectingDelivery: included }, actor, at, auditIds[0]);
    if (after !== before) onConfirmed(target.releaseId, await repository.apply(target.releaseId, before, after));
  }
}
