import type { SupabaseClient } from '@supabase/supabase-js';
import { parseDeliveryImpactEntry, type DeliveryImpactEntry } from '../models/DeliveryImpactEntry';
import type { ImpactAuditAction, ImpactAuditRecord, ImpactRegister } from '../models/DeliveryImpactAudit';
import { emptyImpactRegister } from '../models/DeliveryImpactAudit';

export class ImpactConflictError extends Error {
  constructor() { super('Delivery impact changed remotely. Reload the register before changing it.'); this.name = 'ImpactConflictError'; }
}

type ImpactRow = { owner_id: string; release_id: string; impact_id: string; payload: unknown; revision: number };
type AuditRow = {
  owner_id: string; release_id: string; impact_id: string; audit_id: string;
  version: number; action: ImpactAuditAction; changed_at: string; changed_by: string; snapshot: unknown;
};

type RpcResponse = { entry: unknown; revision: number; audit: unknown };

function checkedEntry(value: unknown, expectedId: string): DeliveryImpactEntry {
  if (!value || typeof value !== 'object') throw new Error('Invalid impact data from Supabase.');
  const candidate = value as DeliveryImpactEntry;
  const entry = parseDeliveryImpactEntry({
    title: candidate.title, category: candidate.category, mechanism: candidate.mechanism,
    start: String(candidate.start), end: String(candidate.end),
    value: String(candidate.mechanism === 'throughput' ? candidate.deliveryAffectedPercent : candidate.blockedStoryPoints),
    notes: candidate.notes, externalUrl: candidate.externalUrl ?? '',
  }, expectedId, Number.MAX_SAFE_INTEGER);
  if (candidate.id !== expectedId || typeof candidate.isActive !== 'boolean' ||
      typeof candidate.isDeleted !== 'boolean' || typeof candidate.isAffectingDelivery !== 'boolean') {
    throw new Error('Invalid impact identity or status flags returned from Supabase.');
  }
  return { ...entry, isActive: candidate.isActive, isDeleted: candidate.isDeleted,
    isAffectingDelivery: candidate.isAffectingDelivery };
}

function checkedAudit(row: AuditRow, owner: string, releaseId: string): ImpactAuditRecord {
  if (row.owner_id !== owner || row.release_id !== releaseId || !Number.isSafeInteger(row.version) || row.version < 1 ||
      !['created', 'updated', 'deleted', 'restored'].includes(row.action)) {
    throw new Error('Invalid delivery-impact audit returned from Supabase.');
  }
  return Object.freeze({ id: row.audit_id, impactId: row.impact_id, version: row.version,
    action: row.action, changedAt: row.changed_at, changedBy: row.changed_by,
    snapshot: Object.freeze(checkedEntry(row.snapshot, row.impact_id)) });
}

/**
 * Authenticated repository. Use one instance per signed-in workspace and release.
 * Changes are written using a server-side transaction/RPC, never separate writes.
 * Call load() before editing an existing impact to obtain server revisions.
 */
export class SupabaseDeliveryImpactRepository {
  private readonly knownRevisions = new Map<string, number>();
  private currentOwner: string | null = null;
  private loadedRelease: string | null = null;
  constructor(private readonly client: SupabaseClient) {}

  private async owner(): Promise<string> {
    const { data, error } = await this.client.auth.getUser();
    if (error) throw new Error(`Cannot verify Supabase session: ${error.message}`);
    if (!data.user) { this.knownRevisions.clear(); this.currentOwner = null; this.loadedRelease = null;
      throw new Error('Sign in to access delivery impacts.'); }
    if (this.currentOwner !== data.user.id) { this.knownRevisions.clear(); this.loadedRelease = null; this.currentOwner = data.user.id; }
    return data.user.id;
  }

  /** A shared ID occurs in more than one source register. The shared- prefix
   * also protects a partially-created group if a later source write failed.
   * RLS restricts this lookup to releases belonging to the signed-in owner.
   */
  async findSharedImpactIds(releaseId: string, ids: readonly string[]): Promise<string[]> {
    if (!releaseId.trim()) throw new Error('Release ID is required.');
    const releasesByImpact = await this.findImpactOwners(ids);
    return [...new Set(ids)].filter(id => id.startsWith('shared-') ||
      (releasesByImpact.get(id)?.size ?? 0) > 1);
  }

