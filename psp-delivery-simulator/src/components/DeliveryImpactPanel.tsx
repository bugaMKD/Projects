import { useEffect, useState } from 'react';
import { HeadingHelp } from './HeadingHelp';
import { type DeliveryImpactEntry, type ImpactEntryDraft } from '../models/DeliveryImpactEntry';
import { createImpact, emptyImpactRegister, historyForImpact, setImpactFlags, softDeleteImpact, restoreImpact, updateImpact, type ImpactRegister } from '../models/DeliveryImpactAudit';

const emptyDraft = (): ImpactEntryDraft => ({
  title: '', category: 'dependency', mechanism: 'throughput', start: '3', end: '5',
  value: '40', notes: '', externalUrl: '',
});
const toDraft = (entry: DeliveryImpactEntry): ImpactEntryDraft => ({
  title: entry.title, category: entry.category, mechanism: entry.mechanism,
  start: String(entry.start), end: String(entry.end),
  value: String(entry.mechanism === 'throughput' ? entry.deliveryAffectedPercent : entry.blockedStoryPoints),
  notes: entry.notes, externalUrl: entry.externalUrl ?? '',
});

const fieldStyle: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '9px 10px', border: '1px solid #cbd5e1',
  borderRadius: 7, font: 'inherit', fontSize: 13, minWidth: 0,
};
const buttonStyle: React.CSSProperties = {
  padding: '7px 10px', border: '1px solid #cbd5e1', borderRadius: 7,
  background: '#fff', color: '#334155', cursor: 'pointer', fontSize: 12, fontWeight: 600,
};
const mutedStyle: React.CSSProperties = { fontSize: 12, color: '#64748b', margin: 0 };
const categoryLabel = (category: DeliveryImpactEntry['category']) =>
  category === 'dependency' ? 'Dependency' : category === 'risk' ? 'Risk' : 'Impediment';
const impactLabel = (entry: DeliveryImpactEntry) => entry.mechanism === 'throughput'
  ? `${entry.deliveryAffectedPercent}% delivery affected` : `${entry.blockedStoryPoints} SP blocked`;
const stamp = (value: string) => new Date(value).toLocaleString();

