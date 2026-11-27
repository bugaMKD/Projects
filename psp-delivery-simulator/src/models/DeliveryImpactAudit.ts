import { parseDeliveryImpactEntry, type DeliveryImpactEntry, type ImpactEntryDraft } from './DeliveryImpactEntry';

export type ImpactAuditAction = 'created' | 'updated' | 'deleted' | 'restored';
export interface ImpactAuditRecord {
  readonly id: string;
  readonly impactId: string;
  readonly version: number;
  readonly action: ImpactAuditAction;
  readonly changedAt: string;
  readonly changedBy: string;
  readonly snapshot: Readonly<DeliveryImpactEntry>;
}
export interface ImpactRegister {
  readonly entries: readonly DeliveryImpactEntry[];
  readonly audit: readonly ImpactAuditRecord[];
}
export const emptyImpactRegister = (): ImpactRegister => ({ entries: [], audit: [] });

/** A single immutable audit snapshot per successful command. Caller supplies identity/time/IDs. */
function append(register: ImpactRegister, entry: DeliveryImpactEntry, action: ImpactAuditAction, actor: string, at: string, auditId: string): ImpactRegister {
  if (!actor.trim()) throw new Error('Audit actor is required.');
  if (!auditId.trim() || register.audit.some(r => r.id === auditId)) throw new Error('Audit ID must be unique.');
  if (!Number.isFinite(Date.parse(at))) throw new Error('Invalid audit timestamp.');
  const previous = register.audit.filter(r => r.impactId === entry.id);
  const version = previous.length ? Math.max(...previous.map(r => r.version)) + 1 : 1;
  const frozenSnapshot = Object.freeze({ ...entry });
  const event = Object.freeze({ id: auditId, impactId: entry.id, version, action, changedAt: at, changedBy: actor, snapshot: frozenSnapshot });
  return { entries: register.entries.map(e => e.id === entry.id ? { ...entry } : e), audit: [...register.audit, event] };
}
export function createImpact(register: ImpactRegister, draft: ImpactEntryDraft, scope: number, id: string, actor: string, at: string, auditId: string): ImpactRegister {
  if (register.entries.some(e => e.id === id)) throw new Error('Impact ID already exists.');
  const entry = parseDeliveryImpactEntry(draft, id, scope);
  const next = { entries: [...register.entries, entry], audit: register.audit };
  return append(next, entry, 'created', actor, at, auditId);
}
export function updateImpact(register: ImpactRegister, id: string, draft: ImpactEntryDraft, scope: number, flags: Pick<DeliveryImpactEntry, 'isActive' | 'isAffectingDelivery'>, actor: string, at: string, auditId: string): ImpactRegister {
  const current = requireImpact(register, id);
  const parsed = parseDeliveryImpactEntry(draft, id, scope);
  const entry = { ...parsed, isActive: flags.isActive, isAffectingDelivery: flags.isAffectingDelivery, isDeleted: false };
  if (equalEntry(current, entry)) return register;
  return append(register, entry, 'updated', actor, at, auditId);
}
export function setImpactFlags(register: ImpactRegister, id: string, flags: Partial<Pick<DeliveryImpactEntry, 'isActive' | 'isAffectingDelivery'>>, actor: string, at: string, auditId: string): ImpactRegister {
  const current = requireImpact(register, id);
  const updated = { ...current, ...flags };
  if (equalEntry(current, updated)) return register;
  return append(register, updated, 'updated', actor, at, auditId);
}
export function softDeleteImpact(register: ImpactRegister, id: string, actor: string, at: string, auditId: string): ImpactRegister {
  const current = requireImpact(register, id);
  const deleted = { ...current, isDeleted: true };
  return append(register, deleted, 'deleted', actor, at, auditId);
}
/** Restore archived entry without changing either independent status flag or any impact assumptions. */
export function restoreImpact(register: ImpactRegister, id: string, actor: string, at: string, auditId: string): ImpactRegister {
  const current = register.entries.find(e => e.id === id);
  if (!current || !current.isDeleted) throw new Error('Archived register item not found.');
  return append(register, { ...current, isDeleted: false }, 'restored', actor, at, auditId);
}
export function historyForImpact(register: ImpactRegister, id: string): readonly ImpactAuditRecord[] {
  return register.audit.filter(r => r.impactId === id).sort((a, b) => b.version - a.version);
}
function requireImpact(register: ImpactRegister, id: string): DeliveryImpactEntry {
  const current = register.entries.find(e => e.id === id);
  if (!current || current.isDeleted) throw new Error('Active register item not found.');
  return current;
}
function equalEntry(a: DeliveryImpactEntry, b: DeliveryImpactEntry): boolean {
  return (Object.keys(a) as Array<keyof DeliveryImpactEntry>).every(k => a[k] === b[k]);
}
