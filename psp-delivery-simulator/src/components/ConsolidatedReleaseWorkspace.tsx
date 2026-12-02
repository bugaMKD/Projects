import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ConsolidatedRelease } from '../models/ConsolidatedRelease';
import type { ConsolidatedReleaseDataset, ConsolidatedSource } from '../services/consolidatedReleaseAggregation';
import { aggregateConsolidatedRelease } from '../services/consolidatedReleaseAggregation';
import { SupabaseReleaseRepository } from '../repositories/SupabaseReleaseRepository';
import { SupabaseDeliveryImpactRepository } from '../repositories/SupabaseDeliveryImpactRepository';

const card: React.CSSProperties = { border: '1px solid #dbe3ee', borderRadius: 12, padding: 18, background: '#fff' };
const button: React.CSSProperties = { border: '1px solid #b8c6d8', borderRadius: 8, padding: '9px 13px', background: '#fff', color: '#23364f', cursor: 'pointer', font: 'inherit' };
const num = (value: number) => Number(value.toFixed(2)).toLocaleString();
const sprint = (value: number | null) => value === null ? 'Not forecastable' : value === 0 ? 'Start' : `Sprint ${value}`;

/** Iteration 3: read-only consolidated delivery outlook. Never writes source releases or their baselines. */
export function ConsolidatedReleaseWorkspace({ client, consolidated, onClose, embedded = false }: {
  client: SupabaseClient;
  consolidated: ConsolidatedRelease;
  onClose: () => void;
  embedded?: boolean;
}) {
  const [dataset, setDataset] = useState<ConsolidatedReleaseDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showScenarios, setShowScenarios] = useState(false);
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');

  const load = useCallback(async (isActive: () => boolean) => {
    setLoading(true);
    setError(null);
    setDataset(null);
    try {
      // A new repository per request avoids reusing stale optimistic-lock revisions.
      const releases = new SupabaseReleaseRepository(client);
      const impacts = new SupabaseDeliveryImpactRepository(client);
      const sources: ConsolidatedSource[] = [];
      for (const id of consolidated.sourceReleaseIds) {
        const release = await releases.getRelease(id);
        if (!release) throw new Error(`An individual source release (${id}) is missing or inaccessible.`);
        // Use a confirmed impact register for each source; archived impacts remain excluded.
        const impactRegister = await impacts.load(id);
        sources.push({ release, impacts: impactRegister.entries });
      }
      const next = aggregateConsolidatedRelease(consolidated, sources);
      if (isActive()) setDataset(next);
    } catch (cause) {
      if (isActive()) setError(cause instanceof Error ? cause.message : 'Unable to load consolidated outlook.');
    } finally {
      if (isActive()) setLoading(false);
    }
  }, [client, consolidated]);

  useEffect(() => {
    let active = true;
    void load(() => active);
    return () => { active = false; };
  }, [load]);

  const displaySimulation = dataset?.simulatedCompletionSprints !== null && dataset?.simulatedCompletionSprints !== undefined;
  const chart = useMemo(() => dataset?.chartData ?? [], [dataset]);
  const maxY = dataset ? Math.max(dataset.scopeStoryPoints, dataset.completedStoryPoints, 1) * 1.08 : 100;

  return <section aria-label="Consolidated Release Workspace" style={{ ...card, display:'grid', gap:16, marginTop:18 }}>
    <div style={{ display:'flex', gap:12, flexWrap:'wrap', justifyContent:'space-between', alignItems:'center' }}>
      {embedded ? <p style={{margin:0,color:'#617188',fontSize:13}}>Latest saved source data loaded on opening or refresh</p> :
        <div><small style={{color:'#64748b'}}>Consolidated Delivery / Read-only</small><h2 style={{margin:'5px 0'}}>{consolidated.name}</h2>
          <p style={{margin:0,color:'#617188',fontSize:13}}>{consolidated.sourceReleaseIds.length} individual releases · Latest saved data loaded on opening or refresh</p></div>}
      <div style={{display:'flex',gap:8}}>
        <button type="button" style={button} disabled={loading} onClick={() => { void load(() => true); }}>Refresh outlook</button>
        {!embedded && <button type="button" style={button} onClick={onClose}>Close</button>}
      </div>
    </div>
    {loading && <p role="status">Loading individual releases and delivery impacts…</p>}
    {error && <p role="alert" style={{color:'#b42318'}}>{error}</p>}
    {!loading && dataset && <>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(165px,1fr))',gap:12}} aria-label="Consolidated delivery metrics">
        {[
          ['Total scope', `${num(dataset.scopeStoryPoints)} SP`],
          ['Actual delivered', `${num(dataset.completedStoryPoints)} SP`],
          ['Remaining', `${num(dataset.remainingStoryPoints)} SP`],
          ['Completed sprints', String(dataset.completedSprints)],
          ['BL realistic completion', sprint(dataset.baselineCompletionSprints.realistic)],
        ].map(([label,value]) => <div key={label} style={{border:'1px solid #e2e8f0',borderRadius:9,padding:12}}>
          <div style={{fontSize:12,color:'#64748b'}}>{label}</div><strong style={{fontSize:19}}>{value}</strong>
        </div>)}
      </div>
      <div style={{display:'flex',gap:15,flexWrap:'wrap',fontSize:13,color:'#42546e'}}>
        <span>SE available: <strong>{num(dataset.capacity.se.futureAvailableDaysPerSprint)} days/sprint</strong></span>
        <span>SE effective: <strong>{num(dataset.capacity.se.futureEffectiveDaysPerSprint)} days/sprint</strong></span>
        <span>QA available: <strong>{num(dataset.capacity.qa.futureAvailableDaysPerSprint)} days/sprint</strong></span>
        <span>QA effective: <strong>{num(dataset.capacity.qa.futureEffectiveDaysPerSprint)} days/sprint</strong></span>
      </div>
      <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
        <h3 style={{margin:0}}>Combined burn-up</h3>
        <div role="group" aria-label="Delivery outlook view" style={{display:'inline-flex',gap:4,border:'1px solid #b8c6d8',borderRadius:9,padding:3}}>
          <button type="button" aria-pressed={viewMode === 'chart'} onClick={() => setViewMode('chart')}
            style={{...button,background:viewMode === 'chart' ? '#2767cf' : '#fff',color:viewMode === 'chart' ? '#fff' : '#23364f',borderColor:viewMode === 'chart' ? '#2767cf' : 'transparent'}}>Chart View</button>
          <button type="button" aria-pressed={viewMode === 'table'} onClick={() => setViewMode('table')}
            style={{...button,background:viewMode === 'table' ? '#2767cf' : '#fff',color:viewMode === 'table' ? '#fff' : '#23364f',borderColor:viewMode === 'table' ? '#2767cf' : 'transparent'}}>Table View</button>
        </div>
        <label style={{display:'flex',gap:6,alignItems:'center',fontSize:12}}>
          <input type="checkbox" checked={showScenarios} onChange={event => setShowScenarios(event.target.checked)} />
          Show optimistic and pessimistic lines
        </label>
      </div>
      {dataset.simulationError && <p role="alert" style={{color:'#b42318'}}>Simulation unavailable: {dataset.simulationError}</p>}
      {displaySimulation && <p style={{margin:0,fontSize:13}}>Simulated realistic completion: <strong>{sprint(dataset.simulatedCompletionSprints?.realistic ?? null)}</strong></p>}
      {viewMode === 'chart' ? <div role="img" aria-label="Consolidated delivery burn-up chart" style={{height:390,minWidth:0}}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chart} margin={{top:16,right:16,bottom:15,left:0}}>
            <CartesianGrid stroke="#e8edf4" strokeDasharray="3 5" vertical={false}/>
            <XAxis dataKey="sprint" tickLine={false} axisLine={false} tick={{fontSize:12}} />
            <YAxis domain={[0,maxY]} tickLine={false} axisLine={false} width={48} tick={{fontSize:12}} />
            <Tooltip /><Legend verticalAlign="bottom" height={34}/>
            <Line name="Scope" dataKey="scope" stroke="#64748b" strokeDasharray="5 5" strokeWidth={2} dot={false} isAnimationActive={false}/>
            <Line name="BL Realistic" dataKey="realistic" stroke="#3778e6" strokeWidth={3} dot={false} connectNulls={false} isAnimationActive={false}/>
            {showScenarios && <Line name="BL Optimistic" dataKey="optimistic" stroke="#19986f" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {showScenarios && <Line name="BL Pessimistic" dataKey="pessimistic" stroke="#d79b34" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
            <Line name="Actual delivered" dataKey="actual" stroke="#15213b" strokeWidth={3} dot={{r:2}} connectNulls={false} isAnimationActive={false}/>
            {displaySimulation && <Line name="Sim Realistic" dataKey="simulatedRealistic" stroke="#7c3aed" strokeDasharray="7 3" strokeWidth={3} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {displaySimulation && showScenarios && <Line name="Sim Optimistic" dataKey="simulatedOptimistic" stroke="#15803d" strokeDasharray="5 5" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {displaySimulation && showScenarios && <Line name="Sim Pessimistic" dataKey="simulatedPessimistic" stroke="#b45309" strokeDasharray="5 5" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
          </LineChart>
        </ResponsiveContainer>
      </div> : <div style={{overflowX:'auto',maxHeight:480,overflowY:'auto',border:'1px solid #dbe3ee',borderRadius:10}} role="region" aria-label="Consolidated delivery table" tabIndex={0}>
        <table style={{width:'100%',borderCollapse:'separate',borderSpacing:0,textAlign:'right',fontSize:13,fontVariantNumeric:'tabular-nums'}}>
          <thead><tr>
            {([['sprint','Sprint'],['scope','Scope (SP)'],['actual','Actual (SP)'],['realistic','BL Realistic'],
              ...(showScenarios ? [['optimistic','BL Optimistic'],['pessimistic','BL Pessimistic']] : []),
              ...(displaySimulation ? [['simulatedRealistic','Sim Realistic']] : []),
              ...(displaySimulation && showScenarios ? [['simulatedOptimistic','Sim Optimistic'],['simulatedPessimistic','Sim Pessimistic']] : [])
            ] as [string,string][]).map(([key,label]) => <th key={key} scope="col" style={{position:'sticky',top:0,zIndex:1,background:'#f4f7fb',padding:'10px 12px',whiteSpace:'nowrap',borderBottom:'1px solid #cbd5e1',textAlign:key === 'sprint' ? 'left' : 'right'}}>{label}</th>)}
          </tr></thead>
          <tbody>{chart.map(point => <tr key={point.sprintNumber}>
            {([['sprint',point.sprint],['scope',point.scope],['actual',point.actual],['realistic',point.realistic],
              ...(showScenarios ? [['optimistic',point.optimistic],['pessimistic',point.pessimistic]] : []),
              ...(displaySimulation ? [['simulatedRealistic',point.simulatedRealistic]] : []),
              ...(displaySimulation && showScenarios ? [['simulatedOptimistic',point.simulatedOptimistic],['simulatedPessimistic',point.simulatedPessimistic]] : [])
            ] as [string,string | number | null][]).map(([key,value]) => <td key={key} style={{padding:'9px 12px',whiteSpace:'nowrap',borderBottom:'1px solid #e8edf4',textAlign:key === 'sprint' ? 'left' : 'right',fontWeight:key === 'sprint' ? 600 : 400}}>{typeof value === 'number' ? num(value) : value ?? '—'}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
      <p style={{margin:0,fontSize:12,color:'#64748b'}}>Arithmetic roll-up of independent team forecasts. SP are not normalized between teams. Sources must maintain aligned sprints and nonoverlapping scope.</p>
      <h3 style={{margin:'8px 0 0'}}>Individual release breakdown</h3>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left',fontSize:13}}>
        <thead><tr>{['Release','Scope (SP)','Delivered (SP)','Remaining (SP)','BL realistic','Sprints'].map(h=><th key={h} style={{padding:9,borderBottom:'1px solid #dbe3ee'}}>{h}</th>)}</tr></thead>
        <tbody>{dataset.sources.map(source => <tr key={source.releaseId}>
          <td style={{padding:9,borderBottom:'1px solid #e2e8f0'}}>{source.releaseName}</td>
          <td style={{padding:9}}>{num(source.scopeStoryPoints)}</td>
          <td style={{padding:9}}>{num(source.completedStoryPoints)}</td>
          <td style={{padding:9}}>{num(Math.max(0,source.scopeStoryPoints-source.completedStoryPoints))}</td>
          <td style={{padding:9}}>{sprint(source.baseline.forecastFinishes.realistic)}</td>
          <td style={{padding:9}}>{source.completedSprints}</td>
        </tr>)}</tbody>
      </table></div>
      <p style={{margin:0,fontSize:12,color:'#64748b'}}>Read-only V3 iteration: edits must be made in the individual release. Shared dependency editing is planned for a later iteration.</p>
    </>}
  </section>;
}