  /** Verified owner-release sets, including archived entries. Never assume that
   * the current consolidated selection contains all owners of a shared impact. */
  async findImpactOwners(ids: readonly string[]): Promise<Map<string, Set<string>>> {
    const owner = await this.owner();
    const unique = [...new Set(ids)];
    const rows: { release_id: string; impact_id: string }[] = [];
    // Keep .in queries within a practical PostgREST size limit.
    for (let i = 0; i < unique.length; i += 100) {
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await this.client.from('psp_delivery_impacts')
          .select('release_id,impact_id').eq('owner_id', owner).in('impact_id', unique.slice(i, i + 100))
          .order('impact_id').order('release_id').range(offset, offset + pageSize - 1);
        if (error) throw new Error(`Cannot verify shared-impact ownership: ${error.message}`);
        rows.push(...(data ?? []));
        if ((data?.length ?? 0) < pageSize) break;
      }
    }
    const releasesByImpact = new Map<string, Set<string>>();
    for (const row of rows) {
      const seen = releasesByImpact.get(row.impact_id) ?? new Set<string>();
      seen.add(row.release_id);
      releasesByImpact.set(row.impact_id, seen);
    }
    return releasesByImpact;
  }

  async load(releaseId: string): Promise<ImpactRegister> {
    const owner = await this.owner();
    if (!releaseId.trim()) throw new Error('Release ID is required.');
    const [impactResult, auditResult] = await Promise.all([
      this.client.from('psp_delivery_impacts').select('owner_id, release_id, impact_id, payload, revision')
        .eq('owner_id', owner).eq('release_id', releaseId),
      this.client.from('psp_delivery_impact_audit')
        .select('owner_id, release_id, impact_id, audit_id, version, action, changed_at, changed_by, snapshot')
        .eq('owner_id', owner).eq('release_id', releaseId).order('version', { ascending: true }),
    ]);
    if (impactResult.error) throw new Error(`Cannot load delivery impacts: ${impactResult.error.message}`);
    if (auditResult.error) throw new Error(`Cannot load delivery-impact history: ${auditResult.error.message}`);

    const entries: DeliveryImpactEntry[] = [];
    const nextRevisions = new Map<string, number>();
    for (const value of impactResult.data ?? []) {
      const row = value as ImpactRow;
      if (row.owner_id !== owner || row.release_id !== releaseId ||
          !Number.isSafeInteger(row.revision) || row.revision < 1 || nextRevisions.has(row.impact_id)) {
        throw new Error('Invalid or duplicate delivery-impact record.');
      }
      entries.push(checkedEntry(row.payload, row.impact_id));
      nextRevisions.set(row.impact_id, row.revision);
    }
    const audit = (auditResult.data ?? []).map(row => checkedAudit(row as AuditRow, owner, releaseId));
    for (const entry of entries) {
      const history = audit.filter(a => a.impactId === entry.id);
      const latest = history[history.length - 1];
      if (!latest || latest.version !== nextRevisions.get(entry.id) ||
          JSON.stringify(latest.snapshot) !== JSON.stringify(entry)) {
        // A mismatch should never silently load a partial / untracked change.
        // Compare field values instead of JSON key insertion order.
        if (!latest || latest.version !== nextRevisions.get(entry.id) ||
          Object.keys(entry).some(key => (latest.snapshot as unknown as Record<string, unknown>)[key] !== (entry as unknown as Record<string, unknown>)[key])) {
          throw new Error('Delivery-impact audit and current record are inconsistent.');
        }
      }
    }
    const result = emptyImpactRegister();
    // Do not advance known versions if validation fails.
    this.knownRevisions.clear();
    for (const [id, revision] of nextRevisions) this.knownRevisions.set(id, revision);
    this.loadedRelease = releaseId;
    return { ...result, entries, audit };
  }

  /** Persist exactly one previously validated domain command, with one new audit snapshot. */
  async apply(releaseId: string, before: ImpactRegister, after: ImpactRegister,
    options: { sharedOperation?: boolean } = {}): Promise<ImpactRegister> {
    await this.owner();
    if (this.loadedRelease !== releaseId) throw new Error('Load the delivery-impact register before editing.');
    if (after.audit.length !== before.audit.length + 1) throw new Error('Expected exactly one new audit entry.');
    if (before.audit.some((entry, i) => entry.id !== after.audit[i]?.id)) throw new Error('Past audit history cannot change.');
    const event = after.audit[after.audit.length - 1];
    const entry = after.entries.find(item => item.id === event.impactId);
    if (!options.sharedOperation && (await this.findSharedImpactIds(releaseId, [event.impactId])).includes(event.impactId)) {
      throw new Error('Shared Delivery Impact — Read Only. This impact affects multiple releases and must be managed from the Consolidated Workspace → Delivery Impacts → Shared Delivery Impacts.');
    }
    if (!entry || JSON.stringify(event.snapshot) !== JSON.stringify(entry)) {
      throw new Error('New audit snapshot must match the updated impact.');
    }
    const revision = event.action === 'created' ? null : this.knownRevisions.get(entry.id);
    if (event.action !== 'created' && revision === undefined) throw new Error('Unknown delivery-impact revision. Reload before editing.');
    if (event.action === 'created' && (this.knownRevisions.has(entry.id) || before.entries.some(item => item.id === entry.id))) {
      throw new Error('Impact already exists.');
    }
    const { data, error } = await this.client.rpc('psp_apply_delivery_impact', {
      p_release_id: releaseId, p_impact_id: entry.id,
      p_expected_revision: revision, p_action: event.action,
      p_payload: entry, p_audit_id: event.id,
    });
    if (error) {
      if (error.code === '40001' || error.code === '23505') throw new ImpactConflictError();
      throw new Error(`Cannot persist delivery impact: ${error.message}`);
    }
    const result = data as RpcResponse | null;
    if (!result || !Number.isSafeInteger(result.revision) || result.revision < 1) {
      throw new Error('Supabase did not confirm delivery-impact save. Reload before continuing.');
    }
    const confirmed = checkedEntry(result.entry, entry.id);
    const auditResult = result.audit as { changedAt?: string; changedBy?: string; version?: number; id?: string };
    if (!auditResult || auditResult.version !== result.revision || auditResult.id !== event.id ||
      !auditResult.changedAt || !auditResult.changedBy) throw new Error('Supabase returned incomplete audit confirmation.');
    this.knownRevisions.set(entry.id, result.revision);
    // The server owns timestamp/actor; never label local user input as verified identity.
    const persistedEvent: ImpactAuditRecord = Object.freeze({ ...event, version: result.revision,
      changedAt: auditResult.changedAt, changedBy: auditResult.changedBy,
      snapshot: Object.freeze(confirmed) });
    return { entries: after.entries.map(item => item.id === entry.id ? confirmed : item),
      audit: [...after.audit.slice(0, -1), persistedEvent] };
  }
}
