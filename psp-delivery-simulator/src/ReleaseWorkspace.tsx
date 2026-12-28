import { useEffect, useMemo, useState } from 'react';
import { HeadingHelp } from './components/HeadingHelp';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { capacityBuckets } from './mockData';
import { buildReleaseChartDataset } from './services/releaseChartData';
import { buildCurrentForecastDataset } from './services/currentForecastDataset';
import type { DeliveryImpactEntry } from './models/DeliveryImpactEntry';
import type { ImpactRegister } from './models/DeliveryImpactAudit';
import { DeliveryImpactPanel } from './components/DeliveryImpactPanel';
import type { CurrentReleasePlan } from './models/CurrentReleasePlan';
import type { ReleaseInputs } from './models/ReleaseRecord';
import type { WorkspaceSession } from './services/ReleaseWorkspaceOperations';
import { hasUnsavedDraftChanges, hasUnsavedCurrentPlanChanges } from './services/ReleaseWorkspaceOperations';
import { getSprintResults, updateSprintResult, hasSprintResultChanges, type SprintResult } from './models/SprintResult';
import { createDraftBaselineFormInput, parseDraftBaselineFormInput } from './models/DraftBaselineInput';
import { createDraftHistoricalFormInput, parseDraftHistoricalFormInput } from './models/DraftHistoricalInput';
import { commitDraftHistoricalForm } from './models/DraftHistoricalCommit';
import { createDraftSprintCapacityForm, parseDraftSprintCapacityForm } from './models/DraftSprintCapacityInput';
import { addDraftSprintMember, commitDraftSprintCapacityForm, removeDraftSprintMember } from './models/DraftSprintCapacityCommit';
import { ReleaseHistoricalCapacityView } from './components/ReleaseHistoricalCapacityView';
import { summarizeReleaseCapacity } from './services/releaseCapacitySummary';
import { calculateCapacityBalanceInsight, formatCapacityGapPercent, formatCapacityShortfall } from './services/capacityBalanceInsight';
import { calculateSprintCapacityBalance } from './services/sprintCapacityBalance';
import { establishBaseline, type EstablishedBaseline } from './models/EstablishedBaseline';
import { buildEstablishedBaselineDataset } from './services/establishedBaselineDataset';
import { getBaselineEstablishmentEligibility } from './models/BaselineEstablishmentEligibility';

// Draft BL uses the validated engine; actual progress comes from the selected release.

const formatStoryPoints = (points: number | null): string =>
  points === null ? 'N/A' : `${Number(points.toFixed(2))}`;

const formatFinish = (sprint: number | null): string =>
  sprint === null ? 'Not forecastable' : sprint === 0 ? 'Start' : `Sprint ${sprint}`;

function Metric({ title, value, detail, help }: { title: string; value: string; detail?: string; help?: string }) {
  return <article className="metric"><div className="metric__label">{help ? <HeadingHelp title={title}>{help}</HeadingHelp> : title}</div><div className="metric__value">{value}</div>{detail && <div className="metric__detail">{detail}</div>}</article>;
}
function SectionHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description?: string }) {
  return <div className="section-heading psp-compact-heading"><h2 aria-label={title}><HeadingHelp title={title}>{description && <span>{description}</span>}<span>{eyebrow}</span></HeadingHelp></h2></div>;
}
export interface ReleaseWorkspaceProps {
  session: WorkspaceSession;
  onSaveDraft: (inputs: ReleaseInputs) => void | Promise<void>;
  onSaveCurrentPlan: (plan: CurrentReleasePlan) => void | Promise<void>;
  onEstablishBaseline: (inputs: ReleaseInputs, baseline: EstablishedBaseline) => void | Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onRecordSprint: (pointsText: string, seDaysText: string, qaDaysText: string) => void | Promise<void>;
  onSaveActualChanges: (results: readonly SprintResult[]) => void | Promise<void>;
  /** Supabase-controlled impact register; omit these props for local preview mode. */
  impactCloudMode?: boolean;
  impactRegister?: ImpactRegister | null;
  impactPending?: boolean;
  impactError?: string | null;
  protectedImpactIds?: readonly string[];
  onImpactCommit?: (before: ImpactRegister, after: ImpactRegister) => Promise<ImpactRegister>;
}

