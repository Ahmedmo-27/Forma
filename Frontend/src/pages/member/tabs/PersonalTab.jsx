import { useState } from 'react';
import toast from 'react-hot-toast';
import { Card, CardHeader, Btn, Modal, Input, Select, Spinner, InfoRow, Badge } from '../../../components/ui';
import { assignSales, assignCoach, switchCoach, getSalesUsers, getCoachTeam, updateMember } from '../../../api/endpoints';
import { toWhatsAppUrl, WhatsAppBtn } from '../../../utils/whatsapp';
import WhatsAppTemplateSendModal from '../../../components/WhatsAppTemplateSendModal';
import { mapFieldErrors, focusFirstInvalidField } from '../../../lib/formErrors';
import { isValidPhone, isDateInFuture } from '../../../lib/validation';
import { useLocationScope } from '../../../context/LocationContext';
import { useTenant } from '../../../context/TenantContext';
import { hasAccess } from '../../../lib/access';
import { useI18n } from '../../../i18n/useI18n';
import { tr } from '../../../i18n/translate';
import { useMemberDates } from '../useMemberDates';
import { memberLookupId } from '../../../lib/memberLookupId';

// Raw values are sent to the API as-is; only the displayed label is translated.
const SOURCES = [tr('Social media'), tr('Walk in'), tr('Word of mouth'), tr('referral'), tr('sales call'), tr('data entry'), tr('others')];
const GENDER_LABEL = { male: tr('Male'), female: tr('Female') };
const ASSIGN_COACH_ROLES = ['Owner', 'Head Coach', 'Sales Manager', 'General Manager'];
export const EDIT_MEMBER_PROFILE_ACCESS = 'edit_member_profile';
export const EDIT_MEMBER_NAME_GENDER_ACCESS = 'edit_member_name_gender';

function toDateInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function coachLabel(coach, t) {
  if (!coach) return '—';
  if (typeof coach === 'string') return '—';
  return coach.role ? `${coach.name} (${t(coach.role)})` : (coach.name || '—');
}

