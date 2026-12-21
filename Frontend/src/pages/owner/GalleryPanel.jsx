import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Eye, EyeOff, ImagePlus, Trash2 } from 'lucide-react';
import {
  deleteGalleryPhoto, getGalleryPhotos, getMemberAppSettings, listLocations,
  updateGalleryPhoto, updateMemberAppSettings, uploadGalleryPhoto,
} from '../../api/endpoints';
import { Btn, Card, CardHeader, Checkbox, ConfirmDialog, Spinner, Switch } from '../../components/ui';
import { useI18n } from '../../i18n/useI18n';

/**
 * Settings → Gallery: branch photos for the member app's Home. The owner turns the
 * Gallery on, picks which branches appear, uploads photos per branch and can hide
 * a photo without deleting it.
 */
export default function GalleryPanel({ isOwner }) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [branches, setBranches] = useState([]);
  const [photos, setPhotos] = useState([]);
  const [maxPerBranch, setMaxPerBranch] = useState(30);
  const [settings, setSettings] = useState({ enabled: false, locationIds: [] });
  const [saving, setSaving] = useState(false);
  const [uploadingTo, setUploadingTo] = useState(null);
  const [busyPhoto, setBusyPhoto] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const fileRef = useRef(null);
  const uploadBranch = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [loc, app, gal] = await Promise.all([listLocations(), getMemberAppSettings(), getGalleryPhotos()]);
      setBranches(loc.data?.locations || []);
      const g = app.data?.settings?.gallery || {};
      setSettings({ enabled: g.enabled === true, locationIds: (g.locationIds || []).map(String) });
      setPhotos(gal.data?.photos || []);
      setMaxPerBranch(gal.data?.maxPerBranch || 30);
    } catch {
      toast.error(t('Could not load the gallery'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  const toggleBranch = (id, on) => setSettings((s) => ({
    ...s,
    locationIds: on ? [...new Set([...s.locationIds, id])] : s.locationIds.filter((x) => x !== id),
  }));

  const save = async () => {
    setSaving(true);
    try {
      await updateMemberAppSettings({ gallery: settings });
      toast.success(t('Gallery settings saved'));
    } catch (err) {
      if (!err?.normalized) toast.error(err?.response?.data?.message || t('Could not save the gallery settings'));
    } finally {
      setSaving(false);
    }
  };

  const pickFiles = (branchId) => {
    uploadBranch.current = branchId;
    fileRef.current?.click();
  };

  // One at a time, so a full branch or a bad file stops with a clear message.
  const upload = async (files) => {
    const branchId = uploadBranch.current;
    if (!branchId || !files.length) return;
    setUploadingTo(branchId);
    let added = 0;
    try {
      for (const file of files) {
        const fd = new FormData();
        fd.append('image', file);
        fd.append('locationId', branchId);
        const res = await uploadGalleryPhoto(fd);
        setPhotos((list) => [...list, res.data.photo]);
        added += 1;
      }
      toast.success(t('{count} photos added', { count: added }));
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not upload the photo'));
    } finally {
      setUploadingTo(null);
    }
  };

  const setHidden = async (photo, hidden) => {
    setBusyPhoto(photo.id);
    try {
      const res = await updateGalleryPhoto(photo.id, { hidden });
      setPhotos((list) => list.map((p) => (p.id === photo.id ? res.data.photo : p)));
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not update the photo'));
    } finally {
      setBusyPhoto(null);
    }
  };

  const remove = async () => {
    const photo = deleteTarget;
    setBusyPhoto(photo.id);
    try {
      await deleteGalleryPhoto(photo.id);
      setPhotos((list) => list.filter((p) => p.id !== photo.id));
      setDeleteTarget(null);
      toast.success(t('Photo deleted'));
    } catch (err) {
      toast.error(err.response?.data?.message || t('Could not delete the photo'));
    } finally {
      setBusyPhoto(null);
    }
  };

  if (loading) return <Spinner />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => { upload([...(e.target.files || [])]); e.target.value = ''; }}
      />

      <Card>
        <CardHeader title={t('Gallery in the member app')} sub={t('Photos of your branches on the app home screen')} />
        <div style={{ display: 'grid', gap: 12 }}>
          <Switch
            label={t('Show the Gallery in the app')}
            checked={settings.enabled}
            disabled={!isOwner}
            onChange={(v) => setSettings((s) => ({ ...s, enabled: v }))}
          />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{t('Branches in the Gallery')}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
              {branches.map((b) => (
                <Checkbox
                  key={b._id}
                  id={`gallery-branch-${b._id}`}
                  label={b.name}
                  checked={settings.locationIds.includes(String(b._id))}
                  disabled={!isOwner}
                  onChange={(e) => toggleBranch(String(b._id), e.target.checked)}
                />
              ))}
            </div>
            <p style={{ fontSize: 12, opacity: 0.75, marginBottom: 0 }}>
              {t('Only the branches you tick appear, and only once they have a visible photo.')}
            </p>
          </div>
          {isOwner && (
            <div>
              <Btn variant="blue" size="sm" onClick={save} disabled={saving}>
                {saving ? <Spinner size="sm" /> : t('Save Changes')}
              </Btn>
            </div>
          )}
        </div>
      </Card>

      {branches.map((b) => {
        const id = String(b._id);
        const mine = photos.filter((p) => p.locationId === id);
        const shown = settings.enabled && settings.locationIds.includes(id);
        return (
          <Card key={id}>
            <CardHeader
              title={b.name}
              sub={`${shown ? t('Shown in the app') : t('Not shown in the app')} · ${t('{count} of {max} photos', { count: mine.length, max: maxPerBranch })}`}
            />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 12 }}>
              {mine.map((p) => (
                <div key={p.id} style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border, #e5e5e5)' }}>
                  <img
                    src={p.url}
                    alt={t('Branch photo')}
                    style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', display: 'block', opacity: p.hidden ? 0.35 : 1 }}
                  />
                  {p.hidden && (
                    <span style={{ position: 'absolute', top: 6, insetInlineStart: 6, fontSize: 11, fontWeight: 700, background: 'rgba(0,0,0,.65)', color: '#fff', padding: '2px 6px', borderRadius: 4 }}>
                      {t('Hidden')}
                    </span>
                  )}
                  {isOwner && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: 6 }}>
                      <Btn
                        variant="ghost"
                        size="sm"
                        disabled={busyPhoto === p.id}
                        onClick={() => setHidden(p, !p.hidden)}
                        title={p.hidden ? t('Show in the app') : t('Hide from the app')}
                      >
                        {p.hidden ? <Eye size={15} /> : <EyeOff size={15} />}
                      </Btn>
                      <Btn
                        variant="ghost"
                        size="sm"
                        disabled={busyPhoto === p.id}
                        onClick={() => setDeleteTarget(p)}
                        title={t('Delete photo')}
                      >
                        <Trash2 size={15} />
                      </Btn>
                    </div>
                  )}
                </div>
              ))}
              {isOwner && mine.length < maxPerBranch && (
                <button
                  type="button"
                  onClick={() => pickFiles(id)}
                  disabled={uploadingTo !== null}
                  style={{
                    aspectRatio: '4 / 3', borderRadius: 8, border: '2px dashed var(--border, #d4d4d4)', background: 'transparent',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6,
                    cursor: uploadingTo !== null ? 'not-allowed' : 'pointer', color: 'inherit', fontWeight: 600, fontSize: 13,
                  }}
                >
                  {uploadingTo === id ? <Spinner size="sm" /> : <ImagePlus size={22} aria-hidden="true" />}
                  {t('Add photos')}
                </button>
              )}
            </div>
          </Card>
        );
      })}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={remove}
        title={t('Delete photo')}
        message={t('The photo is removed from the app and cannot be brought back. To keep it, hide it instead.')}
        confirmLabel={t('Delete')}
        danger
        loading={Boolean(deleteTarget) && busyPhoto === deleteTarget?.id}
      />
    </div>
  );
}
