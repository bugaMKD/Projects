import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../pspSidebar.css';
import { identifyEnvironment } from '../services/EnvironmentIdentification';
import '../pspWorkspacePicker.css';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CurrentReleasePlan } from '../models/CurrentReleasePlan';
import type { ReleaseInputs, ReleaseRecord } from '../models/ReleaseRecord';
import { saveDraftRelease, establishRelease, replaceReleaseSprintResults } from '../models/ReleaseRecord';
import { sameJsonValue } from '../models/JsonValueEquality';
import type { EstablishedBaseline } from '../models/EstablishedBaseline';
import { getSprintResults, parseSprintResult, validateSprintResults, type SprintResult } from '../models/SprintResult';
import { historicalMock } from '../mockData';
import { getInitialDraftBaselineConfig } from '../data/originalReleaseDataset';
import { DEFAULT_SPRINT_CAPACITY_MEMBERS } from '../models/DraftSprintCapacityInput';
import { ReleaseManagement } from '../components/ReleaseManagement';
import { ConsolidatedReleaseManagement } from '../components/ConsolidatedReleaseManagement';
import ReleaseWorkspace from '../ReleaseWorkspace';
import { INITIAL_NAVIGATION, navigateToManagement, navigateToNewRelease, navigateToSavedRelease, reconcileDeletedRelease, type NavigationState } from '../navigation/ReleaseNavigation';
import { duplicateReleaseToNewSession } from '../services/DuplicateRelease';
import { editWorkspaceSession, hasUnsavedDraftChanges, hydrateWorkspaceSession, prepareWorkspaceCurrentPlanSave, newWorkspaceSession, type WorkspaceSession } from '../services/ReleaseWorkspaceOperations';
import { RELEASE_SCHEMA_VERSION } from '../models/ReleaseRecord';
import { PSP_BACKUP_FORMAT, PSP_BACKUP_VERSION, serializeReleaseBackup } from '../services/ReleaseBackup';
import { parseReleaseCollection } from '../repositories/LocalStorageReleaseRepository';
import { ReleaseConflictError, SupabaseReleaseRepository } from '../repositories/SupabaseReleaseRepository';
import { SupabaseDeliveryImpactRepository } from '../repositories/SupabaseDeliveryImpactRepository';
import type { ImpactRegister } from '../models/DeliveryImpactAudit';

