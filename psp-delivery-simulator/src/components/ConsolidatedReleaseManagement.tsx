import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReleaseRecord } from '../models/ReleaseRecord';
import type { ConsolidatedRelease } from '../models/ConsolidatedRelease';
import { SupabaseConsolidatedReleaseRepository } from '../repositories/SupabaseConsolidatedReleaseRepository';
import { ConsolidatedReleaseWorkspace } from './ConsolidatedReleaseWorkspace';
import { ConsolidatedDeliveryImpacts } from './ConsolidatedDeliveryImpacts';

const card: React.CSSProperties = { border: '1px solid #dbe3ee', borderRadius: 12, background: '#fff', padding: 18 };
const button: React.CSSProperties = { border: '1px solid #b8c6d8', borderRadius: 8, padding: '9px 13px', background: '#fff', color: '#23364f', cursor: 'pointer', font: 'inherit' };

type Tab = 'overview' | 'configuration' | 'impacts';

/** Consolidated releases have a dedicated page; individual release data remains independently owned. */
export function ConsolidatedReleaseManagement({ client, releases, workspaceOpen, onWorkspaceChange, onDirtyChange }: {
  client: SupabaseClient;
  releases: readonly ReleaseRecord[];
  workspaceOpen: boolean;
  onWorkspaceChange: (open: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const repository = useMemo(() => new SupabaseConsolidatedReleaseRepository(client), [client]);
  const [items, setItems] = useState<ConsolidatedRelease[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const active = items.find(item => item.id === viewingId) ?? null;
  const availableIds = releases.map(release => release.id);
  const knownReleases = new Map(releases.map(release => [release.id, release.draft.release.releaseName]));
  const isDirty = workspaceOpen && tab === 'configuration' && (
    isCreating ? Boolean(name.trim() || selected.length) :
      active !== null && (name !== active.name || JSON.stringify(selected) !== JSON.stringify(active.sourceReleaseIds))
  );

  useEffect(() => { onDirtyChange(isDirty); }, [isDirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange(false); }, [onDirtyChange]);

  const refresh = useCallback(async () => {
    const loaded = await repository.list();
    setItems(loaded);
    setError(null);
  }, [repository]);
  useEffect(() => {
    let mounted = true;
    setLoading(true);
    void repository.list().then(loaded => {
      if (mounted) { setItems(loaded); setError(null); setLoading(false); }
    }).catch((caught: unknown) => {
      if (mounted) { setError(caught instanceof Error ? caught.message : 'Cannot load consolidated releases.'); setLoading(false); }
    });
    return () => { mounted = false; };
  }, [repository]);

  const allowDiscard = () => !isDirty || window.confirm('This consolidated release has unsaved configuration changes. Discard them?');
  const open = (item: ConsolidatedRelease) => {
    setViewingId(item.id); setIsCreating(false); setName(item.name); setSelected([...item.sourceReleaseIds]);
    setTab('overview'); setError(null); onWorkspaceChange(true);
  };
  const create = () => {
    setViewingId(null); setIsCreating(true); setName(''); setSelected([]);
    setTab('configuration'); setError(null); onWorkspaceChange(true);
  };
  const back = () => {
    if (busy || !allowDiscard()) return;
    onDirtyChange(false); onWorkspaceChange(false); setIsCreating(false); setViewingId(null); setError(null);
  };
  const selectTab = (next: Tab) => {
    if (busy || (next !== tab && !allowDiscard())) return;
    if (next === 'configuration' && active) {
      setName(active.name); setSelected([...active.sourceReleaseIds]);
    }
    setTab(next);
  };
  const toggle = (id: string, checked: boolean) => setSelected(current =>
    checked ? current.includes(id) ? current : [...current, id] : current.filter(source => source !== id));
  const run = async (operation: () => Promise<void>) => {
    if (busy || loading) return;
    setBusy(true); setError(null);
    try { await operation(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Consolidated release operation failed.'); }
    finally { setBusy(false); }
  };
  const save = () => { void run(async () => {
    const original = isCreating ? null : items.find(item => item.id === viewingId);
    if (!isCreating && !original) throw new Error('Consolidated release is no longer available. Return to Release Management and reload.');
    const id = original?.id ?? crypto.randomUUID();
    const saved = await repository.save(id, { name, sourceReleaseIds: selected }, availableIds, original?.revision ?? null);
    setItems(current => isCreating ? [saved, ...current] : current.map(item => item.id === id ? saved : item));
    setViewingId(saved.id); setIsCreating(false); setName(saved.name); setSelected([...saved.sourceReleaseIds]);
    // The delivery overview remounts with the saved composition when selected.
    setTab('overview');
  }); };
  const remove = (item: ConsolidatedRelease) => {
    if (!window.confirm(`Delete consolidated release "${item.name}"? Its individual releases will remain unchanged.`)) return;
    void run(async () => { await repository.delete(item); await refresh(); });
  };

  if (workspaceOpen) {
    const title = isCreating ? 'New Consolidated Release' : active?.name ?? 'Consolidated Release';
    return <section aria-label="Consolidated Release Page" style={{display:'grid',gap:16}}>
      <div style={{display:'flex',gap:12,justifyContent:'space-between',alignItems:'center',flexWrap:'wrap'}}>
        <div><small style={{color:'#617188'}}>Consolidated Release</small><h1 style={{margin:'4px 0'}}>{title}</h1>
          <p style={{margin:0,color:'#617188',fontSize:13}}>{isCreating ? 'Choose participating releases to create a combined view.' : `${active?.sourceReleaseIds.length ?? 0} individual releases · Delivery outlook`}</p>
        </div>
        <button type="button" disabled={busy} onClick={back} style={button}>Back to Release Management</button>
      </div>
      <nav aria-label="Consolidated workspace tabs" style={{display:'flex',gap:8,borderBottom:'1px solid #dbe3ee',paddingBottom:9}}>
        <button type="button" disabled={isCreating || busy} aria-current={tab === 'overview' ? 'page' : undefined}
          onClick={() => selectTab('overview')} style={{...button,background:tab === 'overview' ? '#eef4ff' : '#fff',fontWeight:tab === 'overview' ? 700 : 400}}>Delivery Overview</button>
        <button type="button" disabled={busy} aria-current={tab === 'configuration' ? 'page' : undefined}
          onClick={() => selectTab('configuration')} style={{...button,background:tab === 'configuration' ? '#eef4ff' : '#fff',fontWeight:tab === 'configuration' ? 700 : 400}}>Configuration</button>
        <button type="button" disabled={isCreating || busy} aria-current={tab === 'impacts' ? 'page' : undefined}
          onClick={() => selectTab('impacts')} style={{...button,background:tab === 'impacts' ? '#eef4ff' : '#fff',fontWeight:tab === 'impacts' ? 700 : 400}}>Delivery Impacts</button>
      </nav>
      {loading && <p role="status">Loading consolidated release…</p>}
      {error && <p role="alert" style={{color:'#b42318'}}>{error}</p>}
      {!isCreating && !active && !loading && <div role="alert" style={card}>This consolidated release is no longer available. Return to Release Management.</div>}
      {tab === 'overview' && active && <ConsolidatedReleaseWorkspace key={`${active.id}:${active.revision}`} client={client} consolidated={active} onClose={back} embedded onSavingChange={setBusy} />}
      {tab === 'impacts' && active && <ConsolidatedDeliveryImpacts key={`${active.id}:${active.revision}`} client={client} consolidated={active} onSavingChange={setBusy} />}
      {tab === 'configuration' && (isCreating || active) && <section aria-label="Consolidated Release Configuration" style={{...card,display:'grid',gap:14}}>
        <div><h2 style={{margin:'0 0 4px'}}>{isCreating ? 'Create Consolidated Release' : 'Edit Consolidated Release'}</h2>
          <p style={{margin:0,color:'#617188',fontSize:13}}>Individual releases retain their scope, baselines, actuals and ownership.</p></div>
        <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Consolidated release name
          <input aria-label="Consolidated release name" disabled={busy} maxLength={160} value={name}
            onChange={e => setName(e.target.value)} style={{padding:10,border:'1px solid #b8c6d8',borderRadius:8}} />
        </label>
        <fieldset disabled={busy} style={{border:'1px solid #dbe3ee',borderRadius:9,padding:12}}>
          <legend>Select 2 or more individual releases</legend>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',gap:10}}>
            {releases.map(release => <label key={release.id} style={{display:'flex',gap:8,alignItems:'center'}}>
              <input type="checkbox" checked={selected.includes(release.id)} onChange={e => toggle(release.id,e.target.checked)} />
              <span>{release.draft.release.releaseName}</span>
            </label>)}
          </div>
        </fieldset>
        <p style={{margin:0,color:'#617188',fontSize:12}}>Selected {selected.length} · Teams maintain sprint alignment and unique scope. Changes apply only after Save.</p>
        <div style={{display:'flex',gap:8}}>
          <button type="button" disabled={busy || !name.trim() || selected.length < 2 || (!isCreating && !isDirty)}
            onClick={save} style={{...button,background:'#2767cf',color:'#fff',borderColor:'#2767cf'}}>{busy?'Saving…':'Save Consolidated Release'}</button>
          <button type="button" disabled={busy} onClick={() => {
            if (isCreating) back(); else if (active && allowDiscard()) { setName(active.name); setSelected([...active.sourceReleaseIds]); setTab('overview'); }
          }} style={button}>Cancel</button>
        </div>
      </section>}
    </section>;
  }

  return <section aria-label="Consolidated Release Management" style={{display:'grid',gap:14,marginTop:28}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
      <div><h2 style={{marginBottom:4}}>Consolidated Releases</h2>
        <p style={{color:'#617188',marginTop:0}}>Saved combinations of individual releases. Open one to view delivery or edit its configuration.</p></div>
      <button type="button" onClick={create} disabled={loading || busy || !!error || releases.length < 2}
        style={{...button,background:'#2767cf',color:'#fff',borderColor:'#2767cf'}}>+ New Consolidated Release</button>
    </div>
    {loading && <p role="status">Loading consolidated releases…</p>}
    {error && <div role="alert" style={{...card,borderColor:'#d56767',color:'#9c2929'}}>
      <strong>Consolidated Release Management</strong><p>{error}</p>
      <button type="button" disabled={busy} onClick={() => { void run(refresh); }} style={button}>Retry</button>
    </div>}
    {!loading && !error && releases.length < 2 && <p style={card}>Create at least two saved individual releases before consolidating them.</p>}
    {!loading && !error && items.length === 0 && <p style={card}>No consolidated releases saved yet.</p>}
    {!loading && items.map(item => <article key={item.id} style={card}>
      <div style={{display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
        <div><h3 style={{margin:'0 0 4px'}}>{item.name}</h3>
          <small style={{color:'#617188'}}>Updated {new Date(item.updatedAt).toLocaleString()} · {item.sourceReleaseIds.length} individual releases</small></div>
        <span style={{color:'#617188',fontSize:12}}>Virtual release</span>
      </div>
      <p style={{fontSize:13,color:'#42546e'}}>{item.sourceReleaseIds.map(id => knownReleases.get(id) ?? `Missing source (${id})`).join(' · ')}</p>
      <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
        <button type="button" disabled={busy} onClick={() => open(item)} style={{...button,background:'#eef4ff'}}>Open</button>
        <button type="button" disabled={busy} onClick={() => remove(item)} style={button}>Delete</button>
      </div>
    </article>)}
  </section>;
}
