import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Modal, Btn, Badge, Avatar, Input, Select, FilterTabs, InfoRow, Spinner, CAIRO_ZONE } from '../../components/ui';
import DatePicker from '../../components/DatePicker';
import { WhatsAppBtn } from '../../utils/whatsapp';
import { useI18n } from '../../i18n/useI18n';
import { tr } from '../../i18n/translate';
import { useFormat } from '../../i18n/useFormat';
import { getLead, updateLead, logLeadActivity, getMemberProfile, assignSales } from '../../api/endpoints';
import { ACTIVITY_KINDS, LEAD_TYPES, LOST_REASONS, OUTCOMES, STAGES, addDays, isOpenStage, optionsOf } from './leads';

const FOLLOW_UPS = [[1, tr('1 day')], [3, tr('3 days')], [7, tr('1 week')]];
const sectionTitle = { fontSize: 12, fontWeight: 700, color: 'var(--t3)', margin: '18px 0 8px' };

/** A reason is required before a lead can be lost. */
export function LostReasonModal({ onPick, onClose }) {
  const { t } = useI18n();
  return (
    <Modal open title={t('Why was this lead lost?')} onClose={onClose} size="sm">
      <div style={{ display: 'grid', gap: 8 }}>
        {Object.entries(LOST_REASONS).map(([reason, label]) => (
          <Btn key={reason} variant="outline" fullWidth onClick={() => onPick(reason)}>{t(label)}</Btn>
        ))}
      </div>
    </Modal>
  );
}

