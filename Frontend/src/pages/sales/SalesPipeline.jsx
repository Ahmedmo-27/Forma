import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ChevronRight, MessageCircle, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import usePageTitle from '../../hooks/usePageTitle';
import useLocationEffect from '../../hooks/useLocationEffect';
import useDebounce from '../../hooks/useDebounce';
import Layout from '../../components/Layout';
import { PageHeader, Btn, EmptyState, FilterTabs, MenuSelect, SearchInput, Spinner } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { toWhatsAppUrl } from '../../utils/whatsapp';
import { getLeadBoard, updateLead, getSalesUsers } from '../../api/endpoints';
import LeadModal, { LostReasonModal } from './LeadModal';
import AddLeadModal from './AddLeadModal';
import { LEAD_TYPES, LOST_REASONS, STAGES, addDays, fmtDay, isLeadManager, isOpenStage, optionsOf } from './leads';

const PAGE = 30;
const MAX_CARDS = 300;
const NEXT_STAGE = { new: 'contacted', contacted: 'visit_booked', visit_booked: 'negotiating' };
const iconButton = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 8,
  border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--t2)', cursor: 'pointer',
};

/** When to follow up, coloured by urgency; the lost reason once lost. */
function DuePill({ lead, today }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  let text;
  let color = 'slate';
  if (lead.lostReason) text = t(LOST_REASONS[lead.lostReason]);
  else if (!isOpenStage(lead.stage)) return <span />;
  else {
    const date = fmtDay(fmtDate, lead.nextStepOn);
    text = date;
    if (lead.nextStepOn < today) { text = t('Late · {date}', { date }); color = 'red'; }
    else if (lead.nextStepOn === today) { text = t('Today'); color = 'amber'; }
    else if (lead.nextStepOn === addDays(today, 1)) text = t('Tomorrow');
  }
  return (
    <span style={{
      padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
      color: `var(--${color})`, background: `var(--${color}-bg)`, border: `1px solid var(--${color}-bd)`,
    }}>{text}</span>
  );
}

function LeadCard({ lead, today, showOwner, showStage = false, onOpen, onMove, onDragStart }) {
  const { t } = useI18n();
  const whatsapp = toWhatsAppUrl(lead.member.phones);
  const next = onMove && NEXT_STAGE[lead.stage];
  const late = isOpenStage(lead.stage) && lead.nextStepOn < today;
  const moveLabel = next && t('Move to {stage}', { stage: t(STAGES[next].label) });
  return (
    <div className="lead-card" draggable={Boolean(onDragStart)} onClick={() => onOpen(lead._id)}
      onDragStart={onDragStart && ((e) => { e.dataTransfer.setData('text/plain', lead._id); onDragStart(lead); })}
      style={{
        background: 'var(--card)', border: '1px solid var(--border)', borderInlineStart: `3px solid var(--${late ? 'red' : 'border'})`,
        borderRadius: 8, padding: '10px 12px', cursor: 'pointer',
      }}>
      {/* For the keyboard only: Firefox won't drag a card grabbed by a button, so the mouse passes through to the card. */}
      <button type="button" style={{
        pointerEvents: 'none', display: 'block', maxWidth: '100%', background: 'none', border: 'none', padding: 0, fontFamily: 'inherit', fontSize: 14,
        fontWeight: 700, color: 'var(--t1)', textAlign: 'start',
      }}><bdi>{lead.member.name}</bdi></button>
      <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {t(LEAD_TYPES[lead.type])}
        {showStage && ` · ${t(STAGES[lead.stage].label)}`}
        {showOwner && ' · '}
        {showOwner && (lead.owner ? <bdi>{lead.owner.name}</bdi> : <strong style={{ color: 'var(--amber)' }}>{t('Unassigned')}</strong>)}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, minHeight: 32 }}>
        <div style={{ flex: 1 }}><DuePill lead={lead} today={today} /></div>
        {whatsapp && (
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" title={t('Chat on WhatsApp')} aria-label={t('Chat on WhatsApp')}
            onClick={(e) => e.stopPropagation()} style={{ ...iconButton, color: 'var(--green)' }}><MessageCircle size={16} aria-hidden /></a>
        )}
        {next && (
          <button type="button" title={moveLabel} aria-label={moveLabel} style={iconButton}
            onClick={(e) => { e.stopPropagation(); onMove(lead, next); }}><ChevronRight size={16} className="lead-next" aria-hidden /></button>
        )}
      </div>
    </div>
  );
}

