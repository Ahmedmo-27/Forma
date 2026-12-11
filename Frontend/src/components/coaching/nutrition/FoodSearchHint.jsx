import { Lightbulb } from 'lucide-react';
import { useI18n } from '../../../i18n/useI18n';

/**
 * Spelling help under a food search (the API's didYouMean / showingResultsFor / loose). Clicking a suggestion
 * runs it as the new search.
 */
export default function FoodSearchHint({ result, query, onSearch }) {
  const { t } = useI18n();
  if (!result || !query) return null;
  const linkStyle = { background: 'none', border: 0, padding: 0, color: 'var(--blue)', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit' };
  let body = null;
  if (result.showingResultsFor) {
    body = (
      <>
        {t('Showing results for')} <strong>{result.showingResultsFor}</strong>.{' '}
        {t('Nothing matched')} “{query}”.
      </>
    );
  } else if (result.didYouMean) {
    body = (
      <>
        {t('Did you mean')}{' '}
        <button type="button" style={linkStyle} onClick={() => onSearch(result.didYouMean)}>{result.didYouMean}</button>?
      </>
    );
  } else if (result.loose) {
    body = t('No food has all of these words, so these foods match some of them.');
  }
  if (!body) return null;
  return (
    <div role="status" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: 'var(--t2)', padding: '8px 12px', borderRadius: 8, background: 'var(--surface-2, rgba(59,130,246,.06))' }}>
      <Lightbulb size={14} style={{ marginTop: 2, flexShrink: 0, color: 'var(--blue)' }} aria-hidden="true" />
      <span>{body}</span>
    </div>
  );
}
