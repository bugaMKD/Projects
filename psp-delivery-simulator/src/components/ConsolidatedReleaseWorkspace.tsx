import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ConsolidatedRelease } from '../models/ConsolidatedRelease';
import type { ConsolidatedReleaseDataset, ConsolidatedSource } from '../services/consolidatedReleaseAggregation';
import { aggregateConsolidatedRelease } from '../services/consolidatedReleaseAggregation';
import { SupabaseReleaseRepository } from '../repositories/SupabaseReleaseRepository';
import { SupabaseDeliveryImpactRepository } from '../repositories/SupabaseDeliveryImpactRepository';
import { getCurrentReleaseInputs, type ReleaseRecord } from '../models/ReleaseRecord';
import type { ImpactRegister } from '../models/DeliveryImpactAudit';
import { buildImpactOverview, saveOverviewImpactInclusion, type ImpactOverviewRow, type ImpactOverviewOwnerMap } from '../services/consolidatedImpactOverview';
import { ConsolidatedImpactOverview } from './ConsolidatedImpactOverview';

type LoadedSource = { release: ReleaseRecord; register: ImpactRegister; repository: SupabaseDeliveryImpactRepository };
type LoadedImpacts = { sources: LoadedSource[]; owners: ImpactOverviewOwnerMap };

const card: React.CSSProperties = { border: '1px solid #dbe3ee', borderRadius: 12, padding: 18, background: '#fff' };
const button: React.CSSProperties = { border: '1px solid #b8c6d8', borderRadius: 8, padding: '9px 13px', background: '#fff', color: '#23364f', cursor: 'pointer', font: 'inherit' };
const num = (value: number) => Number(value.toFixed(2)).toLocaleString();
const sprint = (value: number | null) => value === null ? 'Not forecastable' : value === 0 ? 'Start' : `Sprint ${value}`;

