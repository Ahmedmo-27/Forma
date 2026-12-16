import { dirFor, normalizeLanguage, translate } from '../../i18n/translate';
import { formatDate, formatDateTime, formatNumber } from '../../i18n/format';
import { paymentMethodLabel } from '../../lib/paymentMethods';
import { brandHeaderHtml, escapeHtml, printHtml, printLook } from '../../lib/printBrand';

/** Printable HTML for a signed contract, in the staff member's language and the gym's style, in color or black and white. Every value is escaped. */
export function contractHtml(signature, lang, brand, inColor) {
  const look = printLook(brand, inColor);
  const code = normalizeLanguage(lang) || 'en';
  const t = (key, vars) => translate(code, key, vars);
  const fmt = (date) => (date ? formatDate(code, date, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
  const c = signature.contract || {};
  const rows = [
    ['Gym', c.legalName ? `${c.gymName} (${c.legalName})` : c.gymName],
    ['Member', `${c.memberName ?? ''}${c.memberSystemId != null ? ` · #${c.memberSystemId}` : ''}`],
    ['Package', [c.packageName, c.activityType].filter(Boolean).join(' · ')],
    ['Period', t('{start} to {end}', { start: fmt(c.startDate), end: fmt(c.endDate) })],
    ['Price paid', `${c.currency ?? ''} ${formatNumber(code, c.pricePaid ?? 0)}`],
    ['Payment method', paymentMethodLabel(c.paymentMethod, t)],
  ];
  const image = String(signature.image || '').startsWith('data:image/png;base64,') ? signature.image : '';
  const signedAt = formatDateTime(code, signature.signedAt);
  return `<!doctype html><html lang="${code}" dir="${dirFor(code)}"><head><meta charset="utf-8"><title>${escapeHtml(t('Membership contract'))}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,'IBM Plex Sans Arabic',Tahoma,sans-serif;color:#000;margin:40px;font-size:13px}
h1{font-size:20px;margin:0 0 4px;color:${look.text}}
table{border-collapse:collapse;margin:18px 0;width:100%} td{padding:6px 8px;border-bottom:1px solid #000;vertical-align:top;text-align:start}
td:first-child{width:130px;font-weight:600;background:${look.tint};-webkit-print-color-adjust:exact;print-color-adjust:exact}
.terms{white-space:pre-wrap;line-height:1.6;border:1px solid #000;border-radius:6px;padding:12px;margin:12px 0}
.sig{margin-top:24px;display:flex;gap:24px;align-items:flex-end} .sig img{max-height:100px;max-width:320px;border-bottom:1px solid #000}
.foot{margin-top:32px;font-size:10px;word-break:break-all}
</style></head><body>
${brandHeaderHtml(brand, look)}
<h1>${escapeHtml(t('Membership contract'))}</h1>
<div>${escapeHtml(c.gymName)}${c.subscriptionId != null ? ` · ${escapeHtml(t('Membership #{id}', { id: c.subscriptionId }))}` : ''}</div>
<table>${rows.map(([k, v]) => `<tr><td>${escapeHtml(t(k))}</td><td><bdi>${escapeHtml(v || '—')}</bdi></td></tr>`).join('')}</table>
<div class="terms" dir="auto">${escapeHtml(signature.terms || t('No additional terms.'))}</div>
<div class="sig">${image ? `<img src="${image}" alt="${escapeHtml(t('Signature'))}">` : ''}
<div><strong dir="auto">${escapeHtml(signature.signerName)}</strong><br><span>${escapeHtml(t('Signed {date}', { date: signedAt }))}</span>
${signature.capturedBy?.name ? `<br><span>${escapeHtml(t('Witnessed by {name}', { name: signature.capturedBy.name }))}</span>` : ''}</div></div>
<div class="foot" dir="ltr">${escapeHtml(t('Terms fingerprint (SHA-256): {hash}', { hash: signature.termsHash }))}</div>
</body></html>`;
}

export function printContract(signature, lang, brand, inColor) {
  return printHtml(contractHtml(signature, lang, brand, inColor), 'noopener=no,width=820,height=1000');
}
