import { useEffect, useState } from 'react';
import { type DeliveryImpactEntry, type ImpactEntryDraft } from '../models/DeliveryImpactEntry';
import { createImpact, emptyImpactRegister, historyForImpact, setImpactFlags, softDeleteImpact, updateImpact, type ImpactRegister } from '../models/DeliveryImpactAudit';

const emptyDraft = (): ImpactEntryDraft => ({
  title: '', category: 'dependency', mechanism: 'throughput', start: '3', end: '5',
  value: '40', notes: '', externalUrl: '',
});
const toDraft = (e: DeliveryImpactEntry): ImpactEntryDraft => ({
  title:e.title, category:e.category, mechanism:e.mechanism, start:String(e.start), end:String(e.end),
  value:String(e.mechanism === 'throughput' ? e.deliveryAffectedPercent : e.blockedStoryPoints),
  notes:e.notes, externalUrl:e.externalUrl ?? '',
});

/** Session-only impact register. Step 5 will persist records and snapshots atomically. */
export function DeliveryImpactPanel({ scopeStoryPoints, onEntriesChange }: { scopeStoryPoints: number; onEntriesChange?: (entries: DeliveryImpactEntry[]) => void }) {
  const [register, setRegister] = useState<ImpactRegister>(emptyImpactRegister);
  const entries = register.entries as DeliveryImpactEntry[];
  useEffect(() => { onEntriesChange?.(entries); }, [entries, onEntriesChange]);
  const [form, setForm] = useState<ImpactEntryDraft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingActive, setEditingActive] = useState(true);
  const [editingAffecting, setEditingAffecting] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const actor = 'Local user (unverified)'; // Replace with verified auth identity in Step 5.
  const fieldStyle: React.CSSProperties = { width:'100%', boxSizing:'border-box', padding:'8px 10px', border:'1px solid #cbd5e1', borderRadius:6, font:'inherit', fontSize:13 };
  const actionStyle: React.CSSProperties = { padding:'6px 10px', border:'1px solid #cbd5e1', borderRadius:6, background:'#fff', cursor:'pointer' };
  const update = <K extends keyof ImpactEntryDraft>(key: K, value: ImpactEntryDraft[K]) => { setForm(v => ({...v,[key]:value})); setError(null); };
  const resetForm = () => { setEditingId(null); setForm(emptyDraft()); setEditingActive(true); setEditingAffecting(true); setError(null); };
  const change = (callback: (old: ImpactRegister, at: string, auditId: string) => ImpactRegister) => {
    try {
      // Use current register synchronously so validation errors are shown here.
      const updated = callback(register, new Date().toISOString(), crypto.randomUUID());
      setRegister(updated);
      setError(null);
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Delivery impact update failed.'); return false; }
  };
  const save = () => {
    const ok = change((old, at, auditId) => editingId
      ? updateImpact(old, editingId, form, scopeStoryPoints, {isActive:editingActive,isAffectingDelivery:editingAffecting}, actor, at, auditId)
      : createImpact(old, form, scopeStoryPoints, crypto.randomUUID(), actor, at, auditId));
    if (ok) resetForm();
  };
  const edit = (e: DeliveryImpactEntry) => {
    setEditingId(e.id); setForm(toDraft(e)); setEditingActive(e.isActive); setEditingAffecting(e.isAffectingDelivery);
    setError(null);
  };
  const available = entries.filter(e => !e.isDeleted);
  const archived = entries.filter(e => e.isDeleted);
  const history = historyId ? historyForImpact(register, historyId) : [];
  return <section className="panel psp-delivery-impact-panel" aria-label="Delivery Impact" style={{ marginBottom:20, minWidth:0 }}>
    <div className="section-heading"><div className="eyebrow">Scenario assumptions · Preview</div><h2>Delivery Impact</h2>
      <p>Risks, dependencies and impediments. Each change creates a session-only audit snapshot; save-to-release comes in Step 5.</p></div>
    <h3 style={{fontSize:14,margin:'12px 0'}}>{editingId ? 'Edit Delivery Impact' : 'Add Delivery Impact'}</h3>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12,alignItems:'end'}}>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600,gridColumn:'1 / -1'}}>Description
        <input aria-label="Impact description" maxLength={160} value={form.title} onChange={e => update('title',e.target.value)} placeholder="e.g. External API not available" style={fieldStyle}/>
      </label>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Type
        <select aria-label="Impact type" value={form.category} onChange={e => update('category',e.target.value as ImpactEntryDraft['category'])} style={fieldStyle}>
          <option value="dependency">Dependency</option><option value="risk">Risk</option><option value="impediment">Impediment</option>
        </select>
      </label>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Impact mechanism
        <select aria-label="Impact mechanism" value={form.mechanism} onChange={e => update('mechanism',e.target.value as ImpactEntryDraft['mechanism'])} style={fieldStyle}>
          <option value="throughput">Delivery Impact (%)</option><option value="blockedScope">Blocked scope (SP)</option>
        </select>
      </label>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Starts after sprint
        <input aria-label="Impact start boundary" type="number" min="0" step="any" value={form.start} onChange={e => update('start',e.target.value)} style={fieldStyle}/>
      </label>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Resolved after sprint (impact end)
        <input aria-label="Impact resolution boundary" type="number" min="0" step="any" value={form.end} onChange={e => update('end',e.target.value)} style={fieldStyle}/>
      </label>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>{form.mechanism === 'throughput' ? 'Delivery affected (%)' : 'Blocked scope (SP)'}
        <input aria-label="Impact value" type="number" min="0" max={form.mechanism === 'throughput' ? 100 : scopeStoryPoints} step="any" value={form.value} onChange={e => update('value',e.target.value)} style={fieldStyle}/>
      </label>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>External item URL (optional)
        <input aria-label="Impact external link" type="url" value={form.externalUrl} onChange={e => update('externalUrl',e.target.value)} placeholder="https://dev.azure.com/..." style={fieldStyle}/>
      </label>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600,gridColumn:'1 / -1'}}>Notes (optional)
        <textarea aria-label="Impact notes" rows={2} maxLength={2000} value={form.notes} onChange={e => update('notes',e.target.value)} placeholder="Assumptions agreed with the team" style={fieldStyle}/>
      </label>
      {editingId && <div style={{gridColumn:'1 / -1',display:'flex',flexWrap:'wrap',gap:14,fontSize:13}}>
        <label><input type="checkbox" checked={editingActive} onChange={e => setEditingActive(e.target.checked)}/> Unresolved (isActive)</label>
        <label><input type="checkbox" checked={editingAffecting} onChange={e => setEditingAffecting(e.target.checked)}/> Include impact in forecast</label>
      </div>}
    </div>
    <p style={{fontSize:12,color:'#64738b',marginTop:10}}>Sprint boundaries: 3 = end S3; 3.5 = halfway through S4. Resolution status and impact period are independent. Multiple overlapping impacts require a team-agreed combined assumption.</p>
    {error && <p role="alert" style={{color:'#b42318'}}>{error}</p>}
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
      <button type="button" onClick={save} style={{border:0,borderRadius:8,padding:'9px 14px',background:'#2563eb',color:'#fff',fontWeight:700,cursor:'pointer'}}>{editingId ? 'Save changes' : '+ Add delivery impact'}</button>
      {editingId && <button type="button" onClick={resetForm} style={actionStyle}>Cancel</button>}
    </div>
    <div aria-label="Delivery impact entries" style={{display:'grid',gap:8,marginTop:16}}>
      {available.length === 0 ? <p style={{color:'#64738b',fontSize:13}}>No visible delivery impacts.</p> : available.map(entry =>
        <div key={entry.id} style={{border:entry.id===editingId?'2px solid #2563eb':'1px solid #e2e8f0',borderRadius:8,padding:'12px',display:'flex',gap:12,alignItems:'start',justifyContent:'space-between',flexWrap:'wrap'}}>
          <div style={{minWidth:0,flex:'1 1 220px'}}>
            <strong>{entry.title}</strong>
            <div style={{fontSize:12,color:'#64738b',marginTop:4}}>{entry.category} · after S{entry.start} to after S{entry.end} · {entry.mechanism==='throughput'?`${entry.deliveryAffectedPercent}% delivery affected`:`${entry.blockedStoryPoints} SP blocked`}</div>
            <div style={{fontSize:12,color:'#64738b',marginTop:4}}>{entry.isActive ? 'Unresolved' : 'Resolved'} · {entry.isAffectingDelivery ? 'Included in forecast' : 'Excluded from forecast'}</div>
            {entry.notes && <p style={{fontSize:12,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{entry.notes}</p>}
            {entry.externalUrl && <a href={entry.externalUrl} target="_blank" rel="noopener noreferrer" style={{fontSize:12}}>Open external item</a>}
          </div>
          <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
            <button type="button" style={actionStyle} onClick={() => edit(entry)}>Edit</button>
            <button type="button" style={actionStyle} onClick={() => { setHistoryId(entry.id); }}>History</button>
            <button type="button" style={actionStyle} onClick={() => {change((old,at,auditId)=>setImpactFlags(old,entry.id,{isActive:!entry.isActive},actor,at,auditId));}}>Mark {entry.isActive?'resolved':'unresolved'}</button>
            <button type="button" style={actionStyle} onClick={() => {change((old,at,auditId)=>setImpactFlags(old,entry.id,{isAffectingDelivery:!entry.isAffectingDelivery},actor,at,auditId));}}> {entry.isAffectingDelivery?'Exclude':'Include'} </button>
            <button type="button" aria-label={`Remove impact ${entry.title}`} onClick={() => {if(change((old,at,auditId)=>softDeleteImpact(old,entry.id,actor,at,auditId)) && editingId===entry.id) resetForm();}} style={actionStyle}>Remove</button>
          </div>
        </div>
      )}
    </div>
    <div style={{marginTop:14}}>
      <button type="button" onClick={() => setShowArchived(v => !v)} style={actionStyle}>{showArchived ? 'Hide' : 'Show'} archived ({archived.length})</button>
      {showArchived && <div aria-label="Archived delivery impacts" style={{display:'grid',gap:8,marginTop:10}}>{archived.length===0?'No archived items.':archived.map(e=><div key={e.id} style={{padding:10,border:'1px solid #e2e8f0',borderRadius:8}}><strong>{e.title}</strong> · Deleted <button type="button" onClick={()=>setHistoryId(e.id)} style={{...actionStyle,marginLeft:8}}>History</button></div>)}</div>}
    </div>
    {historyId && <div aria-label="Delivery impact audit history" style={{marginTop:16,border:'1px solid #cbd5e1',borderRadius:8,padding:12}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}}><strong>Audit history · {entries.find(e=>e.id===historyId)?.title}</strong><button type="button" onClick={()=>setHistoryId(null)} style={actionStyle}>Close history</button></div>
      <p style={{fontSize:12,color:'#64738b'}}>Read-only snapshots, newest first. Local user identity is unverified until authentication is connected.</p>
      {history.map(event=><details key={event.id} style={{borderTop:'1px solid #e2e8f0',padding:'8px 0',fontSize:12}}>
        <summary style={{cursor:'pointer'}}>Version {event.version} · {event.action} · {new Date(event.changedAt).toLocaleString()} · {event.changedBy}</summary>
        <div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',marginTop:7}}>{JSON.stringify(event.snapshot,null,2)}</div>
      </details>)}
    </div>}
  </section>;
}
