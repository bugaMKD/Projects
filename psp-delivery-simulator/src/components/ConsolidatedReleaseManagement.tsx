import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReleaseRecord } from '../models/ReleaseRecord';
import type { ConsolidatedRelease } from '../models/ConsolidatedRelease';
import { SupabaseConsolidatedReleaseRepository } from '../repositories/SupabaseConsolidatedReleaseRepository';

const card: React.CSSProperties = { border: '1px solid #dbe3ee', borderRadius: 12, background:'#fff', padding: 18 };
const button: React.CSSProperties = { border: '1px solid #b8c6d8', borderRadius: 8, padding: '9px 13px', background:'#fff', color:'#23364f', cursor:'pointer', font:'inherit' };

/** Manage saved compositions only. Aggregation and consolidated workspace are later iterations. */
export function ConsolidatedReleaseManagement({ client, releases }: {
  client: SupabaseClient;
  releases: readonly ReleaseRecord[];
}) {
  const repository = useMemo(() => new SupabaseConsolidatedReleaseRepository(client), [client]);
  const [items, setItems] = useState<ConsolidatedRelease[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const availableIds = releases.map(release => release.id);
  const knownReleases = new Map(releases.map(release => [release.id, release.draft.release.releaseName]));
  const refresh = useCallback(async () => {
    const loaded = await repository.list();
    setItems(loaded);
    setError(null);
  }, [repository]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void repository.list().then(loaded => {
      if (active) { setItems(loaded); setError(null); setLoading(false); }
    }).catch((caught: unknown) => {
      if (active) { setError(caught instanceof Error ? caught.message : 'Cannot load consolidated releases.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [repository]);

  const clear = () => { setEditing(false); setEditingId(null); setName(''); setSelected([]); };
  const begin = (item?: ConsolidatedRelease) => {
    setEditing(true); setEditingId(item?.id ?? null); setName(item?.name ?? '');
    setSelected(item?.sourceReleaseIds ?? []); setError(null);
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
    const original = items.find(item => item.id === editingId);
    // A stale or missing source must NOT be silently dropped from an existing composition.
    if (editingId && !original) throw new Error('Consolidated release is no longer in the current list. Reload.');
    const id = editingId ?? crypto.randomUUID();
    await repository.save(id, { name, sourceReleaseIds: selected }, availableIds, original?.revision ?? null);
    clear(); await refresh();
  }); };
  const remove = (item: ConsolidatedRelease) => {
    if (!window.confirm(`Delete consolidated release "${item.name}"? Its individual releases will remain unchanged.`)) return;
    void run(async () => {
      await repository.delete(item);
      if (editingId === item.id) clear();
      await refresh();
    });
  };
  return <section aria-label="Consolidated Release Management" style={{display:'grid',gap:14,marginTop:28}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
      <div><h2 style={{marginBottom:4}}>Consolidated Releases</h2>
        <p style={{color:'#617188',marginTop:0}}>Saved combinations of individual releases. Aggregation and charts come in the next iterations.</p></div>
      <button type="button" onClick={() => begin()} disabled={loading || busy || !!error || releases.length < 2}
        style={{...button,background:'#2767cf',color:'#fff',borderColor:'#2767cf'}}>+ New Consolidated Release</button>
    </div>
    {loading && <p role="status">Loading consolidated releases…</p>}
    {error && <div role="alert" style={{...card,borderColor:'#d56767',color:'#9c2929'}}>
      <strong>Consolidated Release Management</strong><p>{error}</p>
      <button type="button" disabled={busy} onClick={() => { void run(refresh); }} style={button}>Retry</button>
    </div>}
    {!loading && !error && releases.length < 2 && <p style={card}>Create at least two saved individual releases before consolidating them.</p>}
    {!loading && !error && items.length === 0 && <p style={card}>No consolidated releases saved yet.</p>}
    {editing && <div style={card} aria-label="Consolidated Release Editor">
      <h3>{editingId ? 'Edit Consolidated Release' : 'Create Consolidated Release'}</h3>
      <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Consolidated release name
        <input aria-label="Consolidated release name" disabled={busy} maxLength={160} value={name}
          onChange={e => setName(e.target.value)} style={{padding:10,border:'1px solid #b8c6d8',borderRadius:8}} />
      </label>
      <fieldset disabled={busy} style={{border:'1px solid #dbe3ee',borderRadius:9,margin:'14px 0',padding:12}}>
        <legend>Select 2 or more individual releases</legend>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(210px,1fr))',gap:10}}>
          {releases.map(release => <label key={release.id} style={{display:'flex',gap:8,alignItems:'center'}}>
            <input type="checkbox" checked={selected.includes(release.id)} onChange={e => toggle(release.id,e.target.checked)} />
            <span>{release.draft.release.releaseName}</span>
          </label>)}
        </div>
      </fieldset>
      <p style={{color:'#617188',fontSize:12}}>Selected {selected.length} · Sources remain independently editable. Sprint alignment and unique scope are managed by participating teams.</p>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" disabled={busy || !name.trim() || selected.length < 2} onClick={save}
          style={{...button,background:'#2767cf',color:'#fff',borderColor:'#2767cf'}}>{busy?'Saving…':'Save Consolidated Release'}</button>
        <button type="button" disabled={busy} style={button} onClick={clear}>Cancel</button>
      </div>
    </div>}
    {!loading && items.map(item => <article key={item.id} style={card}>
      <div style={{display:'flex',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
        <div><h3 style={{margin:'0 0 4px'}}>{item.name}</h3>
          <small style={{color:'#617188'}}>Updated {new Date(item.updatedAt).toLocaleString()} · {item.sourceReleaseIds.length} individual releases</small></div>
        <span style={{color:'#617188',fontSize:12}}>Virtual release</span>
      </div>
      <p style={{fontSize:13,color:'#42546e'}}>{item.sourceReleaseIds.map(id => knownReleases.get(id) ?? `Missing source (${id})`).join(' · ')}</p>
      <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
        <button type="button" disabled={busy} onClick={() => begin(item)} style={button}>Open / Edit</button>
        <button type="button" disabled={busy} onClick={() => remove(item)} style={button}>Delete</button>
      </div>
    </article>)}
  </section>;
}
