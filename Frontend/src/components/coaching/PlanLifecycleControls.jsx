import { useState } from 'react';
import toast from 'react-hot-toast';
import { Send, EyeOff, Eye, Archive, ArchiveRestore } from 'lucide-react';
import { Btn, Modal, Textarea } from '../ui';
import { publishPlan, hidePlan, unhidePlan, archivePlan, unarchivePlan } from '../../api/coaching';
import { useI18n } from '../../i18n/useI18n';

/**
 * Shared by workout and nutrition plans (builders, Plans tab, PT clients).
 *   <PlanStatusBadge plan={summary} />          draft / published vN / hidden / archived / unpublished changes
 *   <PlanLifecycleControls plan={summary} onChange={(updatedSummary) => …} beforePublish={async () => true} />
 * `plan` is the summary shape from /api/coaching/plans (kind, id, status, version, visibleToMember, canEdit,
 * canToggleVisibility, hasUnpublishedChanges, hiddenReason). `beforePublish` can save pending edits or show
 * warnings first; return false to stop.
 */

function Pill({ color, children }) {
  return (
    <span style={{
      fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 10, whiteSpace: 'nowrap', color,
      border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`, background: `color-mix(in srgb, ${color} 8%, transparent)`,
    }}>{children}</span>
  );
}

export function PlanStatusBadge({ plan }) {
  const { t } = useI18n();
  const hiddenReasons = { pt_expired: t('Hidden: PT ended'), coach: t('Hidden by coach'), replaced: t('Hidden: replaced') };
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
      {plan.status === 'archived' && <Pill color="var(--t3)">{t('Archived')}</Pill>}
      {plan.status === 'draft' && <Pill color="var(--amber, #b45309)">{t('Draft')}</Pill>}
      {plan.status === 'published' && <Pill color="var(--green)">{t('Published v{version}', { version: plan.version })}</Pill>}
      {plan.status === 'published' && plan.hasUnpublishedChanges && <Pill color="var(--amber, #b45309)">{t('Unpublished changes')}</Pill>}
      {plan.status !== 'archived' && !plan.visibleToMember && <Pill color="var(--red)">{hiddenReasons[plan.hiddenReason] || t('Hidden')}</Pill>}
    </span>
  );
}

export default function PlanLifecycleControls({ plan, onChange, beforePublish, size = 'sm' }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [note, setNote] = useState('');

  const run = async (fn, success) => {
    setBusy(true);
    try {
      const res = await fn();
      toast.success(success);
      onChange?.(res.data.plan);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Something went wrong'));
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    if (beforePublish && (await beforePublish()) === false) return;
    run(() => publishPlan(plan.kind, plan.id), plan.version ? t('Changes published to the member') : t('Plan published to the member'));
  };

  if (plan.status === 'archived') {
    if (!plan.canToggleVisibility) return null;
    return (
      <Btn
        size={size}
        variant="outline"
        onClick={() => run(
          () => unarchivePlan(plan.kind, plan.id),
          plan.version ? t('Plan unarchived. It stays hidden until you show it to the member.') : t('Plan unarchived'),
        )}
        disabled={busy}
      >
        <ArchiveRestore size={13} /> {t('Unarchive')}
      </Btn>
    );
  }
  const canPublish = plan.canEdit && (plan.status === 'draft' || plan.hasUnpublishedChanges);

  return (
    <>
      <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
        {canPublish && (
          <Btn size={size} onClick={publish} disabled={busy}>
            <Send size={13} /> {plan.version ? t('Publish changes') : t('Publish')}
          </Btn>
        )}
        {plan.canToggleVisibility && plan.status === 'published' && (plan.visibleToMember ? (
          <Btn size={size} variant="outline" onClick={() => { setNote(''); setHiding(true); }} disabled={busy}>
            <EyeOff size={13} /> {t('Hide from member')}
          </Btn>
        ) : (
          <Btn size={size} variant="outline" onClick={() => run(() => unhidePlan(plan.kind, plan.id), t('The member can see this plan again'))} disabled={busy}>
            <Eye size={13} /> {t('Show to member')}
          </Btn>
        ))}
        {plan.canToggleVisibility && (
          <Btn
            size={size}
            variant="outline"
            onClick={() => {
              if (window.confirm(t("Archive this plan? It stays in the history and can't be changed or shown to the member until you unarchive it."))) {
                run(() => archivePlan(plan.kind, plan.id), t('Plan archived'));
              }
            }}
            disabled={busy}
          >
            <Archive size={13} /> {t('Archive')}
          </Btn>
        )}
      </span>
      {hiding && (
        <Modal
          open
          onClose={() => setHiding(false)}
          title={t('Hide this plan from the member?')}
          footer={(
            <>
              <Btn variant="outline" onClick={() => setHiding(false)}>{t('Cancel')}</Btn>
              <Btn onClick={() => { setHiding(false); run(() => hidePlan(plan.kind, plan.id, note.trim()), t('Plan hidden from the member')); }}>
                {t('Hide')}
              </Btn>
            </>
          )}
        >
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ fontSize: 13, color: 'var(--t3)' }}>{t('The member stops seeing it in the app. You can show it again any time.')}</div>
            <Textarea label={t('Reason (optional)')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </div>
        </Modal>
      )}
    </>
  );
}
