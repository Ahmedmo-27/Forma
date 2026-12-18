import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import { usePrintBrand } from '../../hooks/usePrintBrand';
import { printLook } from '../../lib/printBrand';
import { snapshotName } from '../../lib/workoutPlan';
import { foodName, dayTypeTotals, round1, NUTRIENTS } from '../../lib/nutritionPlan';
import { goalLabels as workoutGoals, setSummary, setTypeLabels, weekdayShortLabels } from './workout/workoutLabels';
import { goalLabels as nutritionGoals, nutrientLabels } from './nutrition/labels';

/**
 * A clean printout of a plan: what the coach hands the member on paper. Rendered into <body> and hidden on
 * screen; index.css shows only this when printing (printPage), in color or black and white. Prints the content the coach is editing.
 */

const dateText = (v) => (v ? String(v).slice(0, 10) : null);

export function Header({ title, member, plan, goal }) {
  const { t } = useI18n();
  const { name: gym, logoUrl, palette } = usePrintBrand();
  const [logoFailed, setLogoFailed] = useState(false);
  const start = dateText(plan.startDate);
  const end = dateText(plan.endDate);
  return (
    <header className="print-header">
      <div className="print-gym">
        {logoUrl && !logoFailed && <img src={logoUrl} alt="" onError={() => setLogoFailed(true)} />}
        <strong dir="auto">{gym}</strong>
      </div>
      <div className="print-stripes">
        {palette.map((hex, i) => <i key={hex} style={{ flex: i === 0 ? 6 : 1, background: hex }} />)}
      </div>
      <h1>{title}</h1>
      <div className="print-meta">
        {member?.name && <span>{t('Member')}: <strong>{member.name}</strong></span>}
        {goal && <span>{t('Goal')}: {goal}</span>}
        {(start || end) && <span>{t('Dates')}: {[start, end].filter(Boolean).join(' → ')}</span>}
        {plan.version ? <span>{t('Version {version}', { version: plan.version })}</span> : null}
      </div>
      {plan.notes && <p className="print-notes">{plan.notes}</p>}
    </header>
  );
}

function WorkoutPrint({ plan, member, content }) {
  const { t, lang } = useI18n();
  const types = setTypeLabels(t);
  const weekdays = weekdayShortLabels(t);
  return (
    <>
      <Header title={plan.title || t('Workout plan')} member={member} plan={plan} goal={workoutGoals(t)[content.goal]} />
      {(content.days || []).map((day) => (
        <section key={day.key} className="print-block">
          <h2>
            {day.name}
            {(day.weekdays || []).length > 0 && <span className="print-sub"> · {day.weekdays.map((w) => weekdays[w]).join('، ')}</span>}
          </h2>
          {day.notes && <p className="print-notes">{day.notes}</p>}
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>{t('Exercise')}</th>
                <th>{t('Sets')}</th>
                <th>{t('Rest')}</th>
                <th>{t('Notes')}</th>
              </tr>
            </thead>
            <tbody>
              {(day.exercises || []).map((ex, i) => (
                <tr key={ex.id || `${ex.exerciseId}-${i}`}>
                  <td>{i + 1}{ex.supersetGroup ? ` ${ex.supersetGroup}` : ''}</td>
                  <td>
                    <strong>{snapshotName(ex, lang)}</strong>
                    {ex.equipmentLabel ? <div className="print-sub">{ex.equipmentLabel}</div> : null}
                  </td>
                  <td>
                    {(ex.sets || []).map((s, k) => (
                      <div key={k}>{k + 1}. {setSummary(s, ex.trackingType, t, types)}</div>
                    ))}
                  </td>
                  <td>{ex.restSec ? t('{n} sec', { n: ex.restSec }) : '—'}{ex.tempo ? <div className="print-sub">{t('Tempo')} {ex.tempo}</div> : null}</td>
                  <td>{ex.notes || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

function amountText(item, t) {
  const unit = !item.unitLabel || item.unitLabel === 'g' ? t('g') : item.unitLabel;
  const qty = `${round1(item.quantity)} ${unit}`;
  return unit === t('g') ? qty : `${qty} (${round1(item.grams)} ${t('g')})`;
}

function NutritionPrint({ plan, member, content }) {
  const { t, lang } = useI18n();
  const labels = nutrientLabels(t);
  return (
    <>
      <Header title={plan.title || t('Nutrition plan')} member={member} plan={plan} goal={nutritionGoals(t)[content.goal]} />
      {(content.dayTypes || []).map((dayType) => {
        const { totals, targets } = dayTypeTotals(content, dayType);
        return (
          <section key={dayType.key} className="print-block">
            <h2>{dayType.name}</h2>
            <div className="print-targets">
              {NUTRIENTS.map((k) => (
                <span key={k}>{labels[k]}: <strong>{round1(totals[k])}</strong>{targets[k] ? ` / ${round1(targets[k])}` : ''}</span>
              ))}
            </div>
            {(dayType.meals || []).map((meal, m) => (
              <div key={meal._id || m} className="print-meal">
                <h3>{meal.time ? `${meal.time} · ` : ''}{meal.name}</h3>
                <table>
                  <thead>
                    <tr>
                      <th>{t('Food')}</th>
                      <th>{t('Amount')}</th>
                      <th>{labels.kcal}</th>
                      <th>{labels.proteinG}</th>
                      <th>{labels.carbsG}</th>
                      <th>{labels.fatG}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(meal.items || []).map((item, i) => (
                      <tr key={item._id || i}>
                        <td>
                          {foodName(item.nameSnapshot, lang)}
                          {(item.alternatives || []).length > 0 && (
                            <div className="print-sub">
                              {t('Or')}: {item.alternatives.map((a) => `${foodName(a.nameSnapshot, lang)} ${amountText(a, t)}`).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td>{amountText(item, t)}</td>
                        <td>{round1(item.kcal || 0)}</td>
                        <td>{round1(item.proteinG || 0)}</td>
                        <td>{round1(item.carbsG || 0)}</td>
                        <td>{round1(item.fatG || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {meal.notes && <p className="print-notes">{meal.notes}</p>}
              </div>
            ))}
          </section>
        );
      })}
    </>
  );
}

export default function PlanPrintView({ kind, plan, member, content }) {
  const { dir } = useI18n();
  const look = printLook(usePrintBrand(), true);
  if (!plan || !content) return null;
  return createPortal(
    <div className="print-root" dir={dir} aria-hidden="true" style={{ '--print-brand': look.text, '--print-tint': look.tint }}>
      {kind === 'workout'
        ? <WorkoutPrint plan={plan} member={member} content={content} />
        : <NutritionPrint plan={plan} member={member} content={content} />}
    </div>,
    document.body,
  );
}
