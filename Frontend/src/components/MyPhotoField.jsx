import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Avatar, Btn, Spinner } from './ui';
import { uploadMyPhoto, deleteMyPhoto } from '../api/endpoints';
import { PHOTO_ACCEPT, uploadHint } from '../lib/validation';
import { readyForUpload } from '../lib/shrinkImage';
import { useI18n } from '../i18n/useI18n';

/** The signed-in staff member's own picture in Edit Profile: add, change or remove. Saved right away. */
export default function MyPhotoField({ user, onChanged }) {
  const { t } = useI18n();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);

  const run = async (call, done) => {
    setBusy(true);
    try {
      await call();
      toast.success(done);
      onChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.message ?? t('Could not save the picture'));
    } finally {
      setBusy(false);
    }
  };

  const pick = async (e) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    const { file, error } = await readyForUpload(picked, 'photo');
    if (error) {
      toast.error(error);
      return;
    }
    const form = new FormData();
    form.append('image', file, file.name);
    run(() => uploadMyPhoto(form), t('Picture saved'));
  };

  const remove = () => {
    if (window.confirm(t('Remove your picture?'))) run(deleteMyPhoto, t('Picture removed'));
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18 }}>
      <Avatar name={user?.name || ''} size="xl" photo={user?.photo} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input ref={input} type="file" accept={PHOTO_ACCEPT} hidden onChange={pick} aria-label={t('Profile picture')} />
        <Btn size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy && <Spinner size="sm" />}
          {user?.photo ? t('Change picture') : t('Add a picture')}
        </Btn>
        {user?.photo && (
          <Btn size="sm" variant="ghost" disabled={busy} onClick={remove}>{t('Remove')}</Btn>
        )}
        <div style={{ flexBasis: '100%', fontSize: 11.5, color: 'var(--t3)' }}>{uploadHint('photo')}</div>
      </div>
    </div>
  );
}
