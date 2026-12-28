import type { ImpactOverviewRow } from '../services/consolidatedImpactOverview';

const detail = (member: ImpactOverviewRow['members'][number]) => {
  const {entry, source} = member;
  const effect = entry.mechanism === 'throughput' ? `${entry.deliveryAffectedPercent}% affected` : `${entry.blockedStoryPoints} SP blocked`;
  return `${effect} · after S${entry.start}–S${entry.end}${entry.end <= source.completedSprints ? ' · Past window' : ''}`;
};

export function ConsolidatedImpactOverview({ rows, pendingId, disabled, onToggle }: {
  rows: readonly ImpactOverviewRow[];
  pendingId: string | null;
  disabled: boolean;
  onToggle: (row: ImpactOverviewRow, included: boolean) => void;
}) {
  const included = rows.filter(row => row.inclusion === 'included').length;
  const mixed = rows.filter(row => row.inclusion === 'mixed').length;
  return <aside aria-label="Consolidated forecast impacts" style={{minWidth:0,border:'1px solid #dbe3ee',borderRadius:10,padding:12,alignSelf:'start'}}>
    <h3 style={{margin:'0 0 4px',fontSize:15}}>Delivery Impact</h3>
    <p style={{margin:'0 0 9px',color:'#64748b',fontSize:12}}>{rows.length} impacts · {included} included{mixed > 0 ? ` · ${mixed} mixed` : ''}</p>
    {rows.length === 0 ? <p style={{fontSize:13,color:'#64748b',margin:0}}>No delivery impacts yet.</p> :
      <div style={{maxHeight:330,overflowY:'auto',display:'grid',gap:8}}>
        {rows.map(row => {
          const descriptions = [...new Set(row.members.map(detail))];
          const names = row.members.map(member => member.source.releaseName).join(' · ');
          return <div key={row.id} style={{borderTop:'1px solid #e2e8f0',paddingTop:8,minWidth:0}}>
            <label style={{display:'flex',alignItems:'flex-start',gap:7,fontSize:13,cursor:disabled || row.disabledReason ? 'default' : 'pointer'}}>
              <input type="checkbox" aria-label={`Include ${row.title} in consolidated forecast`}
                checked={row.inclusion === 'included'} aria-checked={row.inclusion === 'mixed' ? 'mixed' : row.inclusion === 'included'}
                ref={input => { if (input) input.indeterminate = row.inclusion === 'mixed'; }}
                disabled={disabled || row.disabledReason !== null}
                onChange={event => onToggle(row,event.target.checked)}/>
              <strong style={{overflowWrap:'anywhere'}}>{row.title}</strong>
              {pendingId === row.id && <span role="status" style={{fontSize:11,color:'#64748b'}}>Saving…</span>}
            </label>
            <div style={{marginLeft:22,fontSize:12,color:'#64748b',lineHeight:1.4,overflowWrap:'anywhere'}}>
              <div>{row.shared ? 'Shared · ' : ''}{names}</div>
              {descriptions.length === 1 ? <div>{descriptions[0]}</div> : row.members.map(member =>
                <div key={member.source.releaseId}>{member.source.releaseName}: {detail(member)}</div>)}
              {row.disabledReason && <div style={{color:'#9a6700'}}>{row.disabledReason}</div>}
            </div>
          </div>;
        })}
      </div>}
  </aside>;
}