/** Authenticated PSP workspace; all persistence goes to Supabase, never localStorage. */
export function CloudWorkspaceApp({ client, userId, userEmail, onSignOut, signingOut = false }: {
  client: SupabaseClient;
  userId: string;
  userEmail?: string;
  onSignOut?: () => void;
  signingOut?: boolean;
}) {
  const environment = identifyEnvironment(import.meta.env.VITE_SUPABASE_URL);
  const repository = useMemo(() => new SupabaseReleaseRepository(client), [client, userId]);
  // Keep listing separate from the open release's revision snapshot. A list refresh
  // must never advance the save revision of a stale workspace.
  const listRepository = useMemo(() => new SupabaseReleaseRepository(client), [client, userId]);
  const impactRepository = useMemo(() => new SupabaseDeliveryImpactRepository(client), [client, userId]);
  const [impactRegister, setImpactRegister] = useState<ImpactRegister | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [protectedImpactIds, setProtectedImpactIds] = useState<string[]>([]);
  const [navigation, setNavigation] = useState<NavigationState>(INITIAL_NAVIGATION);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [consolidatedWorkspaceOpen, setConsolidatedWorkspaceOpen] = useState(false);
  const [managementTab, setManagementTab] = useState<'individual' | 'consolidated'>('individual');
  const consolidatedDirtyRef = useRef(false);
  const setConsolidatedDirty = useCallback((value: boolean) => { consolidatedDirtyRef.current = value; }, []);
  const [session, setSession] = useState<WorkspaceSession | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [releases, setReleases] = useState<ReleaseRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const dirtyRef = useRef(false);

  const refresh = useCallback(async () => {
    const rows = await listRepository.listReleases();
    setReleases(rows);
    setError(null);
    return rows;
  }, [listRepository]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void listRepository.listReleases().then(rows => {
      if (active) { setReleases(rows); setError(null); setLoading(false); }
    }).catch((caught: unknown) => {
      if (active) { setError(caught instanceof Error ? caught.message : 'Unable to load cloud releases.'); setLoading(false); }
    });
    return () => { active = false; };
  }, [listRepository]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current || consolidatedDirtyRef.current || pendingRef.current) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const acceptLeave = () => !pendingRef.current && (!dirtyRef.current && !consolidatedDirtyRef.current || window.confirm('There are unsaved changes. Discard them?'));
  const explain = (caught: unknown) => caught instanceof ReleaseConflictError
    ? `${caught.message} Changes were not confirmed. Refresh and reopen the release before retrying.`
    : caught instanceof Error ? caught.message : 'Cloud operation failed.';

  // Pending guard must be synchronous: a double-click before React re-render cannot issue two writes.
  const run = async <T,>(operation: () => Promise<T>): Promise<T> => {
    if (pendingRef.current || loading) throw new Error('Cloud operation already in progress.');
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try { return await operation(); }
    catch (caught) { setError(explain(caught)); throw caught; }
    finally { pendingRef.current = false; setPending(false); }
  };
  const runButton = (operation: () => Promise<void>) => { void run(operation).catch(() => {}); };

  const goManagement = () => {
    if (!acceptLeave()) return;
    dirtyRef.current = false;
    setConsolidatedWorkspaceOpen(false); consolidatedDirtyRef.current = false;
    setNavigation(navigateToManagement);
    runButton(async () => { await refresh(); });
  };
  const newRelease = () => {
    if (!acceptLeave() || error || loading) return;
    const inputs: ReleaseInputs = {
      release: getInitialDraftBaselineConfig(),
      historical: { ...historicalMock },
      sprintMembers: DEFAULT_SPRINT_CAPACITY_MEMBERS.map(item => ({ ...item })),
    };
    setImpactRegister(null); setImpactError(null); setProtectedImpactIds([]);
    setSession(newWorkspaceSession(crypto.randomUUID(), new Date().toISOString(), inputs));
    setEpoch(value => value + 1);
    dirtyRef.current = true;
    setNavigation(navigateToNewRelease());
  };
  const openRelease = (id: string) => {
    if (!acceptLeave() || error) return;
    runButton(async () => {
      const record = await repository.getRelease(id);
      if (!record) throw new Error('Release not found. Refresh the cloud release list.');
      // Validate and load audit history before presenting an editable cloud release.
      const impacts = await impactRepository.load(id);
      // Fail closed: if shared ownership cannot be checked, do not enable editing.
      const protectedIds = await impactRepository.findSharedImpactIds(id, impacts.entries.map(entry => entry.id));
      setProtectedImpactIds(protectedIds);
      setImpactRegister(impacts); setImpactError(null);
      setSession(hydrateWorkspaceSession(record));
      setEpoch(value => value + 1);
      dirtyRef.current = false;
      setNavigation(navigateToSavedRelease(id, [record]));
    });
  };
  const duplicate = (id: string) => {
    if (!acceptLeave() || error) return;
    runButton(async () => {
      const record = await repository.getRelease(id);
      if (!record) throw new Error('Source release not found. Refresh.');
      setImpactRegister(null); setImpactError(null); setProtectedImpactIds([]);
      setSession(duplicateReleaseToNewSession(record, crypto.randomUUID(), new Date().toISOString()));
      setEpoch(value => value + 1);
      dirtyRef.current = true;
      setNavigation(navigateToNewRelease());
    });
  };
  const remove = (id: string) => {
    const record = releases.find(item => item.id === id);
    if (!record || !acceptLeave()) return;
    if (!window.confirm(`Delete cloud release "${record.draft.release.releaseName}"? This cannot be undone.`)) return;
    runButton(async () => {
      await repository.deleteRelease(id);
      setNavigation(current => reconcileDeletedRelease(current, id));
      if (session?.saved.id === id) { setSession(null); setImpactRegister(null); setImpactError(null); setProtectedImpactIds([]); dirtyRef.current = false; }
      await refresh();
    });
  };
  const downloadBackup = () => {
    if (pendingRef.current || loading || error) return;
    runButton(async () => {
      // Export from a fresh validated server snapshot, not a possibly stale UI list.
      const rows = await listRepository.listReleases();
      const backup = {
        format: PSP_BACKUP_FORMAT,
        backupVersion: PSP_BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        collection: parseReleaseCollection({ schemaVersion: RELEASE_SCHEMA_VERSION, releases: rows }),
      };
      const blob = new Blob([serializeReleaseBackup(backup)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `psp-cloud-backup-${backup.exportedAt.slice(0, 10)}.json`;
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
  };

  const persist = (create: (active: WorkspaceSession) => ReleaseRecord | Promise<ReleaseRecord>) => run(async () => {
    if (!session) throw new Error('No active release.');
    const next = await create(session);
    // Leave the UI/session unchanged until Supabase confirms the write.
    await repository.saveRelease(next);
    setSession(hydrateWorkspaceSession(next));
    if (!session.persisted) {
      // A newly saved release is now eligible for delivery-impact writes.
      // A failure to read impacts must NOT be reported as failure to save the release.
      try {
        const impacts = await impactRepository.load(next.id);
        setProtectedImpactIds(await impactRepository.findSharedImpactIds(next.id, impacts.entries.map(entry => entry.id)));
        setImpactRegister(impacts); setImpactError(null);
      }
      catch (caught) {
        setImpactRegister(null); setProtectedImpactIds([]);
        setImpactError(caught instanceof Error ? `Release saved, but impacts could not load: ${caught.message}. Reopen release to retry.` : 'Release saved, but impact load failed. Reopen release.');
      }
    }
    dirtyRef.current = false;
    // A list-refresh failure must not be mistaken for a failed write.
    try { await refresh(); }
    catch { setError('Release saved, but the cloud list could not refresh. Refresh the list before continuing.'); }
  });
  const saveDraft = (inputs: ReleaseInputs) => persist(active => {
    if (active.saved.baselineStatus !== 'draft') throw new Error('Established baseline inputs are locked.');
    const edited = editWorkspaceSession(active, inputs);
    return saveDraftRelease(active.saved, new Date().toISOString(), edited.committed);
  });
  const saveCurrentPlan = (plan: CurrentReleasePlan) => persist(active =>
    prepareWorkspaceCurrentPlanSave(active, new Date().toISOString(), plan));
  const establish = (inputs: ReleaseInputs, snapshot: EstablishedBaseline) => persist(async active => {
    if (active.saved.baselineStatus !== 'draft') throw new Error('Baseline already established.');
    if (active.persisted) {
      const latest = await impactRepository.load(active.saved.id);
      setImpactRegister(latest);
      setProtectedImpactIds(await impactRepository.findSharedImpactIds(active.saved.id, latest.entries.map(entry => entry.id)));
      const included = latest.entries.filter(e => !e.isDeleted && e.isAffectingDelivery).sort((a,b) => a.id.localeCompare(b.id));
      const expected = [...(snapshot.includedImpacts ?? [])].sort((a,b) => a.id.localeCompare(b.id));
      if (!sameJsonValue(included, expected)) {
        throw new Error('Delivery impacts changed since the draft BL was shown. Review the updated forecast before establishing BL.');
      }
    }
    const edited = editWorkspaceSession(active, inputs);
    const draft = saveDraftRelease(active.saved, new Date().toISOString(), edited.committed);
    return establishRelease(draft, new Date().toISOString(), snapshot);
  });
  const saveResults = (results: readonly SprintResult[]) => persist(active => {
    if (!active.persisted || hasUnsavedDraftChanges(active)) throw new Error('Save Draft before recording actuals.');
    validateSprintResults(results);
    const previous = getSprintResults(active.saved);
    if (results.length !== previous.length && results.length !== previous.length + 1) {
      throw new Error('Sprint results may update entries or append exactly one sprint.');
    }
    return replaceReleaseSprintResults(active.saved, new Date().toISOString(), results);
  });
  const recordSprint = (points: string, se: string, qa: string) => {
    if (!session) return Promise.reject(new Error('No release selected.'));
    return saveResults([...getSprintResults(session.saved), parseSprintResult(points, se, qa)]);
  };
  const correctSprint = (results: readonly SprintResult[]) => {
    if (!session || results.length !== getSprintResults(session.saved).length) {
      return Promise.reject(new Error('Sprint corrections cannot add or remove sprints.'));
    }
    return saveResults(results);
  };

  // One awaited server transaction per change. No optimistic UI/audit updates.
  const commitImpact = (before: ImpactRegister, after: ImpactRegister): Promise<ImpactRegister> => run(async () => {
    if (!session?.persisted || impactRegister === null) throw new Error('Save and reopen the release before editing delivery impacts.');
    const confirmed = await impactRepository.apply(session.saved.id, before, after);
    setImpactRegister(confirmed);
    setImpactError(null);
    return confirmed;
  });

  const goWorkspace = () => {
    if (pendingRef.current || loading) return;
    // An active session is optional: the workspace can first offer release selection.
    if (!acceptLeave()) return;
    setConsolidatedWorkspaceOpen(false); consolidatedDirtyRef.current = false;
    setNavigation(value => ({ ...value, tab: 'workspace' }));
  };

  return <main className={`psp-shell ${sidebarOpen ? '' : 'psp-shell--collapsed'}`}>
    <aside className="psp-sidebar" aria-label="PSP navigation">
      <div className="psp-sidebar__top">
        <div className="psp-sidebar__brand" title="PSP Delivery Simulator">
          <span className="psp-sidebar__mark" aria-hidden="true">P</span>
          {sidebarOpen && <span className="psp-sidebar__brand-name">PSP <small>Delivery Simulator</small></span>}
        </div>
        <button type="button" className="psp-sidebar__toggle" aria-label={sidebarOpen ? 'Collapse navigation' : 'Expand navigation'}
          aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(open => !open)} title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}>
          {sidebarOpen ? '‹' : '›'}
        </button>
      </div>
      {environment !== 'PROD' && (
        <div className="psp-sidebar__environment">
          <span className="psp-sidebar__environment-badge"
            role="status" aria-label={environment === 'DEV' ? 'Development environment' : 'Unknown environment'}
            title={environment === 'DEV' ? 'Development environment' : 'Unknown Supabase environment'}>
            {environment}
          </span>
        </div>
      )}
      <div className="psp-sidebar__account" title={userEmail || 'Signed-in account'}>
        <span className="psp-sidebar__avatar" aria-hidden="true">{(userEmail || 'U').charAt(0).toUpperCase()}</span>
        {sidebarOpen && <span className="psp-sidebar__identity"><strong>Signed in</strong><small>{userEmail || 'Authenticated user'}</small></span>}
      </div>
      <nav className="psp-sidebar__nav" aria-label="Workspace sections">
        <button type="button" className={`psp-sidebar__item ${navigation.tab === 'management' && !consolidatedWorkspaceOpen ? 'psp-sidebar__item--active' : ''}`}
          aria-current={navigation.tab === 'management' && !consolidatedWorkspaceOpen ? 'page' : undefined} title="Release Management" disabled={pending || loading}
          onClick={goManagement}>
          <span className="psp-sidebar__item-icon" aria-hidden="true">▤</span>{sidebarOpen && <span>Release Management</span>}
        </button>
        <button type="button" className={`psp-sidebar__item ${navigation.tab === 'workspace' || consolidatedWorkspaceOpen ? 'psp-sidebar__item--active' : ''}`}
          aria-current={navigation.tab === 'workspace' || consolidatedWorkspaceOpen ? 'page' : undefined} title="Workspace"
          disabled={pending || loading} onClick={goWorkspace}>
          <span className="psp-sidebar__item-icon" aria-hidden="true">▦</span>{sidebarOpen && <span>Workspace</span>}
        </button>
      </nav>
      {onSignOut && <button type="button" className="psp-sidebar__signout" title="Sign out"
        disabled={pending || signingOut} onClick={() => { if (acceptLeave()) onSignOut(); }}>
        <span aria-hidden="true" className="psp-sidebar__item-icon">⇥</span>{sidebarOpen && <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>}
      </button>}
    </aside>
    <section className="psp-shell__main">
      <div className="psp-shell__body">
        {loading && <p role="status">Loading cloud releases…</p>}
        {pending && <p role="status">Cloud operation in progress…</p>}
        {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}
        {!loading && navigation.tab === 'management' && !consolidatedWorkspaceOpen &&
          <div className="psp-release-management-tabs" style={{display:'grid',gap:12,marginBottom:16}}>
            <div><h1 style={{margin:'0 0 4px'}}>Release Management</h1>
              <p style={{margin:'0',color:'#617188',fontSize:13}}>Manage individual and consolidated releases.</p></div>
            <div role="tablist" aria-label="Release types" style={{display:'flex',flexWrap:'wrap',gap:8,borderBottom:'1px solid #dbe3ee',paddingBottom:10}}>
              <button type="button" role="tab" aria-selected={managementTab === 'individual'}
                aria-controls="psp-individual-release-list" onClick={() => setManagementTab('individual')}
                style={{padding:'10px 14px',border:'1px solid #b8c6d8',borderRadius:8,
                  background:managementTab === 'individual' ? '#eef4ff' : '#fff',
                  fontWeight:managementTab === 'individual' ? 700 : 500,cursor:'pointer',color:'#23364f'}}>
                Individual Releases
              </button>
              <button type="button" role="tab" aria-selected={managementTab === 'consolidated'}
                aria-controls="psp-consolidated-release-list" onClick={() => setManagementTab('consolidated')}
                style={{padding:'10px 14px',border:'1px solid #b8c6d8',borderRadius:8,
                  background:managementTab === 'consolidated' ? '#eef4ff' : '#fff',
                  fontWeight:managementTab === 'consolidated' ? 700 : 500,cursor:'pointer',color:'#23364f'}}>
                Consolidated Releases
              </button>
            </div>
          </div>}
        {!loading && navigation.tab === 'management' && !consolidatedWorkspaceOpen && managementTab === 'individual' && <div id="psp-individual-release-list" role="tabpanel"><ReleaseManagement releases={releases} error={error} onRefresh={() => runButton(async () => { await refresh(); })}
          onNew={newRelease} onOpen={openRelease} onDelete={remove} onDuplicate={duplicate} onExportBackup={downloadBackup} hideTitle /></div>}
        {!loading && navigation.tab === 'management' && (consolidatedWorkspaceOpen || managementTab === 'consolidated') && <div id="psp-consolidated-release-list" role={consolidatedWorkspaceOpen ? undefined : 'tabpanel'}><ConsolidatedReleaseManagement client={client} releases={releases}
          workspaceOpen={consolidatedWorkspaceOpen} onWorkspaceChange={setConsolidatedWorkspaceOpen}
          onDirtyChange={setConsolidatedDirty} /></div>}
        {!loading && navigation.tab === 'workspace' && !session && <section className="psp-workspace-picker" aria-label="Choose release for Workspace">
          <h2>Choose a release</h2>
          <p>Select a saved release to open its Workspace. No release is selected automatically.</p>
          {releases.length === 0 ? <p>No saved releases yet. Create your first release in Release Management.</p> :
            <div className="psp-workspace-picker__list">
              {releases.map(release => <button key={release.id} type="button" disabled={pending}
                className="psp-workspace-picker__release" onClick={() => openRelease(release.id)}>
                <span>{release.draft.release.releaseName}</span>
                <small>{release.baselineStatus === 'established' ? 'Established baseline' : 'Draft'}</small>
              </button>)}
            </div>}
          <button type="button" className="psp-workspace-picker__manage" disabled={pending} onClick={goManagement}>
            Go to Release Management
          </button>
        </section>}
        {!loading && navigation.tab === 'workspace' && session && <ReleaseWorkspace key={`${session.saved.id}:${epoch}`} session={session}
          onSaveDraft={saveDraft} onSaveCurrentPlan={saveCurrentPlan} onEstablishBaseline={establish} onRecordSprint={recordSprint}
          onSaveActualChanges={correctSprint} onDirtyChange={value => { dirtyRef.current = value; }}
          impactCloudMode impactRegister={impactRegister} impactPending={pending}
          impactError={impactError} protectedImpactIds={protectedImpactIds}
          onImpactCommit={commitImpact} />}
      </div>
    </section>
  </main>;
}