/** Local preview by default; cloud mode uses a server-confirmed, controlled register. */
const EMPTY_REGISTER = emptyImpactRegister();
export function DeliveryImpactPanel({ scopeStoryPoints, onEntriesChange, onEditingChange, cloudMode = false,
  remoteRegister = null, onCommit, remotePending = false, remoteError = null, protectedEntryIds = [], planningLocked = false }: {
  scopeStoryPoints: number;
  /** Persist current plan assumptions before independently committing impacts. */
  planningLocked?: boolean;
  onEntriesChange?: (entries: DeliveryImpactEntry[]) => void;
  onEditingChange?: (editing: boolean) => void;
  cloudMode?: boolean;
  remoteRegister?: ImpactRegister | null;
  onCommit?: (before: ImpactRegister, after: ImpactRegister) => Promise<ImpactRegister>;
  remotePending?: boolean;
  remoteError?: string | null;
  /** Group-linked impacts are managed via the consolidated shared editor. */
  protectedEntryIds?: readonly string[];
}) {
  const [localRegister, setLocalRegister] = useState<ImpactRegister>(emptyImpactRegister);
  const register = cloudMode ? (remoteRegister ?? EMPTY_REGISTER) : localRegister;
  const entries = register.entries as DeliveryImpactEntry[];
  const isProtected = (id: string) => protectedEntryIds.includes(id);
  useEffect(() => { onEntriesChange?.(entries); }, [entries, onEntriesChange]);

  const [form, setForm] = useState<ImpactEntryDraft>(emptyDraft);
  const [formMode, setFormMode] = useState<'closed' | 'add' | 'edit'>('closed');
  useEffect(() => { onEditingChange?.(formMode !== 'closed'); }, [formMode, onEditingChange]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingActive, setEditingActive] = useState(true);
  const [editingAffecting, setEditingAffecting] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = planningLocked || busy || (cloudMode && (remoteRegister === null || remotePending));
  // The server replaces this local placeholder with the verified auth.uid and timestamp.
  const actor = cloudMode ? 'Pending server identity' : 'Local user (unverified)';

  const resetForm = () => {
    setFormMode('closed'); setEditingId(null); setForm(emptyDraft());
    setEditingActive(true); setEditingAffecting(true); setError(null);
  };
  const update = <K extends keyof ImpactEntryDraft>(key: K, value: ImpactEntryDraft[K]) => {
    setForm(current => ({ ...current, [key]: value })); setError(null);
  };
  const change = async (callback: (old: ImpactRegister, at: string, auditId: string) => ImpactRegister): Promise<boolean> => {
    if (locked) return false;
    setBusy(true);
    try {
      const next = callback(register, new Date().toISOString(), crypto.randomUUID());
      if (next !== register) {
        if (cloudMode) {
          if (!onCommit) throw new Error('Cloud save is not configured.');
          // Do NOT mutate local UI/audit on failure. The parent receives server-confirmed state.
          await onCommit(register, next);
        } else {
          setLocalRegister(next);
        }
      }
      setError(null);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Delivery impact update failed.');
      return false;
    } finally { setBusy(false); }
  };
  const add = () => {
    setForm(emptyDraft()); setEditingId(null); setEditingActive(true);
    setEditingAffecting(true); setFormMode('add'); setHistoryId(null); setError(null); setExpanded(true);
  };
  const edit = (entry: DeliveryImpactEntry) => {
    setEditingId(entry.id); setForm(toDraft(entry)); setEditingActive(entry.isActive);
    setEditingAffecting(entry.isAffectingDelivery); setFormMode('edit');
    setHistoryId(null); setError(null); setExpanded(true);
  };
  const save = () => {
    if (editingId && isProtected(editingId)) {
      setError('Shared Delivery Impact — Read Only. Use the Consolidated Workspace shared editor.');
      return;
    }
    void change((old, at, auditId) => formMode === 'edit' && editingId
      ? updateImpact(old, editingId, form, scopeStoryPoints,
        { isActive: editingActive, isAffectingDelivery: editingAffecting }, actor, at, auditId)
      : createImpact(old, form, scopeStoryPoints, crypto.randomUUID(), actor, at, auditId)).then(saved => { if (saved) resetForm(); });
  };
  const showHistory = (id: string) => {
    setHistoryId(current => current === id ? null : id);
    resetForm(); setExpanded(true);
  };
  const visible = entries.filter(e => !e.isDeleted);
  const archived = entries.filter(e => e.isDeleted);
  const included = visible.filter(e => e.isAffectingDelivery).length;
  const unresolved = visible.filter(e => e.isActive).length;
  const selectedHistory = entries.find(e => e.id === historyId);
  const history = historyId ? historyForImpact(register, historyId) : [];

  return <section className="panel psp-delivery-impact-panel" aria-label="Delivery Impact" aria-busy={locked}
    style={{ minWidth: 0, marginBottom: 20, padding: 16 }}>
    <div style={{ display:'flex', flexWrap:'wrap', gap:10, alignItems:'flex-start', justifyContent:'space-between' }}>
      <div style={{ minWidth: 0, flex:'1 1 160px' }}>
        <div style={{ color:'#172b4d', fontSize:18, fontWeight:700 }}><HeadingHelp title="Delivery Impact">
          <span>Included risks, dependencies and impediments shape the draft BL. After establishment, changes affect only CF; the frozen BL remains unchanged.</span>
          <span>{cloudMode ? 'Saved to Supabase after each confirmed change.' : 'Changes are session-only in local preview.'}</span>
        </HeadingHelp></div>
        <p style={{ ...mutedStyle, marginTop:4 }}>
          {visible.length} visible · {unresolved} unresolved · {included} included in forecast
        </p>
      </div>
      <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
        <button type="button" onClick={add} disabled={locked} style={{ ...buttonStyle, background:'#2563eb', color:'#fff', borderColor:'#2563eb' }}>+ Add impact</button>
        <button type="button" aria-expanded={expanded} aria-label={expanded ? 'Collapse Delivery Impact' : 'Expand Delivery Impact'}
          onClick={() => setExpanded(current => !current)} style={buttonStyle}>{expanded ? 'Collapse' : 'Expand'}</button>
      </div>
    </div>

    {cloudMode && remoteRegister === null && <p role="status" style={{...mutedStyle, marginTop:12}}>
      Save this release first to manage cloud delivery impacts. Cloud records cannot be edited until they load.
    </p>}
    {planningLocked && <p role="status" style={{...mutedStyle, marginTop:8}}>Save or discard current plan changes before editing delivery impacts.</p>}
    {remoteError && <p role="alert" style={{fontSize:12,color:'#b42318'}}>{remoteError}</p>}
    {entries.some(e => isProtected(e.id)) && <p role="note" style={{marginTop:12,padding:12,
      background:'#f1f5f9',border:'1px solid #cbd5e1',borderRadius:8,fontSize:13,color:'#334155'}}>
      <strong>Shared Delivery Impact — Read Only.</strong> Shared impacts affect multiple releases and cannot be
      changed here. To edit, resolve, archive, restore, or change forecast inclusion, open the
      Consolidated Workspace → Delivery Impacts → Shared Delivery Impacts. Other individual impacts remain editable.
    </p>}
    {expanded && <div style={{ marginTop:8 }}>
      <style>{`.psp-impact-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px; } .psp-impact-row { display:flex; align-items:flex-start; justify-content:space-between; flex-wrap:wrap; gap:10px; } .psp-impact-actions { display:flex; gap:6px; flex-wrap:wrap; } .psp-impact-audit-fields { display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:8px; }`}</style>
      {formMode !== 'closed' && <div aria-label={formMode === 'edit' ? 'Edit Delivery Impact' : 'Add Delivery Impact'}
        style={{ padding:14, background:'#f8fafc', border:'1px solid #cbd5e1', borderRadius:10, marginBottom:14 }}>
        <div className="psp-impact-row" style={{ alignItems:'center', marginBottom:12 }}>
          <strong style={{ fontSize:15 }}>{formMode === 'edit' ? 'Edit Delivery Impact' : 'Add Delivery Impact'}</strong>
          <button type="button" onClick={resetForm} style={buttonStyle}>Cancel</button>
        </div>
        <div className="psp-impact-grid">
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600, gridColumn:'1 / -1' }}>Description
            <input aria-label="Impact description" maxLength={160} value={form.title} onChange={e => update('title',e.target.value)} placeholder="e.g. External API not available" style={fieldStyle}/>
          </label>
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600 }}>Type
            <select aria-label="Impact type" value={form.category} onChange={e => update('category',e.target.value as ImpactEntryDraft['category'])} style={fieldStyle}>
              <option value="dependency">Dependency</option><option value="risk">Risk</option><option value="impediment">Impediment</option>
            </select>
          </label>
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600 }}>Impact mechanism
            <select aria-label="Impact mechanism" value={form.mechanism} onChange={e => update('mechanism',e.target.value as ImpactEntryDraft['mechanism'])} style={fieldStyle}>
              <option value="throughput">Delivery Impact (%)</option><option value="blockedScope">Blocked scope (SP)</option>
            </select>
          </label>
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600 }}>Starts after sprint
            <input aria-label="Impact start boundary" type="number" min="0" step="any" value={form.start} onChange={e => update('start',e.target.value)} style={fieldStyle}/>
          </label>
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600 }}>Impact ends after sprint
            <input aria-label="Impact resolution boundary" type="number" min="0" step="any" value={form.end} onChange={e => update('end',e.target.value)} style={fieldStyle}/>
          </label>
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600 }}>{form.mechanism === 'throughput' ? 'Delivery affected (%)' : 'Blocked scope (SP)'}
            <input aria-label="Impact value" type="number" min="0" max={form.mechanism === 'throughput' ? 100 : scopeStoryPoints} step="any" value={form.value} onChange={e => update('value',e.target.value)} style={fieldStyle}/>
          </label>
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600 }}>External item URL (optional)
            <input aria-label="Impact external link" type="url" value={form.externalUrl} onChange={e => update('externalUrl',e.target.value)} placeholder="https://dev.azure.com/..." style={fieldStyle}/>
          </label>
          <label style={{ display:'grid', gap:6, fontSize:13, fontWeight:600, gridColumn:'1 / -1' }}>Notes (optional)
            <textarea aria-label="Impact notes" rows={2} maxLength={2000} value={form.notes} onChange={e => update('notes',e.target.value)} placeholder="Assumptions agreed with the team" style={fieldStyle}/>
          </label>
          {formMode === 'edit' && <div style={{ gridColumn:'1 / -1', display:'flex', gap:14, flexWrap:'wrap', fontSize:13 }}>
            <label><input type="checkbox" checked={editingActive} onChange={e => setEditingActive(e.target.checked)}/> Unresolved (isActive)</label>
            <label><input type="checkbox" checked={editingAffecting} onChange={e => setEditingAffecting(e.target.checked)}/> Include impact in forecast</label>
          </div>}
        </div>
        <p style={{ ...mutedStyle, margin:'10px 0' }}>Boundary 3 = end of S3; 3.5 = halfway through S4. Resolution status and impact period are independent.</p>
        <button type="button" onClick={save} disabled={locked} style={{ ...buttonStyle, background:'#2563eb',color:'#fff',borderColor:'#2563eb',fontSize:13 }}>
          {formMode === 'edit' ? 'Save changes' : 'Add delivery impact'}
        </button>
      </div>}

      <div aria-label="Delivery impact entries" style={{ display:'grid', gap:8 }}>
        {visible.length === 0 && <p style={mutedStyle}>No delivery impacts yet.</p>}
        {visible.map(entry => <div key={entry.id} style={{ border:entry.id === editingId ? '2px solid #2563eb' : '1px solid #e2e8f0', borderRadius:9, padding:11 }}>
          <div className="psp-impact-row">
            <div style={{ minWidth:0, flex:'1 1 180px' }}>
              <div style={{ display:'flex', gap:7, flexWrap:'wrap', alignItems:'center' }}>
                <strong style={{ color:'#172b4d', fontSize:13, overflowWrap:'anywhere' }}>{entry.title}</strong>
                <span style={{ ...mutedStyle, background:entry.isActive?'#ecfdf5':'#f1f5f9',color:entry.isActive?'#166534':'#475569',padding:'2px 7px',borderRadius:20 }}>
                  {entry.isActive ? 'Unresolved' : 'Resolved'}
                </span>
              </div>
              <p style={{ ...mutedStyle, marginTop:5 }}>{categoryLabel(entry.category)} · {impactLabel(entry)} · after S{entry.start} to S{entry.end}</p>
              {isProtected(entry.id) && <p style={{...mutedStyle,marginTop:5}}>Shared impact · managed from Consolidated Workspace</p>}
              <label style={{ display:'inline-flex',gap:6,alignItems:'center',marginTop:7,fontSize:12,color:'#334155',cursor:'pointer' }}>
                <input type="checkbox" aria-label={`Include ${entry.title} in forecast`} disabled={locked || isProtected(entry.id)} checked={entry.isAffectingDelivery}
                  onChange={e => { void change((old,at,auditId) => setImpactFlags(old,entry.id,{isAffectingDelivery:e.target.checked},actor,at,auditId)); }}/>
                Included in forecast
              </label>
              {entry.externalUrl && <div style={{ marginTop:4 }}><a href={entry.externalUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize:12 }}>Open external item</a></div>}
            </div>
            <div className="psp-impact-actions">
              <button type="button" disabled={locked || isProtected(entry.id)} onClick={() => edit(entry)} style={buttonStyle}>Edit</button>
              <button type="button" aria-expanded={historyId === entry.id} onClick={() => showHistory(entry.id)} style={buttonStyle}>History</button>
              <details style={{ position:'relative' }}>
                <summary aria-label={`More actions for ${entry.title}`} style={{ ...buttonStyle, listStyle:'none',userSelect:'none' }}>More ▾</summary>
                <div style={{ display:'grid', gap:5, padding:8, marginTop:5, border:'1px solid #cbd5e1', background:'#fff', borderRadius:7, position:'absolute', right:0, top:'100%', zIndex:5, minWidth:150, boxShadow:'0 6px 18px #0f172a15' }}>
                  <button type="button" style={buttonStyle} disabled={locked || isProtected(entry.id)} onClick={() => { void change((old,at,auditId) => setImpactFlags(old,entry.id,{isActive:!entry.isActive},actor,at,auditId)); }}>
                    Mark {entry.isActive ? 'resolved' : 'unresolved'}
                  </button>
                  <button type="button" aria-label={`Remove impact ${entry.title}`} disabled={locked || isProtected(entry.id)} style={{ ...buttonStyle,color:'#b42318' }} onClick={() => {
                    if (window.confirm(`Archive "${entry.title}"? Its audit history will be retained.`)) {
                      void change((old,at,auditId) => softDeleteImpact(old,entry.id,actor,at,auditId)).then(saved => {
                        if (saved) { if (editingId === entry.id) resetForm(); if (historyId === entry.id) setHistoryId(null); }
                      });
                    }
                  }}>Archive</button>
                </div>
              </details>
            </div>
          </div>
        </div>)}
      </div>

      {error && <p role="alert" style={{ fontSize:12,color:'#b42318',margin:'10px 0' }}>{error}</p>}

      <div style={{ marginTop:8 }}>
        <button type="button" onClick={() => setShowArchived(current => !current)} aria-expanded={showArchived} style={buttonStyle}>
          {showArchived ? 'Hide' : 'Show'} archived ({archived.length})
        </button>
        {showArchived && <div aria-label="Archived delivery impacts" style={{ display:'grid',gap:7,marginTop:8 }}>
          {archived.length === 0 ? <p style={mutedStyle}>No archived items.</p> : archived.map(entry =>
            <div key={entry.id} className="psp-impact-row" style={{ padding:10,border:'1px solid #e2e8f0',borderRadius:8,alignItems:'center' }}>
              <div><strong style={{fontSize:13}}>{entry.title}</strong><p style={mutedStyle}>Archived · {categoryLabel(entry.category)}</p></div>
              <div className="psp-impact-actions">
                <button type="button" aria-label={`Unarchive impact ${entry.title}`} disabled={locked || isProtected(entry.id)} style={buttonStyle}
                  onClick={() => { void change((old,at,auditId) => restoreImpact(old,entry.id,actor,at,auditId)).then(saved => {
                    if (saved && historyId === entry.id) setHistoryId(null);
                  }); }}>Unarchive</button>
                <button type="button" onClick={() => showHistory(entry.id)} style={buttonStyle}>History</button>
              </div>
            </div>)}
        </div>}
      </div>

      {selectedHistory && <div aria-label="Delivery impact audit history" style={{ marginTop:13,padding:12,border:'1px solid #cbd5e1',borderRadius:9,background:'#f8fafc' }}>
        <div className="psp-impact-row" style={{alignItems:'center'}}>
          <div><strong>Audit history</strong><p style={{...mutedStyle, marginTop:4}}>{selectedHistory.title} · newest first · read-only</p></div>
          <button type="button" onClick={() => setHistoryId(null)} style={buttonStyle}>Close history</button>
        </div>
        <p style={{...mutedStyle, margin:'8px 0'}}>{cloudMode ? 'Supabase audit · verified user ID and server timestamp.' : 'Session-only snapshots · user identity is unverified.'}</p>
        {history.map(event => <details key={event.id} style={{borderTop:'1px solid #e2e8f0',padding:'9px 0',fontSize:12}}>
          <summary style={{cursor:'pointer',color:'#334155'}}><strong>Version {event.version}</strong> · {event.action} · {stamp(event.changedAt)} · {event.changedBy}</summary>
          <div className="psp-impact-audit-fields" style={{marginTop:9}}>
            <div><strong>Type</strong><p style={mutedStyle}>{categoryLabel(event.snapshot.category)}</p></div>
            <div><strong>Impact</strong><p style={mutedStyle}>{impactLabel(event.snapshot)}</p></div>
            <div><strong>Impact window</strong><p style={mutedStyle}>After S{event.snapshot.start} to S{event.snapshot.end}</p></div>
            <div><strong>Resolution status</strong><p style={mutedStyle}>{event.snapshot.isActive?'Unresolved':'Resolved'}</p></div>
            <div><strong>Forecast</strong><p style={mutedStyle}>{event.snapshot.isAffectingDelivery?'Included':'Excluded'}</p></div>
            <div><strong>Archived</strong><p style={mutedStyle}>{event.snapshot.isDeleted?'Yes':'No'}</p></div>
          </div>
          {event.snapshot.notes && <p style={{...mutedStyle,marginTop:9,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><strong>Notes:</strong> {event.snapshot.notes}</p>}
          {event.snapshot.externalUrl && <p style={{...mutedStyle,marginTop:6,overflowWrap:'anywhere'}}><strong>External URL:</strong> {event.snapshot.externalUrl}</p>}
          <p style={{...mutedStyle,marginTop:6}}><strong>Description:</strong> {event.snapshot.title}</p>
        </details>)}
      </div>}
    </div>}
  </section>;
}
