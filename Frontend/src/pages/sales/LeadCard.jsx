import { ChevronRight, MessageCircle } from 'lucide-react';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { toWhatsAppUrl } from '../../utils/whatsapp';
import { LEAD_TYPES, LOST_REASONS, STAGES, addDays, fmtDay, isOpenStage } from './leads';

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

export default function LeadCard({ lead, today, showOwner, showStage = false, onOpen, onMove, onDragStart }) {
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