export default function ReleaseWorkspace({ session, onSaveDraft, onSaveCurrentPlan, onEstablishBaseline, onDirtyChange, onRecordSprint, onSaveActualChanges, impactCloudMode, impactRegister, impactPending, impactError, protectedImpactIds = [], onImpactCommit }: ReleaseWorkspaceProps) {
  const initial = session.committed;
  const savedResults = getSprintResults(session.saved);
  const savedActuals = session.saved.completedSprintPoints;
  const established = session.saved.establishedBaseline;
  const [impactEntries, setImpactEntries] = useState<DeliveryImpactEntry[]>([]);
  const [impactFormOpen, setImpactFormOpen] = useState(false);
  const [showBLScenarios, setShowBLScenarios] = useState(false);
  const [showCFScenarios, setShowCFScenarios] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<'planning' | 'history'>('planning');
  // Each accordion controls the complete panel, not only the input fields.
  // Native <details> keeps mounted inputs intact when collapsed.
  const [releaseConfigOpen, setReleaseConfigOpen] = useState(!established);
  const [teamCapacityOpen, setTeamCapacityOpen] = useState(true);
  const [editingCapacityMemberId, setEditingCapacityMemberId] = useState<string | null>(null);
  const [capacityRowError, setCapacityRowError] = useState<string | null>(null);
  const [historicalOpen, setHistoricalOpen] = useState(!established);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sprintPointsText, setSprintPointsText] = useState('');
  const [sprintSEText, setSprintSEText] = useState('');
  const [sprintQAText, setSprintQAText] = useState('');
  const [sprintError, setSprintError] = useState<string | null>(null);
  const [editingSprintIndex, setEditingSprintIndex] = useState<number | null>(null);
  const [editingSprintText, setEditingSprintText] = useState('');
  const [editingSEText, setEditingSEText] = useState('');
  const [editingQAText, setEditingQAText] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  // Multiple applied corrections can be previewed without persisting.
  const [actualPreview, setActualPreview] = useState<SprintResult[] | null>(null);
  const displayedResults = actualPreview ?? savedResults;
  const completedActuals = displayedResults.map(result => result.completedStoryPoints);
  // The form is free to hold temporarily invalid text, but only a valid draft
  // is ever sent to the validated forecasting engine.
  const [form, setForm] = useState(() => createDraftBaselineFormInput(initial.release));
  const [validDraft, setValidDraft] = useState(() => ({...initial.release}));
  const parsed = useMemo(() => parseDraftBaselineFormInput(form), [form]);
  // Historical text is staged while typing and committed only on blur/Enter.
  // Invalid text cannot replace last valid historical assumptions.
  const [historicalForm, setHistoricalForm] = useState(() => createDraftHistoricalFormInput(initial.historical));
  const [validHistorical, setValidHistorical] = useState(() => ({...initial.historical}));
  const historicalValidation = useMemo(() => parseDraftHistoricalFormInput(historicalForm), [historicalForm]);
  // Future team capacity is PER SPRINT. Form edits are staged until blur/Enter.
  const [capacityForm, setCapacityForm] = useState(() => createDraftSprintCapacityForm(initial.sprintMembers));
  const [validSprintMembers, setValidSprintMembers] = useState(() => initial.sprintMembers.map(m => ({...m})));
  const capacityValidation = useMemo(() => parseDraftSprintCapacityForm(capacityForm), [capacityForm]);
  // Cloud draft impacts must be confirmed, except for a new unsaved release
  // which cannot yet own impacts. Never treat an unavailable saved register as empty.
  const forecastImpactEntries = impactCloudMode ? (session.persisted ? impactRegister?.entries : []) : impactEntries;
  const draftData = useMemo(() => {
    if (established) return null;
    const draft = buildReleaseChartDataset({
      originalScopeStoryPoints: validDraft.scopeStoryPoints,
      historical: validHistorical,
      originalSprintMembers: validSprintMembers,
      variationPercent: validDraft.variationPercent,
      completedSprintPoints: completedActuals,
      impactEntries: forecastImpactEntries ?? [],
    });
    if (forecastImpactEntries) return draft;
    const unknown = { optimistic:null, realistic:null, pessimistic:null };
    return { ...draft, forecastStatus:'not-forecastable' as const, forecastError:'Delivery impacts have not loaded. Reopen the release to retry.',
      forecastFinishes:unknown, originalAtCurrentSprint:unknown,
      chartData:draft.chartData.map(point => ({ ...point, ...unknown })) };
  }, [established, validDraft, validHistorical, validSprintMembers, completedActuals, forecastImpactEntries]);
  const data = useMemo(() => established
    ? buildEstablishedBaselineDataset(established, completedActuals)
    : draftData!, [established, completedActuals, draftData]);
  // Preserve baseline capacity for reference; current capacity follows applied planning inputs.
  const baselineCapacity = useMemo(() => summarizeReleaseCapacity(
    established?.historical ?? validHistorical,
    established?.sprintMembers ?? validSprintMembers,
  ), [established, validHistorical, validSprintMembers]);
  const currentCapacity = useMemo(() => summarizeReleaseCapacity(
    established?.historical ?? validHistorical,
    validSprintMembers,
  ), [established, validHistorical, validSprintMembers]);
  // Presentation only: 5% tolerance does NOT alter SE/QA-constrained delivery forecasts.
  const capacityInsight = calculateCapacityBalanceInsight({
    sePotentialStoryPointsPerSprint: currentCapacity.se.potentialStoryPointsPerSprint,
    qaPotentialStoryPointsPerSprint: currentCapacity.qa.potentialStoryPointsPerSprint,
    historicalDeliveredStoryPoints: (established?.historical ?? validHistorical).deliveredStoryPoints,
    historicalSeEffectiveDays: (established?.historical ?? validHistorical).seEffectiveDays,
    historicalQaEffectiveDays: (established?.historical ?? validHistorical).qaEffectiveDays,
  });
  const capacityBalance = capacityInsight.label;
  // Comparison isolates future-team changes; historical productivity stays constant.
  // The validated chart dataset remains the source for forecasted completion.
  const referenceCapacity = useMemo(() => summarizeReleaseCapacity(
    established?.historical ?? validHistorical,
    established?.sprintMembers ?? initial.sprintMembers,
  ), [established, validHistorical, initial.sprintMembers]);
  const currentVelocity = currentCapacity.realisticStoryPointsPerSprint;
  const referenceVelocity = referenceCapacity.realisticStoryPointsPerSprint;
  const velocityDelta = currentVelocity === null || referenceVelocity === null
    ? null : currentVelocity - referenceVelocity;
  const velocityDeltaLabel = velocityDelta === null ? 'Not available'
    : Math.abs(velocityDelta) < 1e-9 ? 'No change'
    : `${velocityDelta > 0 ? '+' : ''}${formatStoryPoints(velocityDelta)} SP/sprint`;
  const displayedRelease = validDraft;
  const baselineScope = established?.release.scopeStoryPoints ?? validDraft.scopeStoryPoints;
  const eligibility = getBaselineEstablishmentEligibility(form, validDraft, historicalForm, validHistorical, capacityForm, validSprintMembers);
  const currentInputs = useMemo<ReleaseInputs>(() => ({
    release: validDraft, historical: validHistorical, sprintMembers: validSprintMembers,
  }), [validDraft, validHistorical, validSprintMembers]);
  const currentPlan = useMemo<CurrentReleasePlan>(() => ({
    scopeStoryPoints: validDraft.scopeStoryPoints,
    variationPercent: validDraft.variationPercent,
    sprintMembers: validSprintMembers,
  }), [validDraft, validSprintMembers]);
  // In cloud mode use only confirmed register data; a missing register must not
  // masquerade as a forecast with zero impacts.
  const { dataset: currentForecast, error: currentForecastError } = useMemo(() => {
    if (!established) return { dataset: null, error: null };
    if (!forecastImpactEntries) return { dataset: null, error: 'Delivery impacts have not loaded. Reopen the release to retry.' };
    try {
      return { dataset: buildCurrentForecastDataset(established, currentPlan, completedActuals, forecastImpactEntries), error: null };
    } catch (cause) {
      return { dataset: null, error: cause instanceof Error ? cause.message : 'Unable to calculate Current Forecast.' };
    }
  }, [established, currentPlan, completedActuals, forecastImpactEntries]);
  const chartData = currentForecast?.chartData ?? data.chartData.map(point => ({ ...point, currentScope: displayedRelease.scopeStoryPoints }));
  const expectedRealisticCompletion = established
    ? currentForecast?.forecastFinishes.realistic ?? null
    : data.forecastFinishes.realistic;
  const scopeChanged = !!established && baselineScope !== displayedRelease.scopeStoryPoints;
  const dirty = established
    ? hasUnsavedCurrentPlanChanges(session, currentPlan) || !eligibility.allowed || editingCapacityMemberId !== null
    : hasUnsavedDraftChanges({ ...session, committed: currentInputs }) || !eligibility.allowed;
  const actualPreviewDirty = hasSprintResultChanges(savedResults, actualPreview);
  const pendingSprintEntry = sprintPointsText.trim() !== '' || sprintSEText.trim() !== '' || sprintQAText.trim() !== '';
  const pendingSprintCorrection = editingSprintIndex !== null;
  const canEditActuals = session.persisted && !dirty;
  const planEditingBlocked = saving || (established !== null && (!!impactPending || actualPreviewDirty || pendingSprintCorrection || pendingSprintEntry));
  const canEstablish = !established && !!draftData && !draftData.forecastError && eligibility.allowed && !saving &&
    !impactPending && !impactFormOpen && !actualPreviewDirty && !pendingSprintCorrection && !pendingSprintEntry && editingCapacityMemberId === null;
  const canSaveCurrentPlan = !!established && session.persisted && dirty && eligibility.allowed && editingCapacityMemberId === null && !planEditingBlocked;
  const parseField = (text: string, label: string): number => {
    if (!text.trim() || !Number.isFinite(Number(text)) || Number(text) < 0) throw new Error(`${label} must be non-negative.`);
    return Number(text);
  };
  const parseNullableField = (text: string, label: string): number | null => text.trim() === '' ? null : parseField(text, label);
  const isNextSprintValid = [sprintPointsText, sprintSEText, sprintQAText].every(text => text.trim() !== '' && Number.isFinite(Number(text)) && Number(text) >= 0);
  const isEditValid = editingSprintText.trim() !== '' && Number.isFinite(Number(editingSprintText)) && Number(editingSprintText) >= 0 &&
    [editingSEText, editingQAText].every(text => text.trim() === '' || (Number.isFinite(Number(text)) && Number(text) >= 0));
  const applySprintPreview = () => {
    if (editingSprintIndex === null) return;
    try {
      const edited = {
        completedStoryPoints: parseField(editingSprintText, 'Completed SP'),
        seEffectiveDays: parseNullableField(editingSEText, 'Actual SE effective days'),
        qaEffectiveDays: parseNullableField(editingQAText, 'Actual QA effective days'),
      };
      // Legacy missing days stay null unless explicitly entered by the user.
      const next = updateSprintResult(displayedResults, editingSprintIndex, edited);
      setActualPreview(hasSprintResultChanges(savedResults, next) ? next : null);
      setEditingSprintIndex(null);
      setEditingSprintText('');
      setEditError(null);
    } catch (error) { setEditError(error instanceof Error ? error.message : 'Invalid sprint correction.'); }
  };
  const discardSprintPreview = () => {
    setActualPreview(null);
    setEditingSprintIndex(null);
    setEditingSprintText('');
    setEditError(null);
  };
  // Await remote writes before clearing form fields or a correction preview.
  // Local repository callbacks also work here (await accepts void).
  const runSave = async (work: () => void | Promise<void>, onSuccess: () => void, onFailure: (message: string) => void) => {
    if (saving) return;
    setSaving(true);
    try { await work(); onSuccess(); }
    catch (error) { onFailure(error instanceof Error ? error.message : 'Save failed.'); }
    finally { setSaving(false); }
  };
  const saveSprintCorrections = () => {
    if (!actualPreviewDirty || !actualPreview || !canEditActuals || pendingSprintCorrection || saving) return;
    const changes = actualPreview;
    void runSave(() => onSaveActualChanges(changes), () => {
      setActualPreview(null); setEditError(null);
    }, setEditError);
  };
  useEffect(() => { onDirtyChange(dirty || pendingSprintEntry || pendingSprintCorrection || actualPreviewDirty || saving); }, [dirty, pendingSprintEntry, pendingSprintCorrection, actualPreviewDirty, saving, onDirtyChange]);
  const recordSprint = () => {
    if (saving) return;
    if (actualPreviewDirty || pendingSprintCorrection) { setSprintError('Save or discard the sprint correction before adding a new sprint.'); return; }
    if (!isNextSprintValid) { setSprintError('Enter completed SP and actual SE/QA effective days (all non-negative).'); return; }
    void runSave(() => onRecordSprint(sprintPointsText, sprintSEText, sprintQAText), () => {
      setSprintPointsText(''); setSprintSEText(''); setSprintQAText(''); setSprintError(null);
    }, setSprintError);
  };
  const saveDraft = () => {
    if (saving || established || !eligibility.allowed || actualPreviewDirty || pendingSprintCorrection) return;
    void runSave(() => onSaveDraft(currentInputs), () => setActionError(null), setActionError);
  };
  const saveCurrentPlan = () => {
    if (!canSaveCurrentPlan) return;
    void runSave(() => onSaveCurrentPlan(currentPlan), () => setActionError(null), setActionError);
  };
  const discardCurrentPlan = () => {
    if (!established || planEditingBlocked) return;
    setForm(createDraftBaselineFormInput(session.committed.release));
    setValidDraft({...session.committed.release});
    setCapacityForm(createDraftSprintCapacityForm(session.committed.sprintMembers));
    setValidSprintMembers(session.committed.sprintMembers.map(m => ({...m})));
    setEditingCapacityMemberId(null);
    setCapacityRowError(null);
    setActionError(null);
  };
  const establish = () => {
    if (!canEstablish || !draftData) return;
    void runSave(() => {
      const snapshot = establishBaseline(validDraft, validHistorical, validSprintMembers, draftData);
      return onEstablishBaseline(currentInputs, snapshot);
    }, () => setActionError(null), setActionError);
  };
  const commitCapacity = (nextForm: typeof capacityForm = capacityForm) => {
    if (planEditingBlocked) return;
    const result = commitDraftSprintCapacityForm(nextForm, validSprintMembers);
    if (result.applied) setValidSprintMembers(result.members);
  };
  const updateCapacityMember = (id: string, field: 'name' | 'role' | 'availableDaysText' | 'productivityPercentText', value: string) => {
    if (planEditingBlocked) return;
    setCapacityForm(current => current.map(member => member.id === id ? {...member,[field]:value} : member));
  };
  const addCapacityMember = (role: 'SE' | 'QA') => {
    if (planEditingBlocked) return;
    const next = addDraftSprintMember(capacityForm, role);
    setCapacityForm(next);
    commitCapacity(next);
  };
  const removeCapacityMember = (id: string) => {
    if (planEditingBlocked) return;
    const next = removeDraftSprintMember(capacityForm, id);
    setCapacityForm(next);
    commitCapacity(next);
  };
  const commitHistorical = () => {
    if (established) return;
    const result = commitDraftHistoricalForm(historicalForm, validHistorical);
    if (result.applied) setValidHistorical(result.historical);
  };

  // Scope is edited as text and committed only when the field loses focus.
  // Other controls can update the forecast immediately, but must never
  // accidentally commit a partially typed scope value.
  const updateForm = (nextForm: typeof form) => {
    if (planEditingBlocked) return;
    if (established) nextForm = {...nextForm, releaseName: established.release.releaseName};
    setForm(nextForm);
    const next = parseDraftBaselineFormInput({
      ...nextForm,
      scopeText: String(validDraft.scopeStoryPoints),
    });
    if (next.config) setValidDraft(next.config);
  };
  const commitScope = () => {
    if (planEditingBlocked) return;
    const next = parseDraftBaselineFormInput(form);
    if (next.config) setValidDraft(next.config);
  };
  const formHasErrors = Object.keys(parsed.errors).length > 0;
  const count = completedActuals.length;
  const realisticAtCurrentSprint = data.originalAtCurrentSprint.realistic;
  const realGap = realisticAtCurrentSprint === null ? null : data.completed - realisticAtCurrentSprint;
  const totalAllocation = capacityBuckets.reduce((sum,b)=>sum+b.percent,0);
  return <div className="app psp-release-workspace">
    <main className="container">
      <div className="page-intro"><div><h1 aria-label={displayedRelease.releaseName}><HeadingHelp title={displayedRelease.releaseName}>Review the frozen baseline, edit current planning assumptions and track actual delivery.</HeadingHelp></h1></div><div className="sprint-pill"><span className="status-dot"/> Completed sprint {count}</div></div>
      <nav aria-label="Release workspace tabs" role="tablist" style={{display:'flex',gap:8,marginBottom:10,flexWrap:'wrap'}}>
        <button id="release-planning-tab" role="tab" type="button" aria-selected={workspaceTab === 'planning'} aria-controls="release-planning-panel" onClick={() => setWorkspaceTab('planning')}
          style={{padding:'7px 14px',borderRadius:8,border:'1px solid #cbd5e1',background:workspaceTab === 'planning' ? '#2563eb' : '#fff',color:workspaceTab === 'planning' ? '#fff' : '#334155',fontWeight:700,cursor:'pointer'}}>Release Planning</button>
        <button id="historical-data-tab" role="tab" type="button" aria-selected={workspaceTab === 'history'} aria-controls="historical-data-panel" onClick={() => setWorkspaceTab('history')}
          style={{padding:'7px 14px',borderRadius:8,border:'1px solid #cbd5e1',background:workspaceTab === 'history' ? '#2563eb' : '#fff',color:workspaceTab === 'history' ? '#fff' : '#334155',fontWeight:700,cursor:'pointer'}}>Historical Data</button>
      </nav>
      <div role="tabpanel" id="release-planning-panel" aria-labelledby="release-planning-tab" hidden={workspaceTab !== 'planning'}>
      <section className="panel" aria-label="BL release configuration" style={{marginBottom:10}}>
        <details open={releaseConfigOpen} onToggle={event => setReleaseConfigOpen(event.currentTarget.open)} aria-label="Release configuration details">
          <summary style={{cursor:'pointer',padding:'0',listStyle:'disclosure-closed',color:'#172b4d'}} title="Edit the scope, then leave the field (or press Enter) to update the three BL forecasts. Variation updates immediately. After establishing the baseline, scope and variation update the current plan; original BL and release name stay locked." aria-description="Edit scope, then leave the field or press Enter to apply. Variation updates immediately. Established baseline is immutable; current planning inputs remain editable.">
            <span style={{fontWeight:700,fontSize:18}} className="psp-summary-help-icon">Release Configuration</span>
            <span style={{display:'block',fontSize:12,color:'#64738b',marginTop:4}}>Scope: {formatStoryPoints(displayedRelease.scopeStoryPoints)} SP · Forecast variation: ±{displayedRelease.variationPercent}% · {established ? 'Current plan · BL locked' : 'Draft BL'}</span>
          </summary>
          <div style={{paddingTop:10}}>
          {established && <p style={{fontSize:12,color:'#64738b',margin:'0 0 8px'}}>Established BL: {formatStoryPoints(baselineScope)} SP · ±{established.release.variationPercent}%</p>}
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(190px, 1fr))',gap:18,alignItems:'start'}}>
          <label style={{display:'grid',gap:7,fontSize:13,fontWeight:600}}>
            Release name
            <input disabled={!!established || saving} aria-label="Release name" type="text" value={form.releaseName} onChange={event => updateForm({...form,releaseName:event.target.value})}
              aria-invalid={!!parsed.errors.releaseName} style={{padding:'10px 12px',border:'1px solid #cbd5e1',borderRadius:8,font:'inherit',width:'100%',boxSizing:'border-box'}} />
            {parsed.errors.releaseName && <small role="alert" style={{color:'#b42318'}}>{parsed.errors.releaseName}</small>}
          </label>
          <label style={{display:'grid',gap:7,fontSize:13,fontWeight:600}}>
            {established ? 'Current release scope (SP)' : 'Draft release scope (SP)'}
            <input disabled={planEditingBlocked} aria-label={established ? 'Current release scope (SP)' : 'Draft release scope (SP)'} type="number" min="0.01" step="any" value={form.scopeText} onChange={event => setForm(current => ({...current,scopeText:event.target.value}))}
              onBlur={commitScope}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
              aria-invalid={!!parsed.errors.scopeText} style={{padding:'10px 12px',border:'1px solid #cbd5e1',borderRadius:8,font:'inherit',width:'100%',boxSizing:'border-box'}} />
            {parsed.errors.scopeText && <small role="alert" style={{color:'#b42318'}}>{parsed.errors.scopeText}</small>}
          </label>
          <label style={{display:'grid',gap:7,fontSize:13,fontWeight:600}}>
            Forecast variation: ±{form.variationPercent}%
            <input disabled={planEditingBlocked} aria-label="Forecast variation percentage" type="range" min="0" max="30" step="5" value={form.variationPercent}
              onChange={event => updateForm({...form,variationPercent:Number(event.target.value)})} style={{width:'100%',margin:'13px 0'}} />
            <small style={{fontWeight:400,color:'#64738b'}}>0% to 30% · Default ±15%</small>
          </label>
        </div>
        {formHasErrors && <p role="alert" style={{margin:'8px 0 0',fontSize:12,color:'#b42318'}}>Invalid form input: the last valid planning values are retained until all inputs are valid.</p>}
          </div>
        </details>
      </section>
      <section className="panel psp-combined-planning" aria-label="Interactive release planning" style={{marginBottom:10}}>
      <div className="psp-planning-compare" style={{display:'grid',gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)',gap:12,alignItems:'start',marginBottom:0}}>
      <section className="panel psp-capacity-pane" aria-label="BL future team capacity" style={{marginBottom:10}}>
        <div className="psp-capacity-body">
          <div className="psp-capacity-heading" style={{color:'#172b4d',marginBottom:6}}>
            <div className="psp-capacity-heading-row">
            <span style={{fontWeight:700,fontSize:18}}><HeadingHelp title="Future SE/QA Capacity">
              <span><strong>{established ? 'Current plan · BL locked' : 'Draft BL · Not established'} · Realistic velocity: {formatStoryPoints(currentVelocity)} SP/sprint · {capacityBalance}</strong></span>
              <span>Configure planned available days <strong>per future sprint</strong> and individual productivity. Edit a member and select Apply row (✓) to apply changes. These are not historical effective days.</span>
              <span>ADS = Available days / sprint · PROD = Productivity (%) · SE = Software Engineer · QA = Quality Assurance</span>
              <span>{established ? 'Save Changes to persist current capacity. Established BL is unchanged.' : 'Save Draft to persist draft capacity.'} Zero delivery capacity means Not forecastable.</span>
            </HeadingHelp></span>
            <button className="psp-capacity-toggle" type="button" aria-controls="psp-future-capacity-content" aria-expanded={teamCapacityOpen} aria-label={teamCapacityOpen ? 'Collapse Future SE/QA Capacity' : 'Expand Future SE/QA Capacity'} disabled={teamCapacityOpen && (editingCapacityMemberId !== null || capacityValidation.members === null)} onClick={() => setTeamCapacityOpen(open => !open)}>{teamCapacityOpen ? 'Collapse' : 'Expand'}</button>
            </div>
            <span style={{display:'block',fontSize:12,color:'#64738b',marginTop:4}}>{established ? 'Current plan · BL locked' : 'Draft BL · Not established'} · Realistic velocity: {formatStoryPoints(currentVelocity)} SP/sprint · {capacityBalance}</span>
          </div>
          <div id="psp-future-capacity-content" hidden={!teamCapacityOpen}>
        <div style={{display:'grid',gap:8}}>
        <div role="table" aria-label="Future team capacity table" style={{overflowX:'auto',width:'100%'}}>
          <div role="row" style={{display:'grid',gridTemplateColumns:'minmax(94px,1fr) 38px 49px 52px 65px',minWidth:326,gap:5,padding:'6px 4px',fontSize:11,fontWeight:700,color:'#64738b'}}>
            <span role="columnheader">Name</span><span role="columnheader">Role</span><span role="columnheader">ADS</span><span role="columnheader">PROD</span><span role="columnheader">Actions</span>
          </div>
          {capacityForm.map((member,index) => {
            const errors = capacityValidation.errors.members[String(index)] ?? {};
            const editing = editingCapacityMemberId === member.id;
            const compact: React.CSSProperties = {width:'100%',minWidth:0,boxSizing:'border-box',padding:'5px 3px',border:'1px solid #cbd5e1',borderRadius:5,font:'inherit',fontSize:12};
            return <div role="row" key={member.id} style={{display:'grid',gridTemplateColumns:'minmax(94px,1fr) 38px 49px 52px 65px',minWidth:326,gap:5,alignItems:'center',padding:'6px 4px',borderTop:'1px solid #e2e8f0'}}>
              <div role="cell" style={{minWidth:0}}>{editing ? <input type="text" aria-label={'Member name '+(index+1)} maxLength={20} value={member.name} style={compact} onChange={e=>updateCapacityMember(member.id,'name',e.target.value.slice(0,20))}/> : <span title={member.name} style={{display:'block',fontSize:12,whiteSpace:'nowrap',textOverflow:'ellipsis',overflow:'hidden'}}>{member.name}</span>}</div>
              <div role="cell">{editing ? <select aria-label={'Role '+(index+1)} value={member.role} style={{...compact,padding:'5px 0'}} onChange={e=>setCapacityForm(current=>current.map(m=>m.id===member.id?{...m,role:e.target.value as 'SE'|'QA'}:m))}><option value="SE">SE</option><option value="QA">QA</option></select> : <span style={{fontSize:12}}>{member.role}</span>}</div>
              <div role="cell">{editing ? <input type="number" min="0" step="any" aria-label={'Available days per sprint '+(index+1)} aria-invalid={!!errors.availableDaysText} value={member.availableDaysText} style={compact} onChange={e=>updateCapacityMember(member.id,'availableDaysText',e.target.value)}/> : <span style={{fontSize:12}}>{member.availableDaysText}</span>}</div>
              <div role="cell">{editing ? <input type="number" min="0" max="100" step="any" aria-label={'Productivity percent '+(index+1)} aria-invalid={!!errors.productivityPercentText} value={member.productivityPercentText} style={compact} onChange={e=>updateCapacityMember(member.id,'productivityPercentText',e.target.value)}/> : <span style={{fontSize:12}}>{member.productivityPercentText}%</span>}</div>
              <div role="cell" style={{display:'flex',gap:3,justifyContent:'flex-end'}}>{editing ? <>
                <button type="button" title="Apply row" aria-label={'Apply changes for '+member.name} style={{padding:'3px 5px',border:'1px solid #cbd5e1',borderRadius:5,background:'#ecfdf5',cursor:'pointer'}} onClick={()=>{
                  const result = commitDraftSprintCapacityForm(capacityForm,validSprintMembers);
                  if(!member.name.trim() || member.name.length>20) {setCapacityRowError('Name must have 1–20 characters.');return;}
                  if(result.applied) {setValidSprintMembers(result.members);setEditingCapacityMemberId(null);setCapacityRowError(null);}
                  else setCapacityRowError('Correct invalid values before applying.');
                }}>✓</button>
                <button type="button" title="Cancel edit" aria-label={'Cancel edits for '+member.name} style={{padding:'3px 5px',border:'1px solid #cbd5e1',borderRadius:5,background:'#fff',cursor:'pointer'}} onClick={()=>{setCapacityForm(createDraftSprintCapacityForm(validSprintMembers));setEditingCapacityMemberId(null);setCapacityRowError(null);}}>✕</button>
              </> : <>
                <button type="button" disabled={planEditingBlocked || editingCapacityMemberId !== null} title="Edit member" aria-label={'Edit '+member.name} style={{padding:'3px 5px',border:'1px solid #cbd5e1',borderRadius:5,background:'#fff',cursor:'pointer'}} onClick={()=>{setEditingCapacityMemberId(member.id);setCapacityRowError(null);}}>✎</button>
                <button type="button" disabled={planEditingBlocked || editingCapacityMemberId !== null} title="Remove member" aria-label={'Remove '+member.name} style={{padding:'3px 5px',border:'1px solid #cbd5e1',borderRadius:5,background:'#fff',cursor:'pointer'}} onClick={()=>{if(window.confirm('Remove '+member.name+' from future capacity?'))removeCapacityMember(member.id);}}>🗑</button>
              </>}</div>
              {editing && (capacityRowError || Object.values(errors).some(Boolean)) && <div role="alert" style={{gridColumn:'1/-1',fontSize:11,color:'#b42318'}}>{capacityRowError ?? Object.values(errors).filter(Boolean).join(' · ')}</div>}
            </div>;
          })}
        </div>
        </div>
        <div style={{display:'flex',gap:8,marginTop:8,flexWrap:'wrap'}}>
          <button disabled={planEditingBlocked || editingCapacityMemberId !== null} type="button" onClick={() => {if(editingCapacityMemberId===null) addCapacityMember('SE');}} style={{padding:'6px 10px',borderRadius:8,border:'1px solid #cbd5e1',background:'#f8fafc',cursor:'pointer'}}>+ Add SE</button>
          <button disabled={planEditingBlocked || editingCapacityMemberId !== null} type="button" onClick={() => {if(editingCapacityMemberId===null) addCapacityMember('QA');}} style={{padding:'6px 10px',borderRadius:8,border:'1px solid #cbd5e1',background:'#f8fafc',cursor:'pointer'}}>+ Add QA</button>
        </div>
        
        {capacityValidation.members === null && <p role="alert" style={{margin:'8px 0 0',fontSize:12,color:'#b42318'}}>
          {capacityValidation.errors.form ?? 'Invalid future capacity: the last valid team configuration is retained.'}
        </p>}
          </div>
        </div>
        
      </section>
      <DeliveryImpactPanel scopeStoryPoints={displayedRelease.scopeStoryPoints} planningLocked={saving || (!!established && dirty)} onEntriesChange={setImpactEntries} onEditingChange={setImpactFormOpen}
        cloudMode={impactCloudMode} remoteRegister={impactRegister} remotePending={impactPending}
        remoteError={impactError} protectedEntryIds={protectedImpactIds} onCommit={onImpactCommit} />
      <section className="panel chart-panel psp-chart-pane" style={{gridColumn:'1 / -1'}}><SectionHeading eyebrow={established ? '01 / Established BL · Current Forecast · Actuals' : '01 / Draft BL vs reality'} title="Release burn-up" description="Established BL lines are frozen and dotted. Current Forecast (CF) uses matching scenario colours and solid lines, and begins at Now and uses actual delivery, current scope, variation and applied team capacity. Show or hide each forecast's optimistic and pessimistic lines independently. Included delivery-impact windows after Now are integrated into CF. Before establishment included impacts shape the draft BL from Start; the established snapshot is frozen." />
        {established && <div aria-label="Forecast visibility" style={{display:'flex',alignItems:'center',gap:14,flexWrap:'wrap',margin:'4px 0 6px',fontSize:12}}>
          <label style={{display:'flex',alignItems:'center',gap:6}}><input type="checkbox" checked={showBLScenarios} onChange={e => setShowBLScenarios(e.target.checked)}/> Show BL optimistic and pessimistic</label>
          <label style={{display:'flex',alignItems:'center',gap:6}}><input type="checkbox" checked={showCFScenarios} onChange={e => setShowCFScenarios(e.target.checked)}/> Show CF optimistic and pessimistic</label>
        </div>}
        {currentForecastError && <p role="alert" style={{fontSize:12,color:'#b42318'}}>Current Forecast unavailable: {currentForecastError}</p>}
        {currentForecast?.unavailableReason && <p role="status" style={{fontSize:12,color:'#9a6700'}}>CF not forecastable: {currentForecast.unavailableReason === 'no-capacity' ? 'No delivery capacity.' : 'Forecast exceeds the safe sprint horizon.'}</p>}
        {established && !!currentForecast?.includedImpactCount && <p role="status" style={{fontSize:12,color:'#64738b',margin:'4px 0'}}>CF includes {currentForecast.includedImpactCount} delivery impact{currentForecast.includedImpactCount === 1 ? '' : 's'} with future windows.</p>}
        {!established && draftData?.forecastError && <p role="alert" style={{fontSize:12,color:'#b42318'}}>Draft BL unavailable: {draftData.forecastError}</p>}
        {!established && draftData && draftData.baselineImpactEntries && draftData.baselineImpactEntries.length > 0 && !draftData.forecastError && <p role="status" style={{fontSize:12,color:'#64738b',margin:'4px 0'}}>Draft BL includes {draftData.baselineImpactEntries.length} delivery impact{draftData.baselineImpactEntries.length === 1 ? '' : 's'}.</p>}
        <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData} margin={{top:16,right:16,bottom:12,left:0}}>
          <CartesianGrid stroke="#e8edf4" strokeDasharray="3 5" vertical={false}/>
          <XAxis dataKey="sprint" tickLine={false} axisLine={false} tick={{fill:'#64738b',fontSize:12}} dy={10}/>
          <YAxis tickLine={false} axisLine={false} tick={{fill:'#64738b',fontSize:12}} width={42} domain={[0, Math.ceil(Math.max(baselineScope, displayedRelease.scopeStoryPoints, data.completed, 1) / 40) * 40]}/>
          <Tooltip contentStyle={{borderRadius:12,border:'1px solid #e0e6ef'}} />
          <Legend verticalAlign="bottom" wrapperStyle={{paddingTop:6,fontSize:12}} />
          <ReferenceLine x={count === 0 ? 'Start' : `S${count}`} stroke="#acb9cc" strokeDasharray="3 4" label={{value:'Now',fill:'#64738b',fontSize:12,position:'top'}}/>
          <Line name={scopeChanged ? 'BL scope' : 'Release scope'} type="linear" dataKey="scope" stroke="#dc2626" strokeWidth={2} strokeDasharray={scopeChanged ? '2 5' : undefined} strokeLinecap="round" dot={false} isAnimationActive={false}/>
          {scopeChanged && <Line name="Current scope" type="linear" dataKey="currentScope" stroke="#dc2626" strokeWidth={2} dot={false} isAnimationActive={false}/>}
          {(!established || showBLScenarios) && <Line name="BL Optimistic" type="linear" dataKey="optimistic" stroke="#19986f" strokeWidth={2.5} strokeDasharray={established ? '2 5' : undefined} strokeLinecap="round" dot={false} isAnimationActive={false}/>}
          <Line name="BL Realistic" type="linear" dataKey="realistic" stroke="#3778e6" strokeWidth={2.5} strokeDasharray={established ? '2 5' : undefined} strokeLinecap="round" dot={false} isAnimationActive={false}/>
          {(!established || showBLScenarios) && <Line name="BL Pessimistic" type="linear" dataKey="pessimistic" stroke="#d79b34" strokeWidth={2.5} strokeDasharray={established ? '2 5' : undefined} strokeLinecap="round" dot={false} isAnimationActive={false}/>}
          {currentForecast && <Line name="CF Realistic" type="linear" dataKey="currentRealistic" stroke="#3778e6" strokeWidth={3} dot={false} connectNulls={false} isAnimationActive={false}/>}
          {currentForecast && showCFScenarios && <Line name="CF Optimistic" type="linear" dataKey="currentOptimistic" stroke="#19986f" strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false}/>}
          {currentForecast && showCFScenarios && <Line name="CF Pessimistic" type="linear" dataKey="currentPessimistic" stroke="#d79b34" strokeWidth={2.5} dot={false} connectNulls={false} isAnimationActive={false}/>}
          <Line name="Actual delivered" type="linear" dataKey="actual" stroke="#15213b" strokeWidth={3.5} dot={{r:3.5,fill:'#15213b',strokeWidth:1}} connectNulls={false} isAnimationActive={false}/>
        </LineChart></ResponsiveContainer></div>
      </section>
      </div>
      </section>
      <section className="panel" aria-label="Capacity impact summary" style={{marginBottom:10}}><div aria-label="Capacity impact and forecast visibility">
          <div style={{fontWeight:700,fontSize:15,marginBottom:8}}><HeadingHelp title="Capacity impact · Forecast visibility">
            <span>{established ? `Current plan capacity. Established BL velocity: ${formatStoryPoints(baselineCapacity.realisticStoryPointsPerSprint)} SP/sprint. Completion below uses CF, including future delivery-impact windows; the established BL remains a reference.` : 'Values update after valid member inputs are applied using Apply row (✓). The release burn-up chart uses the same applied inputs.'}</span>
            <span>Capacity impact vs saved team setup isolates changes in future team capacity, keeping historical productivity constant. Save Draft is manual. Establish Baseline automatically saves the immutable snapshot. Saved releases can be reopened from Release Management. After establishment, Save Changes persists only the current plan.</span>
          </HeadingHelp></div>
          <div className="capacity-impact-five" aria-label="Capacity impact metrics">
            <div aria-label="Capacity balance insight" title={capacityInsight.severity === 'balanced' ? 'Within 5% capacity tolerance' : 'Capacity difference by potential SP throughput'}
            style={{borderLeft:capacityInsight.severity === 'balanced' ? '3px solid #16a34a' : capacityInsight.severity === 'moderate' ? '3px solid #d97706' : capacityInsight.severity === 'high' ? '3px solid #b40909' : '3px solid #94a3b8', borderRadius:9, background:capacityInsight.severity === 'balanced' ? '#f0fdf4' : capacityInsight.severity === 'moderate' ? '#fffbeb' : capacityInsight.severity === 'high' ? '#fff7ed' : '#f8fafc'}}>
            <Metric title="Capacity balance" value={capacityBalance} detail={formatCapacityGapPercent(capacityInsight.gapPercent)} />
            <div style={{fontSize:12,color:'#64738b',padding:'0 10px 8px',lineHeight:1.4}}>{formatCapacityShortfall(capacityInsight)}</div>
          </div>
              <Metric title="SE potential throughput" value={`${formatStoryPoints(currentCapacity.se.potentialStoryPointsPerSprint)} SP/sprint`} help="Historical SE productivity × planned SE effective days" />
            <Metric title="QA potential throughput" value={`${formatStoryPoints(currentCapacity.qa.potentialStoryPointsPerSprint)} SP/sprint`} help="Historical QA productivity × planned QA effective days" />
            <Metric title="Forecasted realistic velocity" value={`${formatStoryPoints(currentVelocity)} SP/sprint`} help="Lower of SE and QA potential throughput, before time-bound delivery impacts affect the forecast." />
            
            <Metric title="Expected realistic completion" value={formatFinish(expectedRealisticCompletion)} detail={established ? `CF · BL: ${formatFinish(data.forecastFinishes.realistic)}` : undefined} help={established ? 'Current Forecast from Now includes future delivery-impact windows. Frozen BL forecast shown for comparison.' : 'Calculated from applied Draft BL inputs and included impacts'} />
          </div>
          <p role="status" style={{fontSize:12,color:'#475569',margin:'12px 0 0'}}>
            <strong>{established ? 'Capacity impact vs established BL:' : 'Capacity impact vs saved team setup:'}</strong> {velocityDeltaLabel}.
            {capacityValidation.members === null ? ' Pending capacity inputs are invalid; metrics still show the last valid configuration.' : ''}
          </p>
        </div>{!established && <><div aria-label="Baseline actions" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,flexWrap:'wrap',marginTop:16}}>
            <button type="button" disabled={saving || !eligibility.allowed || actualPreviewDirty || pendingSprintCorrection} onClick={saveDraft}
              style={{padding:'11px 18px',border:'1px solid #2563eb',borderRadius:8,color:'#2563eb',background:'#fff',fontWeight:700,cursor:eligibility.allowed?'pointer':'not-allowed'}}>
              Save Draft
            </button>
            <button type="button" disabled={!canEstablish} onClick={establish}
              style={{padding:'11px 18px',border:0,borderRadius:8,background:canEstablish?'#2563eb':'#94a3b8',color:'white',fontWeight:700,cursor:eligibility.allowed?'pointer':'not-allowed'}}>
              Establish Baseline
            </button>
          </div></>}{established && <div aria-label="Current plan actions" style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:12}}>
            <button type="button" disabled={!canSaveCurrentPlan} onClick={saveCurrentPlan} style={{padding:'9px 16px',border:0,borderRadius:8,background:canSaveCurrentPlan?'#2563eb':'#94a3b8',color:'#fff',fontWeight:700}}>Save Changes</button>
            {dirty && <button type="button" disabled={planEditingBlocked} onClick={discardCurrentPlan} style={{padding:'9px 16px',border:'1px solid #cbd5e1',borderRadius:8,background:'#fff'}}>Discard Changes</button>}
           </div>}<div aria-label="Baseline status messages" style={{marginTop:8}}>
          {!established && <p role="status" style={{fontSize:13,color:dirty?'#9a6700':'#166534',margin:'4px 0'}}>{dirty ? 'Unsaved changes' : 'All draft changes saved'}</p>}
          {saving && <p role="status" style={{fontSize:13,color:"#475569"}}>Saving…</p>}
          {actionError && <p role="alert" style={{fontSize:13,color:'#b42318',margin:'4px 0'}}>{actionError}</p>}
          {!established && impactFormOpen && <p role="status" style={{fontSize:12}}>Save or cancel the open delivery impact before establishing BL.</p>}
          {!eligibility.allowed && <p role="alert" style={{fontSize:13,color:'#b42318',margin:'4px 0'}}>{established ? eligibility.reason?.replace('before establishing BL', 'before saving the current plan') : eligibility.reason}</p>}
          {established && <><strong role="status" style={{fontSize:13,color:'#166534'}}>Baseline established · Inputs locked</strong><span role="status" style={{fontSize:13,color:dirty?'#9a6700':'#166534',marginLeft:12}}>{dirty ? 'Unsaved current plan changes' : 'All current plan changes saved'}</span></>}
        </div></section>
      <section className="metric-grid" aria-label="Release metrics">
        <Metric title="Release scope" value={`${formatStoryPoints(displayedRelease.scopeStoryPoints)} SP`} detail={established ? "Current plan scope" : "Editable draft scope"} />
        <Metric title="Actual delivered" value={`${data.completed} SP`} detail={`${Math.round(100*data.completed/displayedRelease.scopeStoryPoints)}% of release scope`} />
        <Metric title="Remaining backlog" value={`${Math.max(0, displayedRelease.scopeStoryPoints - data.completed)} SP`} help="Current scope minus delivered (minimum zero)" />
        <Metric title="Against realistic plan" value={realGap === null ? 'N/A' : `${realGap > 0 ? '+' : ''}${formatStoryPoints(realGap)} SP`} detail={realGap === null ? 'BL forecast unavailable' : realGap >= 0 ? 'Ahead of BL' : 'Behind BL'} />
      </section>
      
      <section className="panel sprint-panel"><SectionHeading eyebrow="02 / Actual delivery" title="Completed sprint history" description="Record completed SP and actual SE/QA effective days for each sprint. Actuals never change the established BL."/>
        <div style={{display:'flex',alignItems:'end',gap:12,flexWrap:'wrap',marginBottom:16}}>
          <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>
            Completed SP for Sprint {savedActuals.length + 1}
            <input type="number" min="0" step="any" aria-label="Completed story points for next sprint"
              value={sprintPointsText} onChange={event => {setSprintPointsText(event.target.value);setSprintError(null);}}
              onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
              disabled={saving || !session.persisted || dirty || actualPreviewDirty || pendingSprintCorrection}
              style={{padding:'10px 12px',border:'1px solid #cbd5e1',borderRadius:8,width:220}} />
          </label>
          <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Actual SE effective days
            <input type="number" min="0" step="any" aria-label="Actual SE effective days for next sprint"
              value={sprintSEText} onChange={event => {setSprintSEText(event.target.value);setSprintError(null);}}
              disabled={saving || !session.persisted || dirty || actualPreviewDirty || pendingSprintCorrection}
              style={{padding:'10px 12px',border:'1px solid #cbd5e1',borderRadius:8,width:175}} />
          </label>
          <label style={{display:'grid',gap:6,fontSize:13,fontWeight:600}}>Actual QA effective days
            <input type="number" min="0" step="any" aria-label="Actual QA effective days for next sprint"
              value={sprintQAText} onChange={event => {setSprintQAText(event.target.value);setSprintError(null);}}
              disabled={saving || !session.persisted || dirty || actualPreviewDirty || pendingSprintCorrection}
              style={{padding:'10px 12px',border:'1px solid #cbd5e1',borderRadius:8,width:175}} />
          </label>
          <button type="button" onClick={recordSprint}
            disabled={saving || !session.persisted || dirty || actualPreviewDirty || pendingSprintCorrection || !isNextSprintValid}
            style={{padding:'11px 18px',border:0,borderRadius:8,background:'#2563eb',color:'#fff',fontWeight:700,cursor:'pointer'}}>
            Save Sprint {savedActuals.length + 1}
          </button>
        </div>
        {(!session.persisted || dirty) && <p style={{fontSize:12,color:'#64738b'}}>
          {session.persisted ? (established ? 'Save or discard current plan changes before recording actuals.' : 'Save pending Draft BL changes before recording actuals.') : 'Save Draft or Establish Baseline before recording actuals.'}
        </p>}
        {sprintError && <p role="alert" style={{color:'#b42318'}}>{sprintError}</p>}
        {actualPreviewDirty && <div role="status" style={{padding:'12px 14px',margin:'12px 0',borderRadius:8,background:'#fff6dc',border:'1px solid #e7d3a2'}}>
          <strong>Unsaved actuals preview</strong> — the chart, totals and variances reflect your proposed corrections. Saved values are unchanged.
          <div style={{display:'flex',gap:8,marginTop:10}}>
            <button type="button" disabled={saving || !canEditActuals || pendingSprintCorrection} onClick={saveSprintCorrections}>Save Changes</button>
            <button type="button" disabled={saving} onClick={discardSprintPreview}>Discard Preview</button>
          </div>
        </div>}
        {editError && <p role="alert" style={{color:'#b42318'}}>{editError}</p>}
        <div className="sprint-table-wrap"><table><thead><tr><th>Sprint</th><th>Completed this sprint</th><th>SE effective days</th><th>QA effective days</th><th>Actual capacity balance</th><th>Cumulative completed</th><th>BL Realistic</th><th>Variance vs BL Realistic</th><th>Action</th></tr></thead><tbody>{completedActuals.map((points,i)=>{
          const cumulative=completedActuals.slice(0,i+1).reduce((s,v)=>s+v,0);
          const expected=data.chartData[i+1]?.realistic ?? null;
          const diff=expected === null ? null : cumulative-expected;
          const sprintResult = displayedResults[i];
          // Use this release's historical reference, frozen once the BL is established.
          const sprintBalance = calculateSprintCapacityBalance(sprintResult, established?.historical ?? validHistorical);
          return <tr key={i}><td>Sprint {i+1}</td><td>
            {editingSprintIndex === i ? <input aria-label={`Edit Sprint ${i+1} completed SP`} type="number" min="0" step="any"
              value={editingSprintText} onChange={event => {setEditingSprintText(event.target.value);setEditError(null);}}
              style={{width:110,padding:7}} /> : `${formatStoryPoints(points)} SP`}
          </td><td>{editingSprintIndex === i ? <input aria-label={`Edit Sprint ${i+1} SE effective days`} type="number" min="0" step="any"
            value={editingSEText} onChange={event => {setEditingSEText(event.target.value);setEditError(null);}}
            style={{width:94,padding:7}} /> : sprintResult.seEffectiveDays === null ? 'Not recorded' : formatStoryPoints(sprintResult.seEffectiveDays)}</td>
          <td>{editingSprintIndex === i ? <input aria-label={`Edit Sprint ${i+1} QA effective days`} type="number" min="0" step="any"
            value={editingQAText} onChange={event => {setEditingQAText(event.target.value);setEditError(null);}}
            style={{width:94,padding:7}} /> : sprintResult.qaEffectiveDays === null ? 'Not recorded' : formatStoryPoints(sprintResult.qaEffectiveDays)}</td>
          <td title={sprintBalance.description}>{sprintBalance.label}</td>
          <td>{formatStoryPoints(cumulative)} SP</td><td>{expected === null ? 'N/A' : `${formatStoryPoints(expected)} SP`}</td>
            <td className={diff === null ? '' : diff >= 0 ? 'positive' : 'negative'}>{diff === null ? 'N/A' : `${diff > 0 ? '+' : ''}${formatStoryPoints(diff)} SP`}</td>
            <td>{editingSprintIndex === i ? <div style={{display:'flex',gap:6}}>
              <button type="button" disabled={!canEditActuals || !isEditValid} onClick={applySprintPreview}>Apply Preview</button>
              <button type="button" onClick={() => {setEditingSprintIndex(null);setEditError(null);}}>Cancel</button>
            </div> : <button type="button" disabled={!canEditActuals || (editingSprintIndex !== null && editingSprintIndex !== i) || pendingSprintEntry}
              onClick={() => {setEditingSprintIndex(i);setEditingSprintText(String(points));setEditingSEText(sprintResult.seEffectiveDays === null ? '' : String(sprintResult.seEffectiveDays));setEditingQAText(sprintResult.qaEffectiveDays === null ? '' : String(sprintResult.qaEffectiveDays));setEditError(null);}}>Edit</button>}</td></tr>;
        })}</tbody></table></div>
      </section>
      <div className="lower-grid">
        <section className="panel"><SectionHeading eyebrow={established ? '04 / Established BL outlook' : '04 / Draft BL delivery outlook'} title={established ? "Established BL completion forecast" : "Draft BL completion forecast"} description="Completion sprints reflect scope, variation, capacity and included impact assumptions. Rates show nominal team capacity before time-bound impacts. Once established, actual delivery does not recalculate BL." />
          {established && <details style={{fontSize:12,margin:'4px 0 8px'}}>
            <summary style={{cursor:'pointer',color:'#64748b'}}>BL delivery impacts: {established.includedImpacts === undefined ? 'Not recorded (legacy BL)' : established.includedImpacts.length}</summary>
            {established.includedImpacts?.map(entry => <div key={entry.id} style={{margin:'4px 0'}}>{entry.title} · {entry.mechanism === 'throughput' ? `${entry.deliveryAffectedPercent}% affected` : `${entry.blockedStoryPoints} SP blocked`} · after S{entry.start}–S{entry.end}</div>)}
          </details>}
          <div className="forecast-rows">{[
            {label:'BL Optimistic',sprint:data.forecastFinishes.optimistic,rate:data.scenarioThroughputs.optimistic,color:'#19986f'},
            {label:'BL Realistic',sprint:data.forecastFinishes.realistic,rate:data.scenarioThroughputs.realistic,color:'#3778e6'},
            {label:'BL Pessimistic',sprint:data.forecastFinishes.pessimistic,rate:data.scenarioThroughputs.pessimistic,color:'#d79b34'}
          ].map(f=><div className="forecast-row" key={f.label}><span className="forecast-dot" style={{background:f.color}}/><span className="forecast-name">{f.label}</span><span className="forecast-rate">{formatStoryPoints(f.rate)} SP/sprint</span><strong>{formatFinish(f.sprint)}</strong></div>)}</div>
          {established && <div aria-label="Current Forecast scenarios" style={{marginTop:12}}>
            <h3 style={{fontSize:15,marginBottom:4}}><HeadingHelp title="Current Forecast completion">From Now using actual delivery, applied current planning assumptions and included future delivery impacts. SP/sprint rates show nominal team capacity before time-bound impacts.</HeadingHelp></h3>
            <div className="forecast-rows">{[
              {label:'CF Optimistic',sprint:currentForecast?.forecastFinishes.optimistic ?? null,rate:currentForecast?.scenarioThroughputs.optimistic ?? null,color:'#19986f'},
              {label:'CF Realistic',sprint:currentForecast?.forecastFinishes.realistic ?? null,rate:currentForecast?.scenarioThroughputs.realistic ?? null,color:'#3778e6'},
              {label:'CF Pessimistic',sprint:currentForecast?.forecastFinishes.pessimistic ?? null,rate:currentForecast?.scenarioThroughputs.pessimistic ?? null,color:'#d79b34'},
            ].map(f=><div className="forecast-row" key={f.label}><span className="forecast-dot" style={{background:f.color}}/><span className="forecast-name">{f.label}</span><span className="forecast-rate">{formatStoryPoints(f.rate)} SP/sprint</span><strong>{formatFinish(f.sprint)}</strong></div>)}</div>
          </div>}
        </section>
        <ReleaseHistoricalCapacityView historical={established?.historical ?? validHistorical} sprintMembers={established?.sprintMembers ?? validSprintMembers} established={!!established} mode="future"/>
      </div>
        <section className="panel"><SectionHeading eyebrow="03 / Capacity planning · Preserved from v1" title="PSP allocation" description="Four original mock buckets shown unchanged. Allocation math is postponed to a later iteration." />
          <div className="allocation-bar">{capacityBuckets.map(b=><div key={b.label} style={{width:`${b.percent}%`,background:b.color}} title={`${b.label}: ${b.percent}%`}/>)}</div>
          <div className="bucket-list">{capacityBuckets.map(b=><div className="bucket" key={b.label}><span className="bucket-color" style={{background:b.color}}/><div className="bucket-text"><strong>{b.label}</strong><small>{b.description}</small></div><span className="bucket-value">{b.percent}%</span></div>)}</div>
          <div className="allocation-total">Original mock allocation total <strong>{totalAllocation}%</strong></div>
        </section>

      </div>
      <div role="tabpanel" id="historical-data-panel" aria-labelledby="historical-data-tab" hidden={workspaceTab !== 'history'}>
        <div className="page-intro"><div><h2 aria-label={`Historical Data — ${displayedRelease.releaseName}`}><HeadingHelp title={`Historical Data — ${displayedRelease.releaseName}`}>The historical assumptions belong to this release. They are frozen when its baseline is established, and never shared or overwritten by another release.</HeadingHelp></h2></div></div>
      <section className="panel" aria-label="BL historical productivity" style={{marginBottom:10}}>
        <details open={historicalOpen} onToggle={event => setHistoricalOpen(event.currentTarget.open)} aria-label="Historical productivity details">
          <summary style={{cursor:'pointer',padding:'0',color:'#172b4d'}} title="Enter historical totals (not averages per sprint). Leave a field or press Enter to apply changes to the Draft BL forecasts. Save Draft to persist changes." aria-description="Historical totals, not per-sprint averages. Leave a field or press Enter to apply changes. Save Draft to persist.">
            <span style={{fontWeight:700,fontSize:18}} className="psp-summary-help-icon">Historical Productivity</span>
            <span style={{display:'block',fontSize:12,color:'#64738b',marginTop:4}}>{established ? 'Established BL · Locked' : 'Draft BL · Not established'} · Historical delivered: {formatStoryPoints(baselineCapacity.historicalDeliveredStoryPoints)} SP</span>
          </summary>
          <div style={{paddingTop:10}}>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(190px, 1fr))',gap:18,alignItems:'start'}}>
          {([
            {key:'deliveredStoryPointsText' as const, label:'Historical delivered SP'},
            {key:'seEffectiveDaysText' as const, label:'Historical SE effective days'},
            {key:'qaEffectiveDaysText' as const, label:'Historical QA effective days'},
          ]).map(field => <label key={field.key} style={{display:'grid',gap:7,fontSize:13,fontWeight:600}}>
            {field.label}
            <input disabled={!!established} aria-label={field.label} type="number" min="0.000001" step="any" value={historicalForm[field.key]}
              onChange={event => setHistoricalForm(current => ({...current,[field.key]:event.target.value}))}
              onBlur={commitHistorical}
              onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
              aria-invalid={!!historicalValidation.errors[field.key]}
              style={{padding:'10px 12px',border:'1px solid #cbd5e1',borderRadius:8,font:'inherit',width:'100%',boxSizing:'border-box'}} />
            {historicalValidation.errors[field.key] && <small role="alert" style={{color:'#b42318'}}>{historicalValidation.errors[field.key]}</small>}
          </label>)}
        </div>
        {!established && historicalValidation.historical === null && <p role="alert" style={{margin:'8px 0 0',fontSize:12,color:'#b42318'}}>Invalid historical inputs: the chart retains the last valid historical values.</p>}
          </div>
        </details>
      </section>
      <ReleaseHistoricalCapacityView historical={established?.historical ?? validHistorical} sprintMembers={established?.sprintMembers ?? validSprintMembers} established={!!established} mode="historical"/>
      </div>
      <footer>PSP Delivery Simulator · Iteration 5.5.0 · Release-specific historical data</footer>
    </main>
  </div>;
}
