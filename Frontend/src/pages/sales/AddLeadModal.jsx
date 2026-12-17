import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal, Btn, Badge, Input, Select } from '../../components/ui';
import DatePicker from '../../components/DatePicker';
import { useI18n } from '../../i18n/useI18n';
import { createLead, searchMembersQuick } from '../../api/endpoints';
import { LEAD_TYPES, typesFor } from './leads';

/** Open a lead for someone already in the gym's records. New guests become leads on their own. */
export default function AddLeadModal({ today, onClose, onAdded }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [member, setMember] = useState(null);
  const [type, setType] = useState('');
  const [nextStepOn, setNextStepOn] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const term = query.trim();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (term.length < 2) { setResults(null); return; }
      searchMembersQuick(term, { signal: controller.signal })
        .then((res) => setResults(res.data?.members || []))
        .catch(() => {});
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  const pick = (person) => { setMember(person); setType(typesFor(person)[0]); };

  const save = async () => {
    setSaving(true);
    try {
      await createLead({ memberId: member._id, type, ...(nextStepOn ? { nextStepOn } : {}) });
      toast.success(t('Lead added'));
      onAdded();
    } catch (err) {
      toast.error(err.response?.data?.message || t('Something went wrong. Try again.'));
      setSaving(false);
    }
  };

  return (
    <Modal open title={t('Add lead')} onClose={onClose} size="sm"
      footer={member && <Btn onClick={save} disabled={saving}>{t('Add lead')}</Btn>}>
      {member ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <strong style={{ fontSize: 13, color: 'var(--t1)' }}><bdi>{member.name}</bdi></strong>
            <Badge status={member.status} />
            <Btn variant="ghost" size="xs" onClick={() => setMember(null)}>{t('Change')}</Btn>
          </div>
          <Select label={t('Lead type')} value={type} onChange={(e) => setType(e.target.value)}
            options={typesFor(member).map((value) => ({ value, label: t(LEAD_TYPES[value]) }))} />
          <DatePicker label={t('Next follow-up')} value={nextStepOn} min={today}
            placeholder={t('Use the usual time for this type')} onChange={(e) => setNextStepOn(e.target.value)} />
        </>
      ) : (
        <>
          <Input label={t('Find a member or guest')} value={query} autoFocus onChange={(e) => setQuery(e.target.value)} />
          <div style={{ display: 'grid', gap: 6 }}>
            {results?.map((person) => (
              <Btn key={person._id} variant="outline" fullWidth onClick={() => pick(person)}>
                <bdi>{person.name}</bdi> <Badge status={person.status} />
              </Btn>
            ))}
          </div>
          {results?.length === 0 && <p style={{ fontSize: 12, color: 'var(--t4)' }}>{t('No one found')}</p>}
        </>
      )}
    </Modal>
  );
}
