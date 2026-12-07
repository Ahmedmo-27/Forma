import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Btn, ConfirmDialog, Modal } from './ui';
import { toWhatsAppUrl } from '../utils/whatsapp';
import {
  getMemberPortalAccess,
  issueMemberPortalAccess,
} from '../api/endpoints';
import { useI18n } from '../i18n/useI18n';
import { useFormat } from '../i18n/useFormat';

/**
 * Staff button on the member profile: generates a member account password and
 * sends the username plus the password on WhatsApp. Members sign in as
 * "<gym>.<memberId>"; guests (when the gym allows guests in Settings → Member
 * App) as "<gym>.g<systemId>". Sending again makes a new password and signs
 * the person out everywhere else. The server decides who is eligible.
 */
export default function MemberPortalAccessButton({ member }) {
  const { t } = useI18n();
  const { fmtDateTime } = useFormat();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [manual, setManual] = useState(null);

  const memberKey = member?._id;
  const hasNumber = (v) => v != null && String(v).trim() !== '';
  const mayAsk = Boolean(member && (hasNumber(member.memberId) || hasNumber(member.systemId)));

  useEffect(() => {
    if (!memberKey || !mayAsk) return undefined;
    let alive = true;
    getMemberPortalAccess(memberKey)
      .then((res) => { if (alive) setStatus(res.data); })
      .catch(() => { if (alive) setStatus(null); });
    return () => { alive = false; };
  }, [memberKey, mayAsk]);

  if (!mayAsk || !status?.eligible) return null;
  const guest = Boolean(status.guest);

  const send = async () => {
    setConfirmOpen(false);
    setBusy(true);
    try {
      const res = await issueMemberPortalAccess(memberKey);
      const data = res.data || {};
      setStatus((prev) => ({
        ...(prev || {}),
        username: data.username,
        hasAccess: true,
        issuedAt: data.issuedAt,
        lastSentAt: data.lastSentAt,
      }));
      if (data.sent) {
        toast.success(guest ? t('Guest login sent on WhatsApp') : t('Member login sent on WhatsApp'));
      } else {
        setManual({ message: data.message, phone: data.phone, reason: data.sendError });
      }
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Could not create the member login'));
    } finally {
      setBusy(false);
    }
  };

  const onClick = () => {
    if (status?.hasAccess) setConfirmOpen(true);
    else send();
  };

  const manualUrl = manual ? toWhatsAppUrl(manual.phone, manual.message) : null;
  const copyManual = async () => {
    try {
      await navigator.clipboard.writeText(manual.message);
      toast.success(t('Copied'));
    } catch {
      toast.error(t('Could not copy'));
    }
  };

  return (
    <>
      <Btn
        size="sm"
        variant="outline"
        onClick={onClick}
        disabled={busy}
        title={status?.lastSentAt
          ? t('Member login last sent: {date}', { date: fmtDateTime(status.lastSentAt) })
          : t('Send the member a username and password on WhatsApp')}
      >
        {busy
          ? t('Sending…')
          : guest
            ? (status?.hasAccess ? t('Resend guest login') : t('Send guest login'))
            : (status?.hasAccess ? t('Resend member login') : t('Send member login'))}
      </Btn>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={send}
        title={t('Send a new password?')}
        message={t('This makes a new password and signs the member out of the app on every device. The old password stops working.')}
        confirmLabel={t('Send new password')}
      />

      <Modal
        open={Boolean(manual)}
        onClose={() => setManual(null)}
        title={t('Send the login by hand')}
        size="sm"
        footer={(
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Btn variant="outline" onClick={copyManual}>{t('Copy message')}</Btn>
            {manualUrl && (
              <Btn variant="success" onClick={() => { window.open(manualUrl, '_blank', 'noopener'); }}>
                {t('Open in WhatsApp')}
              </Btn>
            )}
          </div>
        )}
      >
        <p style={{ fontSize: 13, color: 'var(--t3)', marginTop: 0 }}>
          {t('WhatsApp could not send it automatically. The new password is ready; send this message to the member yourself. It will not be shown again.')}
        </p>
        {manual?.reason && <p style={{ fontSize: 12, color: 'var(--red)' }}>{manual.reason}</p>}
        <pre style={{
          whiteSpace: 'pre-wrap', direction: 'ltr', textAlign: 'start', fontSize: 13,
          background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: 12, margin: 0,
        }}>
          {manual?.message}
        </pre>
      </Modal>
    </>
  );
}
