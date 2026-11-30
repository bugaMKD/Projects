import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type ConsolidatedRelease, type ConsolidatedReleaseDraft,
  validateConsolidatedDraft, validateConsolidatedRelease,
} from '../models/ConsolidatedRelease';

export class ConsolidatedConflictError extends Error {
  constructor() { super('Consolidated release changed remotely. Refresh the list before editing.'); this.name = 'ConsolidatedConflictError'; }
}

type ParentRow = {
  owner_id: string; id: string; name: string; revision: number;
  created_at: string; updated_at: string;
};
type MemberRow = {
  owner_id: string; consolidated_id: string; source_release_id: string; position: number;
};

/** Read-only tables + transactional authenticated RPCs. No individual release writes. */
export class SupabaseConsolidatedReleaseRepository {
  constructor(private readonly client: SupabaseClient) {}

private async owner(): Promise<string> {
  const { data, error } = await this.client.auth.getUser();

  if (error) {
    throw new Error(`Cannot verify Supabase user: ${error.message}`);
  }

  if (!data.user) {
    throw new Error('Sign in to manage consolidated releases.');
  }

  return data.user.id;
}

  async list(): Promise<ConsolidatedRelease[]> {
    const owner = await this.owner();
    const [parents, members] = await Promise.all([
      this.client.from('psp_consolidated_releases')
        .select('owner_id, id, name, revision, created_at, updated_at').eq('owner_id', owner),
      this.client.from('psp_consolidated_members')
        .select('owner_id, consolidated_id, source_release_id, position').eq('owner_id', owner),
    ]);
    if (parents.error) throw new Error(`Cannot list consolidated releases: ${parents.error.message}`);
    if (members.error) throw new Error(`Cannot load consolidated source references: ${members.error.message}`);
    const rows = (parents.data ?? []) as ParentRow[];
    const joins = (members.data ?? []) as MemberRow[];
    const ids = new Set(rows.map(r => r.id));
    if (ids.size !== rows.length || rows.some(r => r.owner_id !== owner) ||
      joins.some(m => m.owner_id !== owner || !ids.has(m.consolidated_id) || !Number.isSafeInteger(m.position))) {
      throw new Error('Invalid consolidated release data returned from Supabase.');
    }
    return rows.map(row => validateConsolidatedRelease({
      id: row.id, name: row.name, revision: row.revision,
      createdAt: row.created_at, updatedAt: row.updated_at,
      sourceReleaseIds: joins.filter(m => m.consolidated_id === row.id)
        .sort((a, b) => a.position - b.position).map(m => m.source_release_id),
    })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }

  async save(
    id: string, draft: ConsolidatedReleaseDraft,
    availableIndividualReleaseIds: readonly string[], expectedRevision: number | null,
  ): Promise<ConsolidatedRelease> {
    await this.owner();
    if (typeof id !== 'string' || !id.trim()) throw new Error('Consolidated release ID is required.');
    if (expectedRevision !== null && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1))
      throw new Error('Invalid consolidated release revision.');
    const valid = validateConsolidatedDraft(draft, availableIndividualReleaseIds);
    const { data, error } = await this.client.rpc('psp_save_consolidated_release', {
      p_id: id, p_name: valid.name, p_source_release_ids: valid.sourceReleaseIds,
      p_expected_revision: expectedRevision,
    });
    if (error) {
      if (error.code === '40001' || error.code === '23505') throw new ConsolidatedConflictError();
      throw new Error(`Cannot save consolidated release: ${error.message}`);
    }
    const saved = validateConsolidatedRelease(data);
    if (saved.id !== id || saved.name !== valid.name ||
        JSON.stringify(saved.sourceReleaseIds) !== JSON.stringify(valid.sourceReleaseIds))
      throw new Error('Database confirmation differs from requested consolidated release. Reload before continuing.');
    return saved;
  }

  async delete(record: ConsolidatedRelease): Promise<void> {
    await this.owner();
    const { data, error } = await this.client.rpc('psp_delete_consolidated_release', {
      p_id: record.id, p_expected_revision: record.revision,
    });
    if (error) {
      if (error.code === '40001' || error.code === '23505') throw new ConsolidatedConflictError();
      throw new Error(`Cannot delete consolidated release: ${error.message}`);
    }
    if (data !== true) throw new Error('Database did not confirm consolidated release deletion. Refresh to verify.');
  }
}
