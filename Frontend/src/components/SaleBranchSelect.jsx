import { useI18n } from '../i18n/useI18n';
import { Select } from './ui';

/** Required branch picker for a sale made from the "All branches" view (see useSaleBranch). */
export function SaleBranchSelect({ branch, error, fieldStyle }) {
  const { t } = useI18n();
  if (!branch.needsChoice) return null;
  return (
    <Select
      label={t('Sold at branch')}
      value={branch.chosen}
      onChange={(e) => branch.setChosen(e.target.value)}
      error={error}
      fieldStyle={fieldStyle}
      hint={t('For sales reports only. Where the package can be used is set on the package.')}
    >
      <option value="">{t('Select branch')}</option>
      {branch.locations.map((loc) => (
        <option key={loc._id} value={loc._id}>{loc.name}</option>
      ))}
    </Select>
  );
}
