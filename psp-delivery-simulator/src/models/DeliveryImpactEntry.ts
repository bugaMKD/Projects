/** User-authored delivery impact assumptions; included draft entries are copied into the immutable BL. */
export type ImpactCategory = 'risk' | 'dependency' | 'impediment';
export type ImpactMechanism = 'throughput' | 'blockedScope';

export interface DeliveryImpactEntry {
  id: string;
  title: string;
  category: ImpactCategory;
  mechanism: ImpactMechanism;
  /** Sprint boundaries: 3 = end S3 / start S4; 3.5 = mid S4. */
  start: number;
  end: number;
  /** A team-agreed effective impact (0–100), never auto-summed. */
  deliveryAffectedPercent: number | null;
  blockedStoryPoints: number | null;
  notes: string;
  externalUrl: string | null;
  /** Still unresolved, independent of the simulation time window. */
  isActive: boolean;
  /** Soft-delete: item stays available in the archive and its audit remains intact. */
  isDeleted: boolean;
  /** Explicit inclusion in forecast over the defined impact window. */
  isAffectingDelivery: boolean;
}
export interface ImpactEntryDraft {
  title: string;
  category: ImpactCategory;
  mechanism: ImpactMechanism;
  start: string;
  end: string;
  value: string;
  notes: string;
  externalUrl: string;
}

/** Validation is shared by the Step 3 form and future persistence/forecast integrations. */
export function parseDeliveryImpactEntry(draft: ImpactEntryDraft, id: string, scopeStoryPoints: number): DeliveryImpactEntry {
  if (!id.trim()) throw new Error('Impact ID is required.');
  const title = draft.title.trim();
  if (!title) throw new Error('Description is required.');
  if (title.length > 160) throw new Error('Description must be 160 characters or fewer.');
  if (!['risk', 'dependency', 'impediment'].includes(draft.category)) throw new Error('Invalid impact type.');
  if (!['throughput', 'blockedScope'].includes(draft.mechanism)) throw new Error('Invalid impact mechanism.');
  const start = Number(draft.start);
  const end = Number(draft.end);
  if (!draft.start.trim() || !draft.end.trim() || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw new Error('Impact start and resolution must be valid sprint boundaries (resolution after start).');
  }
  const value = Number(draft.value);
  if (!draft.value.trim() || !Number.isFinite(value) || value < 0) throw new Error('Enter a valid impact value.');
  if (draft.mechanism === 'throughput' && value > 100) throw new Error('Delivery Impact must be between 0 and 100%.');
  if (draft.mechanism === 'blockedScope' && (!Number.isFinite(scopeStoryPoints) || scopeStoryPoints <= 0 || value > scopeStoryPoints)) {
    throw new Error('Blocked scope cannot exceed the release scope.');
  }
  const notes = draft.notes.trim();
  if (notes.length > 2000) throw new Error('Notes must be 2000 characters or fewer.');
  let externalUrl: string | null = null;
  if (draft.externalUrl.trim()) {
    try {
      const url = new URL(draft.externalUrl.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Invalid protocol');
      externalUrl = url.toString();
    } catch { throw new Error('External link must be an http:// or https:// URL.'); }
  }
  return {
    id, title, category: draft.category, mechanism: draft.mechanism, start, end,
    deliveryAffectedPercent: draft.mechanism === 'throughput' ? value : null,
    blockedStoryPoints: draft.mechanism === 'blockedScope' ? value : null,
    notes, externalUrl, isActive: true, isDeleted: false, isAffectingDelivery: true,
  };
}