/** The board with a card already in its new column, shown while the move is being saved. */
function withMove(board, lead, stage) {
  const columns = board.columns.map((col) => {
    if (col.stage === lead.stage) return { ...col, total: col.total - 1, leads: col.leads.filter((l) => l._id !== lead._id) };
    if (col.stage === stage) return { ...col, total: col.total + 1, leads: [{ ...lead, stage }, ...col.leads] };
    return col;
  });
  return { ...board, columns };
}

export default function SalesPipeline() {
  const { t } = useI18n();
  usePageTitle(t('Pipeline'));
  const { user } = useAuth();
  const manager = isLeadManager(user);

  const [board, setBoard] = useState(null);
  const [failed, setFailed] = useState(false);
  const [reps, setReps] = useState([]);
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'today' ? 'today' : 'board';
  const [type, setType] = useState('');
  const [owner, setOwner] = useState('');
  const [query, setQuery] = useState('');
  const search = useDebounce(query.trim());
  // Phones show one column at a time.
  const [phoneStage, setPhoneStage] = useState('new');
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [losing, setLosing] = useState(null);
  const [overStage, setOverStage] = useState(null);
  const dragged = useRef(null);
  const fetchSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++fetchSeq.current;
    try {
      const res = await getLeadBoard({ type: type || undefined, owner: owner || undefined, search: search || undefined, limit });
      // A slower reply for the previous filter must not overwrite this one.
      if (seq !== fetchSeq.current) return;
      setBoard(res.data);
      setFailed(false);
    } catch {
      if (seq !== fetchSeq.current) return;
      setFailed(true);
      toast.error(t('Failed to load data.'));
    }
  }, [type, owner, search, limit, t]);

  useLocationEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (manager) getSalesUsers().then((res) => setReps(res.data.salesUsers ?? [])).catch(() => {});
  }, [manager]);

  const move = async (lead, stage, lostReason) => {
    setBoard((prev) => withMove(prev, lead, stage));
    try {
      await updateLead(lead._id, { stage, ...(lostReason ? { lostReason } : {}) });
    } catch (err) {
      toast.error(err.response?.data?.message || t('Something went wrong. Try again.'));
    }
    load();
  };

  const drop = (event, stage) => {
    event.preventDefault();
    setOverStage(null);
    const lead = dragged.current;
    dragged.current = null;
    if (!lead || lead.stage === stage) return;
    if (stage === 'lost') setLosing(lead);
    else move(lead, stage);
  };

  const today = board?.today;
  const due = board?.due;
  const hasMore = (list) => list.total > list.leads.length && limit < MAX_CARDS;
  const showMore = <Btn variant="ghost" size="xs" fullWidth onClick={() => setLimit((n) => Math.min(MAX_CARDS, n + PAGE))}>{t('Show more')}</Btn>;

  return (
    <Layout>
      <PageHeader title={t('Pipeline')}>
        <Btn size="sm" onClick={() => setAdding(true)} disabled={!board}><Plus size={14} aria-hidden /> {t('Add lead')}</Btn>
      </PageHeader>

      <div className="page-wrap" style={{ paddingTop: 20, paddingBottom: 32 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
          <FilterTabs active={view} onChange={(v) => setParams(v === 'today' ? { view: v } : {}, { replace: true })} options={[
            { value: 'board', label: t('Board') },
            { value: 'today', label: due ? t('Due today ({count})', { count: due.total }) : t('Due today') },
          ]} />
          <SearchInput value={query} onChange={setQuery} placeholder={t('Search name, phone or ID')} width={230} />
          <div style={{ flex: '1 1 140px', maxWidth: 190 }}>
            <MenuSelect aria-label={t('Lead type')} value={type} onChange={(e) => setType(e.target.value)}
              options={[{ value: '', label: t('All types') }, ...optionsOf(LEAD_TYPES, t)]} />
          </div>
          {manager && (
            <div style={{ flex: '1 1 140px', maxWidth: 190 }}>
              <MenuSelect aria-label={t('Sales Rep')} value={owner} onChange={(e) => setOwner(e.target.value)}
                options={[{ value: '', label: t('All sales reps') }, ...reps.map((rep) => ({ value: rep._id, label: rep.name }))]} />
            </div>
          )}
        </div>

        {!board && (failed ? <EmptyState message={t('Failed to load data.')} /> : <Spinner />)}

        {board && view === 'board' && (
          <>
            <div className="lead-stage-tabs">
              <FilterTabs active={phoneStage} onChange={setPhoneStage}
                options={board.columns.map((col) => ({ value: col.stage, label: `${t(STAGES[col.stage].label)} (${col.total})` }))} />
            </div>
            <div className="lead-board">
              {board.columns.map((col) => (
                <section key={col.stage} className="lead-column" data-current={col.stage === phoneStage} aria-label={t(STAGES[col.stage].label)}
                  onDragEnter={(e) => e.preventDefault()}
                  onDragOver={(e) => { e.preventDefault(); setOverStage(col.stage); }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOverStage(null); }}
                  onDrop={(e) => drop(e, col.stage)}
                  style={{
                    borderRadius: 10, padding: 10, background: 'color-mix(in srgb, var(--navy) 4%, transparent)',
                    boxShadow: `inset 0 3px 0 ${STAGES[col.stage].color}`,
                    outline: overStage === col.stage ? '2px dashed var(--navy)' : 'none',
                  }}>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: 'var(--t1)', margin: '4px 0 0' }}>
                    {t(STAGES[col.stage].label)}
                    <span style={{ padding: '1px 8px', borderRadius: 20, fontSize: 12, background: 'var(--card)', color: 'var(--t2)' }}>{col.total}</span>
                  </h2>
                  {!isOpenStage(col.stage) && <p style={{ fontSize: 11, color: 'var(--t3)', margin: '2px 0 0' }}>{t('Last 30 days')}</p>}
                  <div className="lead-cards">
                    {col.leads.map((lead) => (
                      <LeadCard key={lead._id} lead={lead} today={today} showOwner={manager} onOpen={setOpenId} onMove={move} onDragStart={(l) => { dragged.current = l; }} />
                    ))}
                    {!col.leads.length && <p style={{ fontSize: 12, color: 'var(--t3)', textAlign: 'center', margin: '20px 0' }}>{t('No leads here')}</p>}
                    {hasMore(col) && showMore}
                  </div>
                </section>
              ))}
            </div>
          </>
        )}

        {board && view === 'today' && (
          <>
            {due.overdue > 0 && <p style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 600, color: 'var(--red)' }}>{t('{count} overdue', { count: due.overdue })}</p>}
            {!due.leads.length && <EmptyState message={t('No follow-ups due today')} />}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
              {due.leads.map((lead) => (
                <LeadCard key={lead._id} lead={lead} today={today} showOwner={manager} showStage onOpen={setOpenId} />
              ))}
            </div>
            {hasMore(due) && showMore}
          </>
        )}
      </div>

      {openId && <LeadModal key={openId} leadId={openId} today={today} reps={reps} canReassign={manager} onClose={() => setOpenId(null)} onChanged={load} />}
      {adding && <AddLeadModal today={today} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); load(); }} />}
      {losing && <LostReasonModal onClose={() => setLosing(null)} onPick={(reason) => { setLosing(null); move(losing, 'lost', reason); }} />}
    </Layout>
  );
}