export default function PersonalTab({ member, user, onRefresh }) {
  const { t } = useI18n();
  const { fmtDate } = useMemberDates();
  const { hasFeature } = useTenant();
  const { multiEnabled, locations } = useLocationScope();
  const coachingEnabled = hasFeature('coaching');
  const [showAssign, setShowAssign] = useState(false);
  const [showAssignCoach, setShowAssignCoach] = useState(false);
  const [showPhone, setShowPhone]   = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const [showEdit, setShowEdit]     = useState(false);
  const [editForm, setEditForm]     = useState(null);
  const [editErrors, setEditErrors] = useState({});
  const [saving, setSaving]         = useState(false);
  const [salesUsers, setSalesUsers] = useState([]);
  const [coaches, setCoaches]       = useState([]);
  const [selected, setSelected]     = useState(member.assignedSales?._id ?? '');
  const [selectedCoach, setSelectedCoach] = useState(member.current_couch?._id ?? '');
  const [loading, setLoading]       = useState(false);
  const [coachLoading, setCoachLoading] = useState(false);

  const canAssign = user?.role === 'Sales Manager' || user?.role === 'Owner' ||
    (user?.role === 'Receptionist' && !member.assignedSales);
  const canAssignCoach = coachingEnabled && ASSIGN_COACH_ROLES.includes(user?.role);
  const canFullEdit = hasAccess(user, EDIT_MEMBER_PROFILE_ACCESS);
  // Name & gender only (no phone, birthdate, source)
  const canEditNameGender = !canFullEdit && hasAccess(user, EDIT_MEMBER_NAME_GENDER_ACCESS);
  const canEditLocation = user?.role === 'Sales' && !canFullEdit && multiEnabled;
  const canEditLocationOnly = canEditLocation && !canEditNameGender;
  const canEdit = canFullEdit || canEditNameGender || canEditLocationOnly;
  const canEditPhone = Boolean(member.phones && member.phones !== 'hidden');

  // Phone visibility
  const isSalesManager = user?.role === 'Sales Manager';
  const isAssignedSales = user?.role === 'Sales' && member.assignedSales?._id === user?._id;
  const isAssignedCoach = user?.role === 'Coach' && (
    member.current_couch?._id === user?._id || member.current_couch === user?._id
  );
  // Privacy flag applies to both Sales and Receptionist
  const phonePrivacyRestricted = ['Sales', 'Receptionist'].includes(user?.role) && user?.canViewPhones === false;
  const canSeePhone = !phonePrivacyRestricted && (
    isSalesManager || isAssignedSales || isAssignedCoach || user?.role === 'Receptionist'
  );
  // Owner, Accountant, and Head Coach always see phone directly, no button needed
  const showPhoneDirectly = ['Owner', 'Accountant', 'Head Coach'].includes(user?.role);
  const hasUsablePhone = Boolean(member.phones && member.phones !== 'hidden' && toWhatsAppUrl(member.phones));
  const canSendTemplate = user?.role !== 'Sales' || user?.abilities?.canSendWhatsAppTemplates !== false;

  const openAssign = async () => {
    try { const res = await getSalesUsers(); setSalesUsers(res.data.salesUsers ?? []); setSelected(member.assignedSales?._id ?? ''); }
    catch { toast.error(t('Failed to load sales users.')); }
    setShowAssign(true);
  };

  const openAssignCoach = async () => {
    if (!coachingEnabled) return;
    try {
      const res = await getCoachTeam();
      const team = res.data.team ?? res.data.coaches ?? [];
      setCoaches(team.filter((c) => ['Coach', 'Head Coach'].includes(c.role)));
      setSelectedCoach(member.current_couch?._id ?? member.current_couch ?? '');
    } catch {
      toast.error(t('Failed to load coaches.'));
    }
    setShowAssignCoach(true);
  };

  const handleAssignCoach = async () => {
    if (!selectedCoach) { toast.error(t('Select a coach')); return; }
    setCoachLoading(true);
    try {
      const memberKey = memberLookupId(member);
      const currentCoach = member.current_couch?._id || member.current_couch;
      // assign-coach is Owner/Head Coach only; switchCoach covers SM/GM too
      const canDirectAssign = ['Owner', 'Head Coach'].includes(user?.role);
      if (currentCoach || !canDirectAssign) {
        await switchCoach(memberKey, selectedCoach);
      } else {
        await assignCoach(memberKey, selectedCoach);
      }
      toast.success(t('Coach assigned'));
      setShowAssignCoach(false);
      onRefresh?.();
    } catch (e) {
      toast.error(e.response?.data?.message || t('Failed to assign coach.'));
    } finally {
      setCoachLoading(false);
    }
  };

  const openEdit = () => {
    const locId = member.locationId?._id || member.locationId || '';
    if (canEditLocationOnly) {
      setEditForm({ locationId: locId ? String(locId) : '' });
    } else if (canEditNameGender) {
      setEditForm({
        name: member.name || '',
        gender: member.gender || '',
        locationId: locId ? String(locId) : '',
      });
    } else {
      setEditForm({
        name: member.name || '',
        phones: canEditPhone ? member.phones : '',
        gender: member.gender || '',
        birthdate: toDateInput(member.birthdate),
        source: member.source || '',
        locationId: locId ? String(locId) : '',
      });
    }
    setEditErrors({});
    setShowEdit(true);
  };

  const setEdit = (key, value) => setEditForm((form) => ({ ...form, [key]: value }));

  const handleSave = async () => {
    if (!editForm) return;
    const errors = {};
    let payload;

    if (canEditLocationOnly) {
      if (!editForm.locationId) errors.locationId = t('Location is required');
      setEditErrors(errors);
      if (Object.keys(errors).length) return;
      payload = { locationId: editForm.locationId };
    } else if (canEditNameGender) {
      const name = editForm.name.trim();
      if (!name) errors.name = t('Name is required');
      else if (name.length > 120) errors.name = t('Name must not exceed 120 characters');
      setEditErrors(errors);
      if (Object.keys(errors).length) return;
      payload = { name, gender: editForm.gender || null };
      if (canEditLocation && editForm.locationId) payload.locationId = editForm.locationId;
    } else {
      const name = editForm.name.trim();
      if (!name) errors.name = t('Name is required');
      else if (name.length > 120) errors.name = t('Name must not exceed 120 characters');
      if (canEditPhone) {
        const phone = editForm.phones.trim();
        if (!phone) errors.phones = t('Phone is required');
        else if (!isValidPhone(phone)) errors.phones = t('Phone must be 5–40 characters and contain valid phone digits');
      }
      if (editForm.birthdate && isDateInFuture(editForm.birthdate)) {
        errors.birthdate = t('Birthdate cannot be in the future');
      }
      setEditErrors(errors);
      if (Object.keys(errors).length) return;

      payload = {
        name,
        gender: editForm.gender || null,
        birthdate: editForm.birthdate || null,
        source: editForm.source || null,
      };
      if (canEditPhone) payload.phones = editForm.phones.trim();
      if (multiEnabled && editForm.locationId) payload.locationId = editForm.locationId;
    }

    setSaving(true);
    try {
      await updateMember(memberLookupId(member), payload);
      toast.success(canEditLocationOnly ? t('Member location saved.') : t('Member details saved.'));
      setShowEdit(false);
      onRefresh();
    } catch (e) {
      if (e.normalized?.code === 'VALIDATION_FAILED' && e.normalized.fieldErrors) {
        setEditErrors(mapFieldErrors(e.normalized.fieldErrors));
        focusFirstInvalidField(e.normalized.fieldErrors);
      } else if (e.normalized?.status !== 403 && e.normalized?.status !== 429) {
        toast.error(e.normalized?.message || e.response?.data?.message || t('Could not save member details.'));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAssign = async () => {
    if (!selected) { toast.error(t('Select a salesperson.')); return; }
    setLoading(true);
    try { await assignSales(memberLookupId(member), selected); toast.success(t('Sales rep assigned.')); setShowAssign(false); onRefresh(); }
    catch (e) { toast.error(e.response?.data?.message ?? t('Failed.')); }
    finally { setLoading(false); }
  };

  const whatsAppActions = hasUsablePhone ? (
    <>
      <WhatsAppBtn phone={member.phones} />
      {canSendTemplate && (
        <Btn variant="outline" size="xs" onClick={() => setShowTemplate(true)}>
          {t('Send ready message')}
        </Btn>
      )}
    </>
  ) : null;

  const phoneValue = (() => {
    if (showPhoneDirectly) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span dir="ltr" style={{ fontFamily: 'monospace', unicodeBidi: 'isolate' }}>{member.phones}</span>
          {whatsAppActions}
        </div>
      );
    }
    if (canSeePhone) {
      return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Btn variant="outline" size="xs" onClick={() => setShowPhone(true)}>{t('Show Number')}</Btn>
          {whatsAppActions}
        </div>
      );
    }
    return <span style={{ color: 'var(--t4)' }}>{t('Hidden')}</span>;
  })();

  return (
    <>
      <Card>
        <CardHeader title={t('Personal Information')}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {canEdit && <Btn variant="outline" size="sm" onClick={openEdit}>{t('Edit')}</Btn>}
            {canAssign && <Btn variant="outline" size="sm" onClick={openAssign}>{t('Assign Sales Rep')}</Btn>}
            {canAssignCoach && (
              <Btn variant="outline" size="sm" onClick={openAssignCoach}>
                {member.current_couch ? t('Switch Coach') : t('Assign Coach')}
              </Btn>
            )}
          </div>
        </CardHeader>
        <InfoRow label={t('Full Name')}         value={member.name} />
        <InfoRow label={t('Phone')}             value={phoneValue} />
        <InfoRow label={t('Gender')}            value={GENDER_LABEL[member.gender] ? t(GENDER_LABEL[member.gender]) : member.gender} />
        <InfoRow label={t('Birthdate')}         value={fmtDate(member.birthdate)} />
        <InfoRow label={t('Source')}            value={member.source ? t(member.source) : member.source} />
        {multiEnabled && (
          <InfoRow
            label={t('Location')}
            value={
              member.locationId?.name
              || locations.find((l) => String(l._id) === String(member.locationId?._id || member.locationId))?.name
              || '—'
            }
          />
        )}
        <InfoRow label={t('System ID')}         value={<bdi dir="ltr">{`#${member.systemId}`}</bdi>} />
        <InfoRow label={t('Member ID')}         value={member.memberId ? <bdi dir="ltr">{'M' + member.memberId}</bdi> : '—'} />
        <InfoRow label={t('Status')}            value={<Badge status={member.status} />} />
        <InfoRow label={t('Added By')}          value={member.createdBy?.name} />
        <InfoRow label={t('Added On')}          value={fmtDate(member.createdAt)} />
        <InfoRow label={t('Assigned Sales Rep')} value={member.assignedSales ? `${member.assignedSales.name} (${t(member.assignedSales.role)})` : '—'} />
        <InfoRow label={t('Assigned Coach')} value={coachLabel(member.current_couch, t)} />
      </Card>

      <Modal
        open={showEdit}
        onClose={() => setShowEdit(false)}
        title={canEditLocationOnly ? t('Edit location') : t('Edit personal information')}
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setShowEdit(false)}>{t('Cancel')}</Btn>
            <Btn size="sm" onClick={handleSave} disabled={saving}>{saving ? <Spinner size="sm" /> : t('Save')}</Btn>
          </>
        )}
      >
        {editForm && (
          canEditLocationOnly ? (
            <Select
              label={t('Location')}
              value={editForm.locationId || ''}
              onChange={(e) => setEdit('locationId', e.target.value)}
              error={editErrors.locationId}
            >
              <option value="">{t('— Select —')}</option>
              {locations.map((loc) => (
                <option key={loc._id} value={loc._id}>{loc.name}</option>
              ))}
            </Select>
          ) : canEditNameGender ? (
            <div className="grid-2-form">
              <Input label={t('Full Name *')} value={editForm.name} onChange={(e) => setEdit('name', e.target.value)} error={editErrors.name} />
              <Select label={t('Gender')} value={editForm.gender} onChange={(e) => setEdit('gender', e.target.value)}>
                <option value="">{t('— Select —')}</option>
                <option value="male">{t('Male')}</option>
                <option value="female">{t('Female')}</option>
              </Select>
              {canEditLocation && locations.length > 0 && (
                <Select label={t('Location')} value={editForm.locationId || ''} onChange={(e) => setEdit('locationId', e.target.value)}>
                  {locations.map((loc) => (
                    <option key={loc._id} value={loc._id}>{loc.name}</option>
                  ))}
                </Select>
              )}
            </div>
          ) : (
            <div className="grid-2-form">
              <Input label={t('Full Name *')} value={editForm.name} onChange={(e) => setEdit('name', e.target.value)} error={editErrors.name} />
              {canEditPhone ? (
                <Input label={t('Phone *')} value={editForm.phones} onChange={(e) => setEdit('phones', e.target.value)} error={editErrors.phones} />
              ) : (
                <Input label={t('Phone')} value={t('Hidden')} disabled />
              )}
              <Select label={t('Gender')} value={editForm.gender} onChange={(e) => setEdit('gender', e.target.value)}>
                <option value="">{t('— Select —')}</option>
                <option value="male">{t('Male')}</option>
                <option value="female">{t('Female')}</option>
              </Select>
              <Input label={t('Birthdate')} type="date" value={editForm.birthdate} onChange={(e) => setEdit('birthdate', e.target.value)} error={editErrors.birthdate} />
              <Select label={t('Source')} value={editForm.source} onChange={(e) => setEdit('source', e.target.value)}>
                <option value="">{t('— Select —')}</option>
                {SOURCES.map((source) => <option key={source} value={source}>{t(source)}</option>)}
              </Select>
              {multiEnabled && locations.length > 0 && (
                <Select label={t('Location')} value={editForm.locationId || ''} onChange={(e) => setEdit('locationId', e.target.value)}>
                  {locations.map((loc) => (
                    <option key={loc._id} value={loc._id}>{loc.name}</option>
                  ))}
                </Select>
              )}
            </div>
          )
        )}
      </Modal>

      <Modal open={showAssign} onClose={() => setShowAssign(false)} title={t('Assign Sales Rep')} size="sm"
        footer={<><Btn variant="ghost" size="sm" onClick={() => setShowAssign(false)}>{t('Cancel')}</Btn><Btn size="sm" onClick={handleAssign} disabled={loading}>{loading ? <Spinner size="sm" /> : t('Assign')}</Btn></>}>
        <Select label={t('Salesperson')} value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">{t('— Select —')}</option>
          {salesUsers.map(s => <option key={s._id} value={s._id}>{s.name} ({t(s.role)})</option>)}
        </Select>
      </Modal>

      <Modal
        open={showAssignCoach}
        onClose={() => setShowAssignCoach(false)}
        title={member.current_couch ? t('Switch Coach') : t('Assign Coach')}
        size="sm"
        footer={(
          <>
            <Btn variant="ghost" size="sm" onClick={() => setShowAssignCoach(false)}>{t('Cancel')}</Btn>
            <Btn size="sm" onClick={handleAssignCoach} disabled={coachLoading}>
              {coachLoading ? <Spinner size="sm" /> : (member.current_couch ? t('Switch') : t('Assign'))}
            </Btn>
          </>
        )}
      >
        <Select label={t('Coach')} value={selectedCoach} onChange={(e) => setSelectedCoach(e.target.value)}>
          <option value="">{t('— Select —')}</option>
          {coaches.map((c) => (
            <option key={c._id} value={c._id}>{c.name} ({t(c.role)})</option>
          ))}
        </Select>
      </Modal>

      {/* Phone number popup */}
      <Modal open={showPhone} onClose={() => setShowPhone(false)} title={t('Phone Number')} size="sm">
        <div style={{ textAlign: 'center', padding: '16px 0' }}>
          <p style={{ fontSize: 11, color: 'var(--t4)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
            {member.name}
          </p>
          <p dir="ltr" style={{ fontSize: 28, fontWeight: 800, color: 'var(--t1)', letterSpacing: '1px', fontFamily: 'monospace', marginBottom: hasUsablePhone ? 16 : 0 }}>
            {member.phones}
          </p>
          {hasUsablePhone && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <WhatsAppBtn phone={member.phones} size="sm" />
              {canSendTemplate && (
                <Btn variant="outline" size="sm" onClick={() => { setShowPhone(false); setShowTemplate(true); }}>
                  {t('Send ready message')}
                </Btn>
              )}
            </div>
          )}
        </div>
      </Modal>

      <WhatsAppTemplateSendModal
        open={showTemplate}
        onClose={() => setShowTemplate(false)}
        phone={member.phones}
        memberName={member.name}
        memberId={member._id || member.systemId}
      />
    </>
  );
}