/** What the rep should know before calling. Reads the same profile the member page shows. */
function MemberSummary({ memberId }) {
  const { t } = useI18n();
  const { fmtDate, fmtNumber } = useFormat();
  const [profile, setProfile] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getMemberProfile(memberId)
      .then((res) => live && setProfile(res.data))
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [memberId]);

  if (failed) return <p style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Member details could not be loaded.')}</p>;
  if (!profile) return <Spinner size="sm" />;

  const day = (value) => fmtDate(value, { timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', year: 'numeric' }, 'en-GB');
  const packages = [...(profile.member.subscriptions || [])].sort((a, b) => new Date(b.startDate) - new Date(a.startDate)).slice(0, 3);
  return (
    <>
      <InfoRow label={t('Last check-in')} value={profile.checkIns?.[0] ? day(profile.checkIns[0].createdAt) : '—'} />
      <InfoRow label={t('Check-ins this month')} value={fmtNumber(profile.stats?.thisMonthCheckIns ?? 0)} />
      {packages.map((sub) => (
        <InfoRow
          key={sub._id}
          label={sub.packageSnapshot?.name || sub.package?.name || t('Package')}
          value={t('Until {date}, paid {amount} EGP', { date: day(sub.endDate), amount: fmtNumber(sub.pricePaid || 0) })}
        />
      ))}
      {!packages.length && <InfoRow label={t('Package')} value={t('None yet')} />}
    </>
  );
}

export default function LeadModal({ leadId, today, reps, canReassign, onClose, onChanged }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const navigate = useNavigate();
  const [lead, setLead] = useState(null);
  const [busy, setBusy] = useState(false);
  const [askReason, setAskReason] = useState(false);
  const [kind, setKind] = useState('call');
  const [note, setNote] = useState('');

  const load = useCallback(() => getLead(leadId).then((res) => setLead(res.data.lead)), [leadId]);

  useEffect(() => {
    load().catch((err) => {
      toast.error(err.response?.data?.message || t('Failed to load data.'));
      onClose();
    });
    // Once per lead: the board passes a new onClose on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  /** Resolves to true once saved. */
  const run = async (action) => {
    setBusy(true);
    try {
      const res = await action();
      const refreshed = onChanged();
      if (res.data.lead) setLead(res.data.lead);
      else {
        // Reassigning changes the member; the lead takes the new rep when the board refreshes.
        await refreshed;
        await load();
      }
      return true;
    } catch (err) {
      toast.error(err.response?.data?.message || t('Something went wrong. Try again.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const log = async (outcome) => {
    if (!await run(() => logLeadActivity(leadId, { kind, outcome, note }))) return;
    setNote('');
    toast.success(t('Saved'));
    if (outcome === 'not_interested') setAskReason(true);
  };

  const changeStage = (stage) => {
    if (!stage || stage === lead.stage) return;
    if (stage === 'lost') setAskReason(true);
    else run(() => updateLead(leadId, { stage }));
  };

  if (!lead) return <Modal open title={t('Lead')} onClose={onClose}><Spinner /></Modal>;

  const { member } = lead;
  const open = isOpenStage(lead.stage);
  return (
    <>
      <Modal open title={member.name} onClose={onClose} size="md">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
          <Avatar name={member.name} photo={member.photo} />
          <div style={{ minWidth: 0, flex: '1 1 140px' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--t1)' }}>{t(LEAD_TYPES[lead.type])}</div>
            {member.phones && member.phones !== 'hidden' && <div style={{ fontSize: 12, color: 'var(--t3)' }}><bdi dir="ltr">{member.phones}</bdi></div>}
          </div>
          <Badge status={member.status} />
          <WhatsAppBtn phone={member.phones} />
          <Btn variant="outline" size="xs" onClick={() => navigate(`/members/${member.systemId}`)}>{t('Open profile')}</Btn>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          <Select label={t('Stage')} value={lead.stage} disabled={busy} options={optionsOf(STAGES, t)} onChange={(e) => changeStage(e.target.value)} />
          {open && (
            <DatePicker label={t('Next follow-up')} value={lead.nextStepOn} min={today} disabled={busy}
              onChange={(e) => e.target.value && run(() => updateLead(leadId, { nextStepOn: e.target.value }))} />
          )}
          {open && canReassign && (
            <Select label={t('Sales Rep')} value={lead.owner?._id || ''} disabled={busy} placeholder={t('Unassigned')}
              options={reps.map((rep) => ({ value: rep._id, label: rep.name }))}
              onChange={(e) => e.target.value && e.target.value !== lead.owner?._id && run(() => assignSales(member._id, e.target.value))} />
          )}
          {open && (
            <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: 'var(--t3)' }}>
              {t('Follow up in')}
              {FOLLOW_UPS.map(([days, label]) => (
                <Btn key={days} size="xs" variant="outline" disabled={busy || lead.nextStepOn === addDays(today, days)}
                  onClick={() => run(() => updateLead(leadId, { nextStepOn: addDays(today, days) }))}>{t(label)}</Btn>
              ))}
            </div>
          )}
          {lead.lostReason && <InfoRow label={t('Lost because')} value={t(LOST_REASONS[lead.lostReason])} />}
        </div>

        {open && (
          <>
            <h3 style={sectionTitle}>{t('Log a call or visit')}</h3>
            <FilterTabs options={optionsOf(ACTIVITY_KINDS, t)} active={kind} onChange={setKind} />
            <div style={{ marginTop: 8 }}>
              <Input aria-label={t('Note')} placeholder={t('Note (optional)')} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </div>
            <p style={{ fontSize: 12, color: 'var(--t3)', margin: '0 0 6px' }}>{t('Tap what happened to save it')}</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {Object.entries(OUTCOMES).map(([outcome, label]) => (
                <Btn key={outcome} size="sm" variant={outcome === 'interested' ? 'success' : 'outline'} disabled={busy} onClick={() => log(outcome)}>{t(label)}</Btn>
              ))}
            </div>
          </>
        )}

        <h3 style={sectionTitle}>{t('About this person')}</h3>
        <MemberSummary memberId={member._id} />

        <h3 style={sectionTitle}>{t('History')}</h3>
        {!lead.activities.length && <p style={{ fontSize: 12, color: 'var(--t4)' }}>{t('Nothing logged yet')}</p>}
        {[...lead.activities].reverse().map((item) => (
          <div key={item._id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: 12, color: 'var(--t2)' }}>
            <strong>
              {item.kind === 'stage'
                ? t('Moved to {stage}', { stage: t(STAGES[item.stage].label) })
                : `${t(ACTIVITY_KINDS[item.kind])} · ${t(OUTCOMES[item.outcome])}`}
            </strong>
            <span style={{ color: 'var(--t4)' }}> · {item.by?.name || t('Automatic')} · {fmtDateTime(item.at, { timeZone: CAIRO_ZONE, day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }, 'en-GB')}</span>
            {item.note && <div style={{ whiteSpace: 'pre-wrap', marginTop: 2 }}>{item.note}</div>}
          </div>
        ))}
      </Modal>
      {askReason && (
        <LostReasonModal
          onClose={() => setAskReason(false)}
          onPick={(lostReason) => { setAskReason(false); run(() => updateLead(leadId, { stage: 'lost', lostReason })); }}
        />
      )}
    </>
  );
}
