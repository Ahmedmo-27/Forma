import { useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardHeader, Btn, Input, Spinner, EmptyState } from '../../../components/ui';
import { addInvitation } from '../../../api/endpoints';
import { fetchProtectedUploadBlobUrl } from '../../../api/axios';
import { isValidPhone, validateFile, DOCUMENT_EXTENSIONS, DOCUMENT_ACCEPT, UPLOAD_INTAKE_MB } from '../../../lib/validation';
import { readyForUpload } from '../../../lib/shrinkImage';
import { useI18n } from '../../../i18n/useI18n';
import { useMemberDates } from '../useMemberDates';
import { memberLookupId } from '../../../lib/memberLookupId';

/** Open an authenticated upload in a new tab (Bearer required — public /uploads is disabled). */
async function openProtectedUpload(filename) {
  const url = await fetchProtectedUploadBlobUrl(filename);
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export default function InvitationsTab({ member, user, onRefresh }) {
  const { t } = useI18n();
  const { fmtDate, fmtDateTime } = useMemberDates();
  const [name,  setName]  = useState('');
  const [phone, setPhone] = useState('');
  const [file,  setFile]  = useState(null);
  const [loading, setLoading] = useState(false);
  const [openingId, setOpeningId] = useState(null);

  const invitations = [...(member.invitations ?? [])].reverse();
  const sub       = member.subscriptions?.at(-1);
  const pkg       = sub?.package;
  const allowed   = pkg?.invitationLimit ?? 0;
  const used      = member.invitationsUsed ?? 0;
  const remaining = allowed - used;
  const canAdd    = ['Sales', 'Sales Manager', 'Receptionist', 'Owner'].includes(user?.role);

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) { toast.error(t('Name is required.')); return; }
    if (trimmedName.length > 120) { toast.error(t('Name must not exceed 120 characters.')); return; }
    const trimmedPhone = phone.trim();
    if (!trimmedPhone) { toast.error(t('Phone is required.')); return; }
    if (!isValidPhone(trimmedPhone)) {
      toast.error(t('Phone must be 5–40 characters and contain valid phone digits.'));
      return;
    }
    if (file) {
      const fileCheck = validateFile(file, { maxSizeMB: UPLOAD_INTAKE_MB, allowedExtensions: DOCUMENT_EXTENSIONS });
      if (!fileCheck.valid) {
        toast.error(fileCheck.error);
        return;
      }
    }
    if (remaining <= 0) { toast.error(t('No slots remaining.')); return; }
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('invitedName', trimmedName);
      fd.append('invitedPhone', trimmedPhone);
      if (file) fd.append('idFile', file);
      await addInvitation(memberLookupId(member), fd);
      toast.success(t('Invitation recorded.')); setName(''); setPhone(''); setFile(null); onRefresh();
    } catch (e) { toast.error(e.response?.data?.message ?? t('Failed.')); }
    finally { setLoading(false); }
  };

  const handleViewId = async (idFile) => {
    setOpeningId(idFile);
    try {
      await openProtectedUpload(idFile);
    } catch (e) {
      toast.error(e.response?.data?.message ?? t('Could not open ID file.'));
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Card>
        <CardHeader title={t('Add Invitation')}>
          {allowed > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div style={{ display: 'flex', gap: 3 }}>
                {Array.from({ length: allowed }).map((_, i) => (
                  <div key={i} style={{ width: 8, height: 8, borderRadius: '50%', background: i < used ? 'var(--navy)' : 'var(--border-md)' }} />
                ))}
              </div>
              <span style={{ fontSize: 11, color: 'var(--t4)' }}>{t('{used}/{allowed} used', { used, allowed })}</span>
            </div>
          )}
        </CardHeader>

        {!canAdd ? <p style={{ fontSize: 13, color: 'var(--t3)' }}>{t('No permission to add invitations.')}</p>
          : allowed === 0 ? <p style={{ fontSize: 13, color: 'var(--t3)' }}>{t('Package has no invitation slots.')}</p>
          : remaining <= 0 ? <p style={{ fontSize: 13, color: 'var(--t3)' }}>{allowed === 1 ? t('All {count} slot used.', { count: allowed }) : t('All {count} slots used.', { count: allowed })}</p>
          : <div data-walkthrough="member-invite-form">
              <div className="grid-2-form" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 12px' }}>
                <Input label={t('Invited Name *')} value={name}  onChange={e => setName(e.target.value)}  placeholder={t('Full name')} />
                <Input label={t('Phone *')}        value={phone} onChange={e => setPhone(e.target.value)} placeholder={t('Mobile number')} />
              </div>
              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--t2)', marginBottom: 5 }}>{t('ID Photo / File')} <span style={{ fontWeight: 400, color: 'var(--t4)' }}>{t('(optional, image or PDF, up to 15 MB)')}</span></label>
                <input type="file" accept={DOCUMENT_ACCEPT} onChange={async (e) => {
                  const input = e.target;
                  const selectedFile = input.files[0] ?? null;
                  if (!selectedFile) return setFile(null);
                  const { file: ready, error } = await readyForUpload(selectedFile, 'document');
                  if (error) {
                    toast.error(error);
                    input.value = '';
                    setFile(null);
                    return;
                  }
                  setFile(ready);
                }}
                  style={{ width: '100%', padding: '7px 10px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 6, fontSize: 12, color: 'var(--t2)', fontFamily: 'inherit' }} />
                {file && <p style={{ fontSize: 11, color: 'var(--t4)', marginTop: 3 }}>{t('Selected:')} <bdi>{file.name}</bdi> ({t('{size} KB', { size: (file.size/1024).toFixed(0) })})</p>}
              </div>
              <Btn size="sm" onClick={handleSubmit} disabled={loading}>{loading ? <Spinner size="sm" /> : t('Record Invitation')}</Btn>
            </div>
        }
      </Card>

      <Card noPad>
        <CardHeader title={t('Invitation History ({count})', { count: member.invitations?.length ?? 0 })} />
        {!invitations.length ? <EmptyState message={t('No invitations yet')} /> :
          <div>
            {invitations.map(inv => (
              <div key={inv._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 18px', borderBottom: '1px solid var(--border)', gap: 16 }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--bg)'}
                onMouseLeave={e => e.currentTarget.style.background = ''}>
                <div>
                  <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--t1)', margin: 0 }}><bdi>{inv.invitedName}</bdi></p>
                  <p style={{ fontSize: 11, color: 'var(--t4)', marginTop: 2 }}>
                    {inv.invitedPhone && <><bdi dir="ltr">{inv.invitedPhone}</bdi> · </>}{t('By {name}', { name: inv.createdBy?.name ?? '—' })} · {fmtDateTime(inv.createdAt)}
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                  {inv.idFile && (
                    <button
                      type="button"
                      onClick={() => handleViewId(inv.idFile)}
                      disabled={openingId === inv.idFile}
                      style={{ fontSize: 12, color: 'var(--blue)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}
                    >
                      {openingId === inv.idFile ? t('Opening…') : t('View ID')}
                    </button>
                  )}
                  <span style={{ fontSize: 11, color: 'var(--t4)' }}>{fmtDate(inv.usedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        }
      </Card>
    </div>
  );
}