/** Consolidated outlook: source plans and BL remain read-only; only audited impact inclusion can be changed here. */
export function ConsolidatedReleaseWorkspace({ client, consolidated, onClose, embedded = false, onSavingChange }: {
  client: SupabaseClient;
  consolidated: ConsolidatedRelease;
  onClose: () => void;
  embedded?: boolean;
  onSavingChange?: (saving: boolean) => void;
}) {
  const [dataset, setDataset] = useState<ConsolidatedReleaseDataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showBLScenarios, setShowBLScenarios] = useState(false);
  const [showCFScenarios, setShowCFScenarios] = useState(false);
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const [loadedImpacts, setLoadedImpacts] = useState<LoadedImpacts | null>(null);
  const [impactsExpanded, setImpactsExpanded] = useState(true);
  const [pendingImpactId, setPendingImpactId] = useState<string | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const saveLock = useRef(false);
  const activeRef = useRef(false);
  const impactRows = useMemo(() => loadedImpacts ? buildImpactOverview(loadedImpacts.sources.map(({release,register}) => {
    const inputs = getCurrentReleaseInputs(release);
    return { releaseId:release.id, releaseName:inputs.release.releaseName, scopeStoryPoints:inputs.release.scopeStoryPoints,
      completedSprints:release.completedSprintPoints.length, register };
  }), loadedImpacts.owners) : [], [loadedImpacts]);

  const load = useCallback(async (isActive: () => boolean) => {
    setLoading(true);
    setError(null);
    setDataset(null);
    setLoadedImpacts(null);
    try {
      // A new repository per request avoids reusing stale optimistic-lock revisions.
      const releases = new SupabaseReleaseRepository(client);
      const loaded: LoadedSource[] = [];
      const sources: ConsolidatedSource[] = [];
      for (const id of consolidated.sourceReleaseIds) {
        const release = await releases.getRelease(id);
        if (!release) throw new Error(`An individual source release (${id}) is missing or inaccessible.`);
        // Use a confirmed impact register for each source; archived impacts remain excluded.
        const impacts = new SupabaseDeliveryImpactRepository(client);
        const impactRegister = await impacts.load(id);
        loaded.push({ release, register: impactRegister, repository: impacts });
        sources.push({ release, impacts: impactRegister.entries });
      }
      const next = aggregateConsolidatedRelease(consolidated, sources);
      let owners: ImpactOverviewOwnerMap = new Map();
      try {
        const ids = loaded.flatMap(source => source.register.entries.map(entry => entry.id));
        if (ids.length) owners = await loaded[0].repository.findImpactOwners(ids);
      } catch (cause) {
        // A failed ownership lookup disables compact toggles, not the confirmed outlook.
        if (isActive()) setImpactError(current => current ?? (cause instanceof Error ? cause.message : 'Unable to verify impact ownership.'));
      }
      if (isActive()) {
        setLoadedImpacts({ sources:loaded, owners });
        setDataset(next);
      }
    } catch (cause) {
      if (isActive()) setError(cause instanceof Error ? cause.message : 'Unable to load consolidated outlook.');
    } finally {
      if (isActive()) setLoading(false);
    }
  }, [client, consolidated]);

  useEffect(() => {
    let active = true;
    activeRef.current = true;
    void load(() => active);
    return () => { active = false; activeRef.current = false; };
  }, [load]);

  const toggleImpact = async (row: ImpactOverviewRow, included: boolean) => {
    if (!loadedImpacts || loading || saveLock.current || row.disabledReason) return;
    saveLock.current = true;
    setPendingImpactId(row.id);
    setImpactError(null);
    onSavingChange?.(true);
    const nextRegisters = new Map(loadedImpacts.sources.map(source => [source.release.id, source.register]));
    try {
      await saveOverviewImpactInclusion(row, included,
        id => loadedImpacts.sources.find(source => source.release.id === id)!.repository,
        (id, register) => { nextRegisters.set(id, register); },
        'Pending server identity', new Date().toISOString(), row.members.map(() => crypto.randomUUID()));
      if (!activeRef.current) return;
      const confirmedSources = loadedImpacts.sources.map(source => ({ ...source, register: nextRegisters.get(source.release.id)! }));
      const sources: ConsolidatedSource[] = confirmedSources.map(({ release, register }) => ({ release, impacts: register.entries }));
      const next = aggregateConsolidatedRelease(consolidated, sources);
      // The chart/table and all metrics advance from the same confirmed dataset.
      setLoadedImpacts({ ...loadedImpacts, sources: confirmedSources });
      setDataset(next);
    } catch (cause) {
      if (activeRef.current) {
        // A shared write may have partly succeeded. Never keep an unverified forecast.
        setImpactError(cause instanceof Error ? cause.message : 'Unable to save forecast inclusion.');
        await load(() => activeRef.current);
      }
    } finally {
      saveLock.current = false;
      if (activeRef.current) setPendingImpactId(null);
      onSavingChange?.(false);
    }
  };

  const displaySimulation = dataset?.simulatedCompletionSprints !== null && dataset?.simulatedCompletionSprints !== undefined;
  const displayCF = dataset?.allEstablished === true;
  const scopeChanged = dataset != null && dataset.scopeStoryPoints !== dataset.baselineScopeStoryPoints;
  const chart = useMemo(() => dataset?.chartData ?? [], [dataset]);
  const maxY = dataset ? Math.max(dataset.scopeStoryPoints, dataset.baselineScopeStoryPoints, dataset.completedStoryPoints, ...dataset.chartData.map(p => p.currentRealistic ?? 0), 1) * 1.08 : 100;

  return <section aria-label="Consolidated Release Workspace" style={{ ...card, display:'grid', gap:16, marginTop:18 }}>
    <div style={{ display:'flex', gap:12, flexWrap:'wrap', justifyContent:'space-between', alignItems:'center' }}>
      {embedded ? <p style={{margin:0,color:'#617188',fontSize:13}}>Latest saved source data loaded on opening or refresh</p> :
        <div><small style={{color:'#64748b'}}>Consolidated Delivery</small><h2 style={{margin:'5px 0'}}>{consolidated.name}</h2>
          <p style={{margin:0,color:'#617188',fontSize:13}}>{consolidated.sourceReleaseIds.length} individual releases · Latest saved data loaded on opening or refresh</p></div>}
      <div style={{display:'flex',gap:8}}>
        <button type="button" style={button} disabled={loading || pendingImpactId !== null} onClick={() => { setImpactError(null); void load(() => activeRef.current); }}>Refresh outlook</button>
        {!embedded && <button type="button" style={button} disabled={pendingImpactId !== null} onClick={onClose}>Close</button>}
      </div>
    </div>
    {loading && <p role="status">Loading individual releases and delivery impacts…</p>}
    {impactError && <p role="alert" style={{color:'#b42318'}}>{impactError}</p>}
    {error && <p role="alert" style={{color:'#b42318'}}>{error}</p>}
    {!loading && dataset && <>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(165px,1fr))',gap:12}} aria-label="Consolidated delivery metrics">
        {[
          ['Total scope', `${num(dataset.scopeStoryPoints)} SP`],
          ...(scopeChanged ? [['BL scope', `${num(dataset.baselineScopeStoryPoints)} SP`]] : []),
          ['Actual delivered', `${num(dataset.completedStoryPoints)} SP`],
          ['Remaining', `${num(dataset.remainingStoryPoints)} SP`],
          ['Completed sprints', String(dataset.completedSprints)],
          ['BL realistic completion', sprint(dataset.baselineCompletionSprints.realistic)],
          ...(displayCF ? [['CF realistic completion', sprint(dataset.currentCompletionSprints?.realistic ?? null)]] : []),
        ].map(([label,value]) => <div key={label} style={{border:'1px solid #e2e8f0',borderRadius:9,padding:12}}>
          <div style={{fontSize:12,color:'#64748b'}}>{label}</div><strong style={{fontSize:19}}>{value}</strong>
        </div>)}
      </div>
      <div style={{display:'flex',gap:15,flexWrap:'wrap',fontSize:13,color:'#42546e'}}>
        <span title="Current saved team capacity (draft capacity for sources without an established BL)">SE available: <strong>{num(dataset.capacity.se.futureAvailableDaysPerSprint)} days/sprint</strong></span>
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
          <input type="checkbox" checked={showBLScenarios} onChange={event => setShowBLScenarios(event.target.checked)} />
          Show BL optimistic and pessimistic
        </label>
        {displayCF && <label style={{display:'flex',gap:6,alignItems:'center',fontSize:12}}>
          <input type="checkbox" checked={showCFScenarios} onChange={event => setShowCFScenarios(event.target.checked)} />
          Show CF optimistic and pessimistic
        </label>}
        <button type="button" style={{...button,padding:'6px 10px',marginLeft:'auto'}} aria-expanded={impactsExpanded}
          onClick={() => setImpactsExpanded(value => !value)}>{impactsExpanded ? 'Hide' : 'Show'} impacts ({impactRows.length})</button>
      </div>
      {dataset.draftSourceCount > 0 && <p style={{margin:0,fontSize:12,color:'#64748b'}}>BL includes {dataset.draftSourceCount} draft source(s). A combined CF requires all sources to establish their BL.</p>}
      {dataset.currentForecastError && <p role="alert" style={{color:'#b42318'}}>Current Forecast unavailable: {dataset.currentForecastError}</p>}
      {dataset.simulationError && <p role="alert" style={{color:'#b42318'}}>Simulation unavailable: {dataset.simulationError}</p>}
      {displaySimulation && <p style={{margin:0,fontSize:13}}>Simulated realistic completion: <strong>{sprint(dataset.simulatedCompletionSprints?.realistic ?? null)}</strong></p>}
      <div style={{display:'flex',flexWrap:'wrap',gap:12,alignItems:'flex-start',minWidth:0}}>
        <div style={{flex:'3 1 650px',minWidth:0}}>
      {viewMode === 'chart' ? <div role="img" aria-label="Consolidated delivery burn-up chart" style={{height:390,minWidth:0}}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chart} margin={{top:16,right:16,bottom:15,left:0}}>
            <CartesianGrid stroke="#e8edf4" strokeDasharray="3 5" vertical={false}/>
            <XAxis dataKey="sprint" tickLine={false} axisLine={false} tick={{fontSize:12}} />
            <YAxis domain={[0,maxY]} tickLine={false} axisLine={false} width={48} tick={{fontSize:12}} />
            <Tooltip /><Legend verticalAlign="bottom" height={34}/>
            <ReferenceLine x={dataset.completedSprints === 0 ? 'Start' : `S${dataset.completedSprints}`} stroke="#acb9cc" strokeDasharray="3 4" label={{value:'Now',position:'top',fontSize:12}}/>
            <Line name={scopeChanged ? 'BL scope' : 'Scope'} dataKey="scope" stroke="#dc2626" strokeDasharray={scopeChanged ? '2 5' : undefined} strokeLinecap="round" strokeWidth={2} dot={false} isAnimationActive={false}/>
            {scopeChanged && <Line name="Current scope" dataKey="currentScope" stroke="#dc2626" strokeWidth={2} dot={false} isAnimationActive={false}/>}
            <Line name="BL Realistic" dataKey="realistic" stroke="#3778e6" strokeDasharray={displayCF ? '2 5' : undefined} strokeLinecap="round" strokeWidth={3} dot={false} connectNulls={false} isAnimationActive={false}/>
            {showBLScenarios && <Line name="BL Optimistic" dataKey="optimistic" stroke="#19986f" strokeDasharray={displayCF ? '2 5' : undefined} strokeLinecap="round" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {showBLScenarios && <Line name="BL Pessimistic" dataKey="pessimistic" stroke="#d79b34" strokeDasharray={displayCF ? '2 5' : undefined} strokeLinecap="round" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
            <Line name="Actual delivered" dataKey="actual" stroke="#15213b" strokeWidth={3} dot={{r:2}} connectNulls={false} isAnimationActive={false}/>
            {displayCF && <Line name="CF Realistic" dataKey="currentRealistic" stroke="#3778e6" strokeWidth={3} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {displayCF && showCFScenarios && <Line name="CF Optimistic" dataKey="currentOptimistic" stroke="#19986f" strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {displayCF && showCFScenarios && <Line name="CF Pessimistic" dataKey="currentPessimistic" stroke="#d79b34" strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {displaySimulation && <Line name="Sim Realistic" dataKey="simulatedRealistic" stroke="#7c3aed" strokeDasharray="7 3" strokeWidth={3} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {displaySimulation && showBLScenarios && <Line name="Sim Optimistic" dataKey="simulatedOptimistic" stroke="#15803d" strokeDasharray="5 5" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
            {displaySimulation && showBLScenarios && <Line name="Sim Pessimistic" dataKey="simulatedPessimistic" stroke="#b45309" strokeDasharray="5 5" strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false}/>}
          </LineChart>
        </ResponsiveContainer>
      </div> : <div style={{overflowX:'auto',maxHeight:480,overflowY:'auto',border:'1px solid #dbe3ee',borderRadius:10}} role="region" aria-label="Consolidated delivery table" tabIndex={0}>
        <table style={{width:'100%',borderCollapse:'separate',borderSpacing:0,textAlign:'right',fontSize:13,fontVariantNumeric:'tabular-nums'}}>
          <thead><tr>
            {([['sprint','Sprint'],['scope',scopeChanged ? 'BL scope (SP)' : 'Scope (SP)'],...(scopeChanged ? [['currentScope','Current scope (SP)']] : []),['actual','Actual (SP)'],['realistic','BL Realistic'],
              ...(showBLScenarios ? [['optimistic','BL Optimistic'],['pessimistic','BL Pessimistic']] : []),
              ...(displayCF ? [['currentRealistic','CF Realistic']] : []),
              ...(displayCF && showCFScenarios ? [['currentOptimistic','CF Optimistic'],['currentPessimistic','CF Pessimistic']] : []),
              ...(displaySimulation ? [['simulatedRealistic','Sim Realistic']] : []),
              ...(displaySimulation && showBLScenarios ? [['simulatedOptimistic','Sim Optimistic'],['simulatedPessimistic','Sim Pessimistic']] : [])
            ] as [string,string][]).map(([key,label]) => <th key={key} scope="col" style={{position:'sticky',top:0,zIndex:1,background:'#f4f7fb',padding:'10px 12px',whiteSpace:'nowrap',borderBottom:'1px solid #cbd5e1',textAlign:key === 'sprint' ? 'left' : 'right'}}>{label}</th>)}
          </tr></thead>
          <tbody>{chart.map(point => <tr key={point.sprintNumber}>
            {([['sprint',point.sprint],['scope',point.scope],...(scopeChanged ? [['currentScope',point.currentScope]] : []),['actual',point.actual],['realistic',point.realistic],
              ...(showBLScenarios ? [['optimistic',point.optimistic],['pessimistic',point.pessimistic]] : []),
              ...(displayCF ? [['currentRealistic',point.currentRealistic]] : []),
              ...(displayCF && showCFScenarios ? [['currentOptimistic',point.currentOptimistic],['currentPessimistic',point.currentPessimistic]] : []),
              ...(displaySimulation ? [['simulatedRealistic',point.simulatedRealistic]] : []),
              ...(displaySimulation && showBLScenarios ? [['simulatedOptimistic',point.simulatedOptimistic],['simulatedPessimistic',point.simulatedPessimistic]] : [])
            ] as [string,string | number | null][]).map(([key,value]) => <td key={key} style={{padding:'9px 12px',whiteSpace:'nowrap',borderBottom:'1px solid #e8edf4',textAlign:key === 'sprint' ? 'left' : 'right',fontWeight:key === 'sprint' ? 600 : 400}}>{typeof value === 'number' ? num(value) : value ?? '—'}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
        </div>
        {impactsExpanded && <div style={{flex:'1 1 250px',minWidth:0}}>
          <ConsolidatedImpactOverview rows={impactRows} pendingId={pendingImpactId} disabled={pendingImpactId !== null || loading}
            onToggle={(row,included) => { void toggleImpact(row,included); }}/>
        </div>}
      </div>
      <p style={{margin:0,fontSize:12,color:'#64748b'}}>Arithmetic roll-up of independent team forecasts. SP are not normalized between teams. Sources must maintain aligned sprints and nonoverlapping scope.</p>
      <h3 style={{margin:'8px 0 0'}}>Individual release breakdown</h3>
      <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left',fontSize:13}}>
        <thead><tr>{['Release','BL scope (SP)','Current scope (SP)','Delivered (SP)','Remaining (SP)','BL realistic','CF realistic','Sprints'].map(h=><th key={h} style={{padding:9,borderBottom:'1px solid #dbe3ee'}}>{h}</th>)}</tr></thead>
        <tbody>{dataset.sources.map(source => <tr key={source.releaseId}>
          <td style={{padding:9,borderBottom:'1px solid #e2e8f0'}}>{source.releaseName}</td>
          <td style={{padding:9}}>{num(source.baselineScopeStoryPoints)}</td>
          <td style={{padding:9}}>{num(source.scopeStoryPoints)}</td>
          <td style={{padding:9}}>{num(source.completedStoryPoints)}</td>
          <td style={{padding:9}}>{num(Math.max(0,source.scopeStoryPoints-source.completedStoryPoints))}</td>
          <td style={{padding:9}}>{sprint(source.baseline.forecastFinishes.realistic)}</td>
          <td style={{padding:9}} title={source.currentForecastError ?? undefined}>{source.baselineStatus === 'draft' ? 'Draft' : sprint(source.currentForecast?.forecastFinishes.realistic ?? null)}</td>
          <td style={{padding:9}}>{source.completedSprints}</td>
        </tr>)}</tbody>
      </table></div>
      <p style={{margin:0,fontSize:12,color:'#64748b'}}>Edit current scope and capacity in individual releases; manage impact details in Delivery Impacts.</p>
    </>}
  </section>;
}
