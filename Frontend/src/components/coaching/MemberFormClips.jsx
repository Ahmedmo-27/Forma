import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Trash2 } from 'lucide-react';
import { Alert, Btn, Card, CardHeader, ConfirmDialog, Spinner } from '../ui';
import { deleteFormClipVideo, getMemberFormClips } from '../../api/coachingOversight';
import { useI18n } from '../../i18n/useI18n';
import { useFormat } from '../../i18n/useFormat';
import { CoachNote } from './adherence/WorkoutLogList';

/**
 * Member profile → Plans: short videos the member filmed for their coach. The server sends them, with links that
 * work for an hour, only while PT is active. Clips are deleted after the gym's retention (7 days by default). The coach
 * can delete a video sooner once it has done its job; the clip and the note stay until the retention.
 */
export default function MemberFormClips({ memberId }) {
  const { t } = useI18n();
  const { fmtDate } = useFormat();
  const [state, setState] = useState({ data: null, error: null });
  const [confirming, setConfirming] = useState(null); // clip id
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let alive = true;
    setState({ data: null, error: null });
    getMemberFormClips(memberId)
      .then((res) => { if (alive) setState({ data: res.data, error: null }); })
      .catch((err) => { if (alive) setState({ data: null, error: err?.response?.data?.message || t('Could not load form clips') }); });
    return () => { alive = false; };
  }, [memberId, t]);

  const removeVideo = async () => {
    setDeleting(true);
    try {
      await deleteFormClipVideo(memberId, confirming);
      setState((s) => ({ ...s, data: { ...s.data, clips: s.data.clips.map((c) => (c.id === confirming ? { ...c, status: 'removed', url: null } : c)) } }));
      toast.success(t('Video deleted'));
      setConfirming(null);
    } catch (err) {
      toast.error(err?.response?.data?.message || t('Could not delete the video'));
    } finally {
      setDeleting(false);
    }
  };

  if (state.data && (!state.data.activePt || !state.data.clips.length)) return null;
  const days = state.data?.retentionDays;
  return (
    <Card>
      <CardHeader
        title={t('Form clips')}
        sub={days ? t('Videos the member sent you. Each one is deleted {days} days after it was sent.', { days }) : t('Videos the member sent you.')}
      />
      {state.error && <Alert type="error">{state.error}</Alert>}
      {!state.error && !state.data && <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}><Spinner /></div>}
      {state.data && (
        <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))' }}>
          {state.data.clips.map((clip) => (
            <div key={clip.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, display: 'grid', gap: 6 }}>
              <div style={{ fontSize: 13, color: 'var(--t2)' }}>
                <b style={{ color: 'var(--t1)' }}><bdi>{clip.exercise || t('Form clip')}</bdi></b>
                {' · '}{fmtDate(clip.createdAt, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </div>
              {clip.note && <div style={{ fontSize: 12.5, color: 'var(--t2)' }}><bdi>{clip.note}</bdi></div>}
              {clip.status === 'removed' ? (
                <div style={{ fontSize: 12.5, color: 'var(--t3)', padding: '10px 0' }}>{t('Video deleted by coach')}</div>
              ) : clip.url ? (
                <>
                  {/* Some iPhone videos (HEVC) don't play in every browser: the link opens or downloads it instead. */}
                  <video src={clip.url} controls playsInline preload="metadata" style={{ width: '100%', maxHeight: 360, borderRadius: 8, background: '#000' }}>
                    <track kind="captions" />
                  </video>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <a href={clip.url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>{t("Won't play? Open the video")}</a>
                    <Btn variant="ghost" size="xs" onClick={() => setConfirming(clip.id)}>
                      <Trash2 size={13} aria-hidden="true" /> {t('Delete video')}
                    </Btn>
                  </div>
                </>
              ) : (
                <Alert type="error">{t('Could not load this video. Reload the page to try again.')}</Alert>
              )}
              <CoachNote memberId={memberId} workout={{ kind: 'clip', logId: clip.id, feedback: clip.feedback }} />
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirming)}
        onClose={() => !deleting && setConfirming(null)}
        onConfirm={removeVideo}
        title={t('Delete this video?')}
        message={t("Your note stays, and the member can still read it. The video can't be brought back.")}
        confirmLabel={t('Delete video')}
        danger
        loading={deleting}
      />
    </Card>
  );
}
