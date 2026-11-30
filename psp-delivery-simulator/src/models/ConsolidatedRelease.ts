/** A saved *reference set*, never a copy of source releases or their baselines. */
export interface ConsolidatedRelease {
  id: string;
  name: string;
  sourceReleaseIds: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConsolidatedReleaseDraft {
  name: string;
  sourceReleaseIds: readonly string[];
}

/** No forecast or source release changes happen in this model. */
export function validateConsolidatedDraft(
  draft: ConsolidatedReleaseDraft,
  availableIndividualReleaseIds: readonly string[],
): ConsolidatedReleaseDraft {
  const name = draft.name.trim();
  if (name.length < 1 || name.length > 160) throw new Error('Consolidated release name must be between 1 and 160 characters.');
  const ids = [...draft.sourceReleaseIds];
  if (ids.length < 2 || ids.length > 50) throw new Error('Select between 2 and 50 individual releases.');
  if (ids.some(id => typeof id !== 'string' || !id.trim())) throw new Error('Source release IDs must not be empty.');
  if (new Set(ids).size !== ids.length) throw new Error('The same release cannot be selected twice.');
  const available = new Set(availableIndividualReleaseIds);
  if (ids.some(id => !available.has(id))) throw new Error('Select only existing individual releases.');
  return { name, sourceReleaseIds: ids };
}

export function validateConsolidatedRelease(raw: unknown): ConsolidatedRelease {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid consolidated release.');
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) throw new Error('Invalid consolidated release ID.');
  if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 160) throw new Error('Invalid consolidated release name.');
  if (!Array.isArray(item.sourceReleaseIds) || item.sourceReleaseIds.length < 2 || item.sourceReleaseIds.length > 50 ||
      item.sourceReleaseIds.some(id => typeof id !== 'string' || !id.trim()) ||
      new Set(item.sourceReleaseIds).size !== item.sourceReleaseIds.length) throw new Error('Invalid source release references.');
  if (typeof item.revision !== 'number' || !Number.isSafeInteger(item.revision) || item.revision < 1) throw new Error('Invalid consolidated release revision.');
  if (typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt)) ||
      typeof item.updatedAt !== 'string' || !Number.isFinite(Date.parse(item.updatedAt))) throw new Error('Invalid consolidated release timestamps.');
  return {
    id: item.id, name: item.name, sourceReleaseIds: [...item.sourceReleaseIds], revision: item.revision,
    createdAt: item.createdAt, updatedAt: item.updatedAt,
  };
}
