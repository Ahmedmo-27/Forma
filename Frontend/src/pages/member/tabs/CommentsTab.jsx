import { useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardHeader, Btn, Textarea, Spinner, EmptyState } from '../../../components/ui';
import { addMemberComment } from '../../../api/endpoints';
import { useI18n } from '../../../i18n/useI18n';
import { useMemberDates } from '../useMemberDates';
import { memberLookupId } from '../../../lib/memberLookupId';
import { hasAccess } from '../../../lib/access';

export const MEMBER_COMMENTS_ACCESS = 'member_comments';
const COMMENT_ROLES = ['Owner', 'General Manager', 'Receptionist'];

/** Staff comments on a member (Owner, Receptionist). Separate from sales call-center notes. */
export default function CommentsTab({ member, user, onRefresh }) {
  const { t } = useI18n();
  const { fmtDateTime } = useMemberDates();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  const comments = [...(member.comments ?? [])].reverse();
  const canAdd = Array.isArray(user?.access)
    ? hasAccess(user, MEMBER_COMMENTS_ACCESS)
    : COMMENT_ROLES.includes(user?.role);

  const handleAdd = async () => {
    const trimmed = text.trim();
    if (!trimmed) { toast.error(t('Comment cannot be empty.')); return; }
    if (trimmed.length > 2000) { toast.error(t('Comment cannot exceed 2000 characters.')); return; }
    setSaving(true);
    try {
      await addMemberComment(memberLookupId(member), trimmed);
      toast.success(t('Comment added.'));
      setText('');
      onRefresh();
    } catch (e) { toast.error(e.response?.data?.message ?? t('Failed.')); }
    finally { setSaving(false); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {canAdd && (
        <Card>
          <CardHeader title={t('Add Comment')} />
          <Textarea placeholder={t('Write a comment… (Ctrl+Enter to save)')} value={text} onChange={e => setText(e.target.value)}
            maxLength={2000}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleAdd(); }} />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
            <span style={{ fontSize: 11, color: 'var(--t4)' }}>{t('Comments are permanent — no editing or deletion')}</span>
            <Btn size="sm" onClick={handleAdd} disabled={saving || !text.trim()}>{saving ? <Spinner size="sm" /> : t('Add Comment')}</Btn>
          </div>
        </Card>
      )}

      <Card noPad>
        <CardHeader title={`${t('Comments')} (${comments.length})`} />
        {!comments.length ? <EmptyState message={t('No comments yet')} /> :
          <div>
            {comments.map(c => (
              <div key={c._id} style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--navy)', display: 'inline-block', flexShrink: 0 }} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--t1)' }}>{c.createdBy?.name ?? t('Unknown')}</span>
                    {c.createdBy?.role && <span style={{ fontSize: 11, color: 'var(--t4)' }}>{t(c.createdBy.role)}</span>}
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--t4)', flexShrink: 0 }}>{fmtDateTime(c.createdAt)}</span>
                </div>
                <p style={{ fontSize: 13, color: 'var(--t2)', lineHeight: 1.6, whiteSpace: 'pre-wrap', margin: 0 }}>{c.text}</p>
              </div>
            ))}
          </div>
        }
      </Card>
    </div>
  );
}
