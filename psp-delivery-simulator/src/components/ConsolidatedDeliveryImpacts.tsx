import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConsolidatedRelease } from '../models/ConsolidatedRelease';
import { getCurrentReleaseInputs, type ReleaseRecord } from '../models/ReleaseRecord';
import type { ImpactRegister } from '../models/DeliveryImpactAudit';
import { DeliveryImpactPanel } from './DeliveryImpactPanel';
import { SupabaseReleaseRepository } from '../repositories/SupabaseReleaseRepository';
import { SupabaseDeliveryImpactRepository } from '../repositories/SupabaseDeliveryImpactRepository';
import { prepareSharedImpact, applySharedImpact, type SharedAction } from '../services/sharedDeliveryImpact';
import type { DeliveryImpactEntry, ImpactEntryDraft } from '../models/DeliveryImpactEntry';

type Source = { release: ReleaseRecord; register: ImpactRegister };
type Status = 'active' | 'archived' | 'all';
const emptyDraft = (): ImpactEntryDraft => ({ title: '', category: 'dependency', mechanism: 'throughput',
  start: '3', end: '5', value: '40', notes: '', externalUrl: '' });
const fromEntry = (entry: DeliveryImpactEntry): ImpactEntryDraft => ({
  title: entry.title, category: entry.category, mechanism: entry.mechanism,
  start: String(entry.start), end: String(entry.end),
  value: String(entry.mechanism === 'throughput' ? entry.deliveryAffectedPercent : entry.blockedStoryPoints),
  notes: entry.notes, externalUrl: entry.externalUrl ?? '',
});

const card: React.CSSProperties = { background: '#fff', padding: 18, border: '1px solid #dbe3ee', borderRadius: 12 };
const button: React.CSSProperties = { border: '1px solid #b8c6d8', borderRadius: 8, padding: '9px 13px', background: '#fff', color: '#23364f', cursor: 'pointer', font: 'inherit' };

/**
 * Iteration 5: a consolidated VIEW of source-owned impact registers.
 * All writes go through the exact individual-release repository and its existing audit RPC.
 * There are no consolidated impact records, migration or cross-team writes.
 */
