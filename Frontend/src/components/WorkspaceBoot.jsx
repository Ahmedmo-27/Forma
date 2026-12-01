import { tActive } from '../i18n/translate';

/** Full-screen cover for session boot / sign-out transitions. */
export default function WorkspaceBoot({ label = 'Loading workspace' }) {
  // tActive keeps the last LanguageProvider locale even when this cover
  // replaces the tree (boot / logout) and useI18n would fall back to English.
  return (
    <div className="workspace-boot" role="status" aria-busy="true" aria-live="polite">
      <span className="workspace-boot-mark" aria-hidden="true" />
      <p className="workspace-boot-label">{tActive(label)}</p>
    </div>
  );
}
