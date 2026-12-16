import { PAYMENT_LABELS, money } from './retailShared';
import { dirFor, normalizeLanguage, translate } from '../../i18n/translate';
import { formatDateTime } from '../../i18n/format';
import { brandHeaderHtml, escapeHtml, printHtml, printLook } from '../../lib/printBrand';

/** Opens a small printable receipt, in color or black and white. All dynamic text is escaped. */
export function printReceipt(sale, lang, brand, inColor) {
  if (!sale) return;
  const look = printLook(brand, inColor);
  const language = normalizeLanguage(lang) || 'en';
  const t = (key, vars) => translate(language, key, vars);
  const amount = (value) => `<bdi dir="ltr">${escapeHtml(money(value, language))}</bdi>`;
  const rows = sale.items
    .map((i) => `<tr><td><bdi>${escapeHtml(i.qty)} x ${escapeHtml(i.name)}</bdi></td><td class="r">${amount(i.lineTotal)}</td></tr>`)
    .join('');
  const html = `<!doctype html><html lang="${language}" dir="${dirFor(language)}"><head><meta charset="utf-8"><title>${escapeHtml(t('Receipt #{number}', { number: sale.receiptNumber }))}</title>
<style>body{color:#000;font-family:system-ui,sans-serif;font-size:13px;width:280px;margin:12px auto}h1{font-size:15px;margin:0 0 4px;color:${look.text}}
table{width:100%;border-collapse:collapse}td{padding:3px 0}.r{text-align:end}hr{border:0;border-top:1px dashed #000;margin:8px 0}
.t{font-weight:700;font-size:15px;color:${look.text}}</style></head><body>
${brandHeaderHtml(brand, look)}
<h1>${escapeHtml(t('Receipt #{number}', { number: sale.receiptNumber }))}</h1><div>${escapeHtml(formatDateTime(language, sale.createdAt))}</div><hr>
<table>${rows}</table><hr>
${sale.discount > 0 ? `<table><tr><td>${escapeHtml(t('Discount'))}</td><td class="r"><bdi dir="ltr">-${escapeHtml(money(sale.discount, language))}</bdi></td></tr></table>` : ''}
<table><tr class="t"><td>${escapeHtml(t('Total'))}</td><td class="r">${amount(sale.total)}</td></tr>
<tr><td>${escapeHtml(t('Paid by'))}</td><td class="r">${escapeHtml(PAYMENT_LABELS[sale.paymentMethod] ? t(PAYMENT_LABELS[sale.paymentMethod]) : sale.paymentMethod)}</td></tr></table>
${sale.memberName ? `<div>${escapeHtml(t('Member'))}: <bdi>${escapeHtml(sale.memberName)}</bdi></div>` : ''}
</body></html>`;
  printHtml(html, 'width=360,height=600');
}