export function ConsolidatedDeliveryImpacts({ client, consolidated, onSavingChange }: {
  client: SupabaseClient;
  consolidated: ConsolidatedRelease;
  onSavingChange?: (saving: boolean) => void;
}) {
  const [sources, setSources] = useState<Map<string, Source> | null>(null);
  const [selectedId, setSelectedId] = useState<string>(consolidated.sourceReleaseIds[0] ?? '');
  const [filterId, setFilterId] = useState('all');
  const [status, setStatus] = useState<Status>('active');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sharedOpen, setSharedOpen] = useState(false);
  const [sharedAction, setSharedAction] = useState<'create' | 'edit'>('create');
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [sharedSelected, setSharedSelected] = useState<string[]>([]);
  const [sharedDraft, setSharedDraft] = useState<ImpactEntryDraft>(emptyDraft);
  const [sharedActive, setSharedActive] = useState(true);
  const [sharedAffecting, setSharedAffecting] = useState(true);
  const [requiresRefresh, setRequiresRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const repositories = useRef(new Map<string, SupabaseDeliveryImpactRepository>());
  const requestNumber = useRef(0);
  const saveLock = useRef(false);

  const load = useCallback(async () => {
    const request = ++requestNumber.current;
    setLoading(true);
    setError(null);
    try {
      // Each source owns a separate repository with its own optimistic-lock revisions.
      // Do not install partial results or revision caches when one load fails.
      const releaseRepository = new SupabaseReleaseRepository(client);
      const nextRepos = new Map<string, SupabaseDeliveryImpactRepository>();
      const nextSources = new Map<string, Source>();
      for (const id of consolidated.sourceReleaseIds) {
        const release = await releaseRepository.getRelease(id);
        if (!release) throw new Error(`Source release (${id}) is missing or inaccessible.`);
        const repository = new SupabaseDeliveryImpactRepository(client);
        const register = await repository.load(id);
        nextSources.set(id, { release, register });
        nextRepos.set(id, repository);
      }
      if (request !== requestNumber.current) return;
      repositories.current = nextRepos;
      setRequiresRefresh(false);
      setSources(nextSources);
      setSelectedId(current => nextSources.has(current) ? current : consolidated.sourceReleaseIds[0] ?? '');
    } catch (cause) {
      if (request === requestNumber.current) {
        setSources(null);
        repositories.current.clear();
        setError(cause instanceof Error ? cause.message : 'Unable to load source impact registers.');
      }
    } finally {
      if (request === requestNumber.current) setLoading(false);
    }
  }, [client, consolidated]);

  useEffect(() => {
    void load();
    return () => { requestNumber.current += 1; };
  }, [load]);

  const commit = useCallback(async (before: ImpactRegister, after: ImpactRegister): Promise<ImpactRegister> => {
    if (saveLock.current || loading) throw new Error('An impact operation is already in progress.');
    const id = selectedId;
    const source = sources?.get(id);
    const repository = repositories.current.get(id);
    if (!source || !repository || source.register !== before) {
      throw new Error('The source register changed. Refresh impacts before editing.');
    }
    saveLock.current = true;
    setSaving(true);
    onSavingChange?.(true);
    try {
      // Existing per-release RPC validates revisions and writes the audit snapshot atomically.
      const confirmed = await repository.apply(id, before, after);
      setSources(current => {
        if (!current || !current.has(id)) return current;
        const next = new Map(current);
        next.set(id, { ...current.get(id)!, register: confirmed });
        return next;
      });
      return confirmed;
    } catch (cause) {
      // On conflict the old confirmed state remains visible until an explicit refresh.
      throw cause;
    } finally {
      saveLock.current = false;
      setSaving(false);
      onSavingChange?.(false);
    }
  }, [loading, selectedId, sources, onSavingChange]);

  const sourceList = useMemo(() => consolidated.sourceReleaseIds.map(id => ({
    id, name: sources?.get(id)?.release.draft.release.releaseName ?? id,
  })), [consolidated, sources]);
  const allEntries = useMemo(() => sourceList.flatMap(source => {
    const register = sources?.get(source.id)?.register;
    return register ? register.entries.map(entry => ({ sourceId: source.id, sourceName: source.name, entry })) : [];
  }), [sources, sourceList]);
  const displayed = allEntries.filter(({ sourceId, entry }) => (filterId === 'all' || sourceId === filterId) &&
    (status === 'all' || (status === 'archived' ? entry.isDeleted : !entry.isDeleted)));
  const linkedGroups = useMemo(() => {
    const grouped = new Map<string, typeof allEntries>();
    for (const row of allEntries) grouped.set(row.entry.id, [...(grouped.get(row.entry.id) ?? []), row]);
    return [...grouped.entries()].filter(([, rows]) => rows.length > 1);
  }, [allEntries]);
  const linkedIds = new Set([...linkedGroups.map(([id]) => id),
    ...allEntries.filter(row => row.entry.id.startsWith('shared-')).map(row => row.entry.id)]);
  const openSharedCreate = () => {
    setSharedOpen(true); setSharedAction('create'); setSharedId(null); setSharedDraft(emptyDraft());
    setSharedSelected([...consolidated.sourceReleaseIds]); setSharedActive(true); setSharedAffecting(true);
    setError(null);
  };
  const openSharedEdit = (id: string, rows: typeof allEntries) => {
    const first = rows[0].entry;
    if (rows.some(row => row.entry.isDeleted !== first.isDeleted || row.entry.isActive !== first.isActive ||
        row.entry.isAffectingDelivery !== first.isAffectingDelivery ||
        JSON.stringify(fromEntry(row.entry)) !== JSON.stringify(fromEntry(first)))) {
      setError('Linked impact assumptions differ between releases. Resolve the differences in individual releases before a shared edit.');
      return;
    }
    if (first.isDeleted) { setError('Restore a shared impact before editing it.'); return; }
    setSharedOpen(true); setSharedAction('edit'); setSharedId(id);
    setSharedSelected(rows.map(row => row.sourceId)); setSharedDraft(fromEntry(first));
    setSharedActive(first.isActive); setSharedAffecting(first.isAffectingDelivery);
    setError(null);
  };
  const executeShared = async (action: SharedAction, id: string, releaseIds: readonly string[], draft?: ImpactEntryDraft, included?: boolean) => {
    if (!sources || saveLock.current || loading || requiresRefresh) return;
    saveLock.current = true;
    setSaving(true); onSavingChange?.(true); setError(null);
    try {
      const targets = releaseIds.map(releaseId => {
        if (!consolidated.sourceReleaseIds.includes(releaseId)) throw new Error('Only participating releases are allowed.');
        const source = sources.get(releaseId);
        if (!source || !repositories.current.has(releaseId)) throw new Error(`Source release ${releaseId} needs refresh.`);
        return { releaseId, releaseName: source.release.draft.release.releaseName,
          scopeStoryPoints: getCurrentReleaseInputs(source.release).release.scopeStoryPoints,
          register: source.register };
      });
      const changes = prepareSharedImpact({ action, impactId: id, targets, draft, included,
        flags: { isActive: sharedActive, isAffectingDelivery: sharedAffecting } },
      'Pending server identity', new Date().toISOString(), targets.map(() => crypto.randomUUID()));
      // Keep the latest acknowledged data in state even if a later source fails.
      await applySharedImpact(changes, async (releaseId, before, after) =>
        repositories.current.get(releaseId)!.apply(releaseId, before, after, { sharedOperation: true }),
        (releaseId, confirmed) => setSources(current => {
          if (!current?.has(releaseId)) return current;
          const next = new Map(current);
          next.set(releaseId, { ...current.get(releaseId)!, register: confirmed });
          return next;
        }));
      setSharedOpen(false);
      // Reload fresh server state and version snapshots after the multi-release operation.
      await load();
    } catch (cause) {
      setRequiresRefresh(true);
      setError(cause instanceof Error ? cause.message : 'Unable to save shared impact. Refresh before retrying.');
    } finally {
      saveLock.current = false;
      setSaving(false);
      onSavingChange?.(false);
    }
  };
  const applyGroupAction = (action: 'archive' | 'restore', id: string, rows: typeof allEntries) => {
    if (!window.confirm(`${action === 'archive' ? 'Archive' : 'Restore'} this impact for all ${rows.length} releases?`)) return;
    void executeShared(action, id, rows.map(row => row.sourceId));
  };
  const editSharedDraft = <K extends keyof ImpactEntryDraft>(key: K, value: ImpactEntryDraft[K]) =>
    setSharedDraft(current => ({ ...current, [key]: value }));
  const selected = sources?.get(selectedId);
  const scope = selected ? getCurrentReleaseInputs(selected.release).release.scopeStoryPoints : 0;

  return <section aria-label="Consolidated Delivery Impacts" style={{display:'grid',gap:16}}>
    <div style={{...card,display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}>
      <div><h2 style={{margin:'0 0 4px'}}>Delivery Impacts across teams</h2>
        <p style={{margin:0,fontSize:13,color:'#617188'}}>Each impact belongs to its individual release. All changes retain that release's Supabase audit history.</p></div>
      <button type="button" style={button} disabled={loading || saving} onClick={() => { void load(); }}>Refresh impacts</button>
    </div>
    {saving && <p role="status">Saving delivery impacts…</p>}
    {loading && <p role="status">Loading individual release impact registers…</p>}
    {error && <p role="alert" style={{color:'#b42318'}}>{error}</p>}
    {!loading && sources && <>
      <section style={{...card,display:'grid',gap:12}} aria-label="Shared delivery impacts">
        <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'center',flexWrap:'wrap'}}>
          <div><h3 style={{margin:'0 0 4px'}}>Shared Delivery Impacts</h3>
            <p style={{margin:0,fontSize:12,color:'#617188'}}>Same impact, same assumptions, independently applied to each selected release.</p></div>
          <button type="button" style={button} disabled={saving || requiresRefresh || consolidated.sourceReleaseIds.length < 2} onClick={openSharedCreate}>+ Shared impact</button>
        </div>
        {linkedGroups.length === 0 && <p style={{fontSize:13,color:'#64748b'}}>No shared impacts yet.</p>}
        {linkedGroups.map(([id, rows]) => <div key={id} style={{padding:12,border:'1px solid #dbe3ee',borderRadius:9,display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
          <div><strong>{rows[0].entry.title}</strong><p style={{fontSize:12,color:'#617188',margin:'5px 0'}}>
            {rows.map(row => row.sourceName).join(' · ')} · {rows[0].entry.mechanism === 'throughput' ? `${rows[0].entry.deliveryAffectedPercent}% affected` : `${rows[0].entry.blockedStoryPoints} SP blocked`}
          </p></div>
          <div style={{display:'flex',gap:7,flexWrap:'wrap',alignItems:'center'}}>
            <label style={{display:'inline-flex',gap:6,alignItems:'center',fontSize:13}}>
              <input type="checkbox" aria-label={`Include shared impact ${rows[0].entry.title} in forecast`}
                checked={rows.every(row => row.entry.isAffectingDelivery)}
                aria-checked={rows.some(row => row.entry.isAffectingDelivery) && !rows.every(row => row.entry.isAffectingDelivery) ? 'mixed' : rows.every(row => row.entry.isAffectingDelivery)}
                ref={input => { if (input) input.indeterminate = rows.some(row => row.entry.isAffectingDelivery) && !rows.every(row => row.entry.isAffectingDelivery); }}
                disabled={saving || requiresRefresh || sharedOpen || rows.some(row => row.entry.isDeleted)}
                onChange={e => { void executeShared('set-inclusion', id, rows.map(row => row.sourceId), undefined, e.target.checked); }}/>
              Include in forecast (all affected releases)
            </label>
            <button type="button" style={button} disabled={saving || requiresRefresh || rows[0].entry.isDeleted} onClick={() => openSharedEdit(id,rows)}>Edit shared</button>
            <button type="button" style={button} disabled={saving || requiresRefresh} onClick={() => applyGroupAction(rows[0].entry.isDeleted ? 'restore' : 'archive',id,rows)}>
              {rows[0].entry.isDeleted ? 'Restore shared' : 'Archive shared'}
            </button>
          </div>
        </div>)}
        {sharedOpen && <div style={{padding:14,border:'1px solid #cbd5e1',borderRadius:10,background:'#f8fafc',display:'grid',gap:10}} aria-label="Shared Impact Editor">
          <h4 style={{margin:0}}>{sharedAction === 'create' ? 'Create shared impact' : 'Edit shared impact'}</h4>
          <fieldset disabled={saving || sharedAction === 'edit'} style={{border:'1px solid #cbd5e1',borderRadius:8}}>
            <legend>Affected releases (minimum 2)</legend>
            {sourceList.map(source => <label key={source.id} style={{display:'inline-flex',gap:6,alignItems:'center',margin:8}}>
              <input type="checkbox" checked={sharedSelected.includes(source.id)} onChange={e =>
                setSharedSelected(ids => e.target.checked ? [...ids,source.id] : ids.filter(id => id !== source.id))}/>{source.name}
            </label>)}
          </fieldset>
          <label>Impact description <input aria-label="Shared impact description" value={sharedDraft.title} maxLength={160} onChange={e => editSharedDraft('title',e.target.value)} style={{display:'block',width:'100%',padding:8,boxSizing:'border-box'}} /></label>
          <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
            <label>Type <select value={sharedDraft.category} onChange={e => editSharedDraft('category',e.target.value as ImpactEntryDraft['category'])}>
              <option value="dependency">Dependency</option><option value="risk">Risk</option><option value="impediment">Impediment</option>
            </select></label>
            <label>Mechanism <select value={sharedDraft.mechanism} onChange={e => editSharedDraft('mechanism',e.target.value as ImpactEntryDraft['mechanism'])}>
              <option value="throughput">Delivery Impact (%)</option><option value="blockedScope">Blocked scope (SP)</option>
            </select></label>
          </div>
          <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
            <label>Starts after sprint <input aria-label="Shared start" type="number" min="0" step="any" value={sharedDraft.start} onChange={e => editSharedDraft('start',e.target.value)} /></label>
            <label>Ends after sprint <input aria-label="Shared end" type="number" min="0" step="any" value={sharedDraft.end} onChange={e => editSharedDraft('end',e.target.value)} /></label>
            <label>{sharedDraft.mechanism === 'throughput' ? 'Affected (%)' : 'Blocked SP'} <input aria-label="Shared value" type="number" min="0" step="any" value={sharedDraft.value} onChange={e => editSharedDraft('value',e.target.value)} /></label>
          </div>
          <label>External URL <input aria-label="Shared external URL" type="url" value={sharedDraft.externalUrl} onChange={e => editSharedDraft('externalUrl',e.target.value)} style={{display:'block',width:'100%',padding:8,boxSizing:'border-box'}} /></label>
          <label>Notes <textarea aria-label="Shared notes" rows={2} maxLength={2000} value={sharedDraft.notes} onChange={e => editSharedDraft('notes',e.target.value)} style={{display:'block',width:'100%',padding:8,boxSizing:'border-box'}} /></label>
          {sharedAction === 'edit' && <div style={{display:'flex',gap:12}}>
            <label><input type="checkbox" checked={sharedActive} onChange={e => setSharedActive(e.target.checked)}/> Unresolved</label>
            <label><input type="checkbox" checked={sharedAffecting} onChange={e => setSharedAffecting(e.target.checked)}/> Include in forecast</label>
          </div>}
          <p style={{fontSize:12,color:'#617188',margin:0}}>All selected sources receive identical assumptions. Blocked SP must fit every selected source's scope.</p>
          <div style={{display:'flex',gap:8}}>
            <button type="button" disabled={saving || requiresRefresh || sharedSelected.length < 2 || !sharedDraft.title.trim()} style={{...button,background:'#2563eb',color:'white'}}
              onClick={() => { void executeShared(sharedAction, sharedId ?? `shared-${crypto.randomUUID()}`, sharedSelected, sharedDraft); }}>Save shared impact</button>
            <button type="button" disabled={saving} style={button} onClick={() => setSharedOpen(false)}>Cancel</button>
          </div>
        </div>}
      </section>
      <section style={{...card,display:'grid',gap:12}} aria-label="Combined impact register">
        <div style={{display:'flex',gap:12,justifyContent:'space-between',flexWrap:'wrap',alignItems:'center'}}>
          <h3 style={{margin:0}}>Combined impact register ({displayed.length})</h3>
          <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
            <label style={{fontSize:13}}>Release{' '}
              <select aria-label="Filter impact register by release" value={filterId} onChange={e => setFilterId(e.target.value)}>
                <option value="all">All releases</option>
                {sourceList.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
              </select>
            </label>
            <label style={{fontSize:13}}>Status{' '}
              <select aria-label="Filter impact register by status" value={status} onChange={e => setStatus(e.target.value as Status)}>
                <option value="active">Not archived</option><option value="archived">Archived</option><option value="all">All</option>
              </select>
            </label>
          </div>
        </div>
        {displayed.length === 0 ? <p style={{fontSize:13,color:'#617188',margin:0}}>No delivery impacts match these filters.</p> :
          <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',textAlign:'left',fontSize:13}}>
            <thead><tr>{['Description','Owning release','Effect','Status','Action'].map(h => <th key={h} style={{padding:9,borderBottom:'1px solid #dbe3ee'}}>{h}</th>)}</tr></thead>
            <tbody>{displayed.map(({sourceId,sourceName,entry}) => <tr key={`${sourceId}:${entry.id}`}>
              <td style={{padding:9,borderBottom:'1px solid #e2e8f0'}}>{entry.title}</td>
              <td style={{padding:9}}>{sourceName}</td>
              <td style={{padding:9}}>{entry.mechanism === 'throughput' ? `${entry.deliveryAffectedPercent}% affected` : `${entry.blockedStoryPoints} SP blocked`}</td>
              <td style={{padding:9}}>{entry.isDeleted ? 'Archived' : entry.isActive ? 'Unresolved' : 'Resolved'} · {entry.isAffectingDelivery ? 'Included' : 'Excluded'}</td>
              <td style={{padding:9}}><button type="button" style={button} disabled={saving || requiresRefresh} onClick={() => setSelectedId(sourceId)}>{linkedIds.has(entry.id) ? 'View owning team' : 'Manage team'}</button></td>
            </tr>)}</tbody>
          </table></div>}
      </section>
      <section aria-label="Manage individual release impacts" style={{display:'grid',gap:10}}>
        <div style={{...card,display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
          <div><h3 style={{margin:'0 0 4px'}}>Manage impacts for one release</h3>
            <p style={{margin:0,fontSize:12,color:'#617188'}}>Select the affected team before adding an impact. Existing entries cannot be transferred between releases.</p></div>
          <label style={{fontWeight:600,fontSize:13}}>Affected release / team{' '}
            <select aria-label="Affected release / team" value={selectedId} disabled={saving} onChange={e => setSelectedId(e.target.value)} style={{padding:9,borderRadius:8,border:'1px solid #b8c6d8'}}>
              {sourceList.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
            </select>
          </label>
        </div>
        {selected && <DeliveryImpactPanel key={selectedId} scopeStoryPoints={scope} cloudMode
          protectedEntryIds={[...linkedIds]} remoteRegister={selected.register} remotePending={saving || requiresRefresh} onCommit={commit} />}
      </section>
      {requiresRefresh && <p role="alert" style={{color:'#b42318'}}>One or more source writes may already have succeeded. Refresh impacts and inspect each linked entry before proceeding. Do not retry blindly.</p>}
      <p style={{fontSize:12,color:'#64748b',margin:0}}>Return to Delivery Overview after saving to recalculate the combined forecast from the latest confirmed individual-release impacts.</p>
    </>}
  </section>;
}
