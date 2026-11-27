import { useState } from 'react';
import { parseDeliveryImpactEntry, type DeliveryImpactEntry, type ImpactEntryDraft } from '../models/DeliveryImpactEntry';

const emptyDraft = (): ImpactEntryDraft => ({
  title: '', category: 'dependency', mechanism: 'throughput', start: '3', end: '5',
  value: '40', notes: '', externalUrl: '',
});

/** Step 3: session-only UI. Chart simulation and persistence are wired in subsequent steps. */
export function DeliveryImpactPanel({ scopeStoryPoints }: { scopeStoryPoints: number }) {
  const [entries, setEntries] = useState<DeliveryImpactEntry[]>([]);
  const [form, setForm] = useState<ImpactEntryDraft>(emptyDraft);
  const [error, setError] = useState<string | null>(null);
  const fieldStyle: React.CSSProperties = { width:'100%', boxSizing:'border-box', padding:'8px 10px', border:'1px solid #cbd5e1', borderRadius:6, font:'inherit', fontSize:13 };
  const update = <K extends keyof ImpactEntryDraft>(key: K, value: ImpactEntryDraft[K]) => {
    setForm(current => ({ ...current, [key]: value }));
    setError(null);
  };
  const add = () => {
    try {
      const entry = parseDeliveryImpactEntry(form, crypto.randomUUID(), scopeStoryPoints);
      setEntries(current => [...current, entry]);
      setForm(emptyDraft());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Invalid delivery impact.');
    }
  };
  return <section className="panel psp-delivery-impact-panel" aria-label="Delivery Impact" style={{ marginBottom:20 }}>
    <div className="section-heading"><div className="eyebrow">Scenario assumptions · Preview</div><h2>Delivery Impact</h2>
      <p>Describe risks, dependencies or impediments that could affect delivery. Impacts are session-only in this step: they are not yet saved or displayed on the burn-up chart.</p></div>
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
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Resolved after sprint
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
    </div>
    <p style={{fontSize:12,color:'#64738b',marginTop:10}}>Sprint coordinates are boundaries: 3 = end of Sprint 3; 3.5 = halfway through Sprint 4. Overlapping entries are allowed for discussion, but their percentages will not be automatically added.</p>
    {error && <p role="alert" style={{color:'#b42318'}}>{error}</p>}
    <button type="button" onClick={add} style={{border:0,borderRadius:8,padding:'9px 14px',background:'#2563eb',color:'#fff',fontWeight:700,cursor:'pointer'}}>+ Add delivery impact</button>
    <div aria-label="Delivery impact entries" style={{display:'grid',gap:8,marginTop:16}}>
      {entries.length === 0 ? <p style={{color:'#64738b',fontSize:13}}>No delivery impacts added yet.</p> : entries.map(entry =>
        <div key={entry.id} style={{border:'1px solid #e2e8f0',borderRadius:8,padding:'12px',display:'flex',gap:12,alignItems:'start',justifyContent:'space-between',flexWrap:'wrap'}}>
          <div style={{minWidth:0,flex:'1 1 260px'}}>
            <strong>{entry.title}</strong>
            <div style={{fontSize:12,color:'#64738b',marginTop:4}}>{entry.category} · after S{entry.start} to after S{entry.end} · {entry.mechanism === 'throughput' ? `${entry.deliveryAffectedPercent}% delivery affected` : `${entry.blockedStoryPoints} SP blocked`}</div>
            {entry.notes && <p style={{fontSize:12,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{entry.notes}</p>}
            {entry.externalUrl && <a href={entry.externalUrl} target="_blank" rel="noopener noreferrer" style={{fontSize:12}}>Open external item</a>}
          </div>
          <button type="button" aria-label={`Remove impact ${entry.title}`} onClick={() => setEntries(current => current.filter(item => item.id !== entry.id))} style={{padding:'6px 10px',border:'1px solid #cbd5e1',borderRadius:6,background:'#fff',cursor:'pointer'}}>Remove</button>
        </div>
      )}
    </div>
  </section>;
}
