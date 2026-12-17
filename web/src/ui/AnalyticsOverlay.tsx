import React, { useMemo, useState } from 'react';
import type { LoadedDataset } from '../data/types';
import { METRICS } from '../data/metrics';
import { computeErlangC } from '../lib/erlang';
import { fmtInt, fmtNum, fmtPct, fmtSci } from '../lib/format';
import { useView } from '../store/useView';

interface AnalyticsOverlayProps {
  data: LoadedDataset;
}

type SensTab = 'pop' | 'break' | 'pump' | 'power';
type RightCardTab = 'validation' | 'limits';

function formatAssumptionValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (Array.isArray(val)) return val.join(' – ');
  if (typeof val === 'object') {
    return Object.entries(val as Record<string, unknown>)
      .map(([k, v]) => `${k}:${v}`)
      .join(' · ');
  }
  return String(val);
}

export const AnalyticsOverlay: React.FC<AnalyticsOverlayProps> = ({ data }) => {
  const customRun = useView((s) => s.customRun);
  const mc = customRun?.monte_carlo ?? data.results.monte_carlo;

  const [sensTab, setSensTab] = useState<SensTab>('pop');
  const [rightTab, setRightTab] = useState<RightCardTab>('validation');

  const activeCrews =
    customRun?.inputs.n_repair_crews ??
    (typeof data.results.assumptions.n_repair_crews === 'number'
      ? data.results.assumptions.n_repair_crews
      : 0);
  const repairMeanH =
    customRun?.inputs.break_repair_mean_h ??
    (typeof data.results.assumptions.break_repair_mean_h === 'number'
      ? data.results.assumptions.break_repair_mean_h
      : 0);

  const lambda = mc.breaks.mean / Math.max(1, mc.hours_per_rep);
  const mu = repairMeanH > 0 ? 1 / repairMeanH : 0;
  const erlang = useMemo(
    () => (activeCrews > 0 && mu > 0 ? computeErlangC(lambda, mu, activeCrews) : null),
    [lambda, mu, activeCrews],
  );

  const activeSensRows = useMemo(() => {
    if (sensTab === 'pop') return data.results.sensitivity_pop;
    if (sensTab === 'break') return data.results.sensitivity_break;
    if (sensTab === 'pump') return data.results.sensitivity_pump;
    return data.results.sensitivity_power ?? [];
  }, [sensTab, data.results]);

  const maxSensShort = Math.max(1, ...activeSensRows.map((r) => r.shortage_hours_mean));
  const powerRow = data.results.sensitivity_power?.[0];
  const baseSensRow = data.results.sensitivity_pop[0];
  const pFloor = data.design.params.criteria?.p_worst_customer_min_bar;

  const installedStorage = METRICS.storage_installed.compute(data);
  const balanceStorage = METRICS.storage_in_balance.compute(data);
  const assumptions = Object.entries(data.results.assumptions);

  return (
    <div className="pointer-events-none fixed inset-0 top-[3.25rem] z-20 flex justify-between gap-4 p-3 text-[#E6EDF3]">
      {/* العمود الأيمن: الحساسية وتحليل الأعطال */}
      <div className="pointer-events-auto flex w-[336px] 2xl:w-[388px] flex-col gap-2">
        <div
          data-src={`results.sensitivity_${sensTab}[]`}
          className="studio-card rounded-md p-3"
        >
          <div className="mb-1.5 flex items-center justify-between text-[0.76rem]">
            <span className="font-semibold text-[#8B949E]">
              اختبارات الحساسية (مرجع results.json)
            </span>
            <span dir="ltr" className="font-mono-num text-[#38BDF8]">
              {customRun ? customRun.run_id : `n=${mc.n_reps}`}
            </span>
          </div>
          <div className="mb-2 grid grid-cols-4 gap-1 rounded border border-[#262D3B] bg-[#0E1117] p-0.5 text-[0.76rem] font-medium">
            {(
              [
                { id: 'pop', label: 'السكان' },
                { id: 'break', label: 'الأعطال' },
                { id: 'pump', label: 'طلمبة N-1' },
                { id: 'power', label: 'الكهرباء' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSensTab(t.id)}
                className={`cursor-pointer rounded-sm py-1 transition ${
                  sensTab === t.id
                    ? 'bg-[#262D3B] font-semibold text-white'
                    : 'text-[#8B949E] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="space-y-2 text-xs">
            {activeSensRows.length === 0 ? (
              <div className="text-[0.84rem] text-[#8B949E]">
                لا توجد نتائج في <code dir="ltr" className="font-mono-num">sensitivity_{sensTab}</code>.
              </div>
            ) : (
              activeSensRows.map((row) => {
                const pct = Math.min(100, (row.shortage_hours_mean / maxSensShort) * 100);
                return (
                  <div key={row.label}>
                    <div className="mb-0.5 flex justify-between gap-2 text-[0.84rem]">
                      <span dir="ltr" className="font-mono-num truncate text-[#C9D1D9]" title={row.label}>
                        {row.label}
                      </span>
                      <span dir="ltr" className="font-mono-num shrink-0 font-semibold text-[#E6EDF3]">
                        {fmtNum(row.shortage_hours_mean, 1)} h/yr (n={row.n})
                      </span>
                    </div>
                    <div className="h-1.5 rounded-sm bg-[#1E232D]">
                      <div
                        className="h-full rounded-sm bg-[#0EA5E9]"
                        style={{ width: `${Math.max(3, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
          {sensTab === 'power' && powerRow && baseSensRow && (
            <div className="mt-2 rounded border border-amber-500/35 bg-amber-950/40 px-2 py-1 text-[0.76rem] text-amber-300">
              {powerRow.label}: {fmtNum(powerRow.shortage_hours_mean, 1)} h/yr مقابل{' '}
              {fmtNum(baseSensRow.shortage_hours_mean, 1)} h/yr الأساسي (n={powerRow.n}).
            </div>
          )}
        </div>

        <div
          data-src="results.attribution_paired[] & design.open_items[]"
          className="studio-card rounded-md p-3"
        >
          <div className="mb-1.5 text-xs font-semibold text-[#E6EDF3]">
            تأثير استبعاد الأعطال (Paired Runs)
          </div>
          <div className="space-y-1.5 text-[0.84rem]">
            {data.results.attribution_paired.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between rounded border border-[#262D3B] bg-[#151A23] px-2.5 py-1.5"
              >
                <div>
                  <div dir="ltr" className="text-right font-medium text-[#E6EDF3]">{row.label}</div>
                  <div dir="ltr" className="font-mono-num text-right text-[0.68rem] text-[#8B949E]">
                    -{row.reduced_years} / ={row.same_years} / +{row.increased_years} (n={row.n})
                  </div>
                </div>
                <span dir="ltr" className="font-mono-num font-semibold text-[#38BDF8]">
                  {fmtNum(row.diff_mean, 2)} ± {fmtNum(row.diff_se, 2)} h
                </span>
              </div>
            ))}
          </div>

          {data.design.open_items.length > 0 && (
            <div className="mt-2.5 border-t border-[#262D3B] pt-2">
              <div className="mb-1 text-[0.76rem] font-semibold text-[#8B949E]">
                ملاحظات التصميم ({data.design.open_items.length})
              </div>
              <ul className="space-y-1 text-[0.76rem] text-[#C9D1D9]">
                {data.design.open_items.map((item, idx) => (
                  <li key={idx} className="leading-snug">
                    • {item}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* العمود الأيسر: M/M/c والتحقق التحليلي */}
      <div className="pointer-events-auto flex w-[336px] 2xl:w-[388px] flex-col gap-2">
        {erlang && (
          <div
            data-src="Erlang C: lambda=breaks.mean/hours_per_rep, mu=1/break_repair_mean_h, c=n_repair_crews"
            className="studio-card rounded-md p-3"
          >
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#E6EDF3]">
                كفاءة فرق الصيانة (<span dir="ltr" className="font-mono-num">M/M/c · c={activeCrews}</span>)
              </span>
            </div>
            <div className="mb-2 grid grid-cols-3 gap-2 rounded border border-[#262D3B] bg-[#0B0E14] p-2 text-center">
              <div>
                <div dir="ltr" className="font-mono-num text-sm font-bold text-[#E6EDF3]">
                  {fmtPct(erlang.rho, 2)}
                </div>
                <div className="text-[0.68rem] text-[#8B949E]">الإشغال (ρ)</div>
              </div>
              <div>
                <div dir="ltr" className="font-mono-num text-sm font-bold text-[#38BDF8]">
                  {fmtSci(erlang.erlangC, 2)}
                </div>
                <div className="text-[0.68rem] text-[#8B949E]">احتمال الانتظار</div>
              </div>
              <div>
                <div dir="ltr" className="font-mono-num text-sm font-bold text-[#E6EDF3]">
                  {(erlang.wqHours * 60).toFixed(2)}m
                </div>
                <div className="text-[0.68rem] text-[#8B949E]">متوسط Wq</div>
              </div>
            </div>
            <div className="text-[0.84rem] text-[#8B949E]">
              معدل الكسور: <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">{fmtNum(mc.breaks.mean, 1)} /yr</strong> ·
              ساعات العمل:{' '}
              <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
                {fmtInt(mc.breaks.mean * repairMeanH)} crew-h/yr
              </strong>
            </div>
          </div>
        )}

        <div
          data-src="results.validation[] & results.assumptions"
          className="studio-card rounded-md p-3"
        >
          <div className="mb-2 grid grid-cols-2 gap-1 rounded border border-[#262D3B] bg-[#0E1117] p-0.5 text-[0.76rem] font-medium">
            <button
              type="button"
              onClick={() => setRightTab('validation')}
              className={`cursor-pointer rounded-sm py-1 transition ${
                rightTab === 'validation'
                  ? 'bg-[#262D3B] font-semibold text-white'
                  : 'text-[#8B949E] hover:text-white'
              }`}
            >
              التحقق التحليلي ({data.results.validation.length})
            </button>
            <button
              type="button"
              onClick={() => setRightTab('limits')}
              className={`cursor-pointer rounded-sm py-1 transition ${
                rightTab === 'limits'
                  ? 'bg-[#262D3B] font-semibold text-white'
                  : 'text-[#8B949E] hover:text-white'
              }`}
            >
              افتراضات النموذج ({assumptions.length})
            </button>
          </div>

          {rightTab === 'validation' ? (
            <>
              {pFloor !== undefined && (
                <div className="mb-2 text-[0.76rem] text-[#8B949E]">
                  حد الضغط الأدنى &lt; <span dir="ltr" className="font-mono-num">{pFloor} bar</span> · kph={data.design.params.kph} · بدون محاكاة EPANET/PDD.
                </div>
              )}
              <div className="panel-scroll max-h-52 overflow-y-auto pl-1">
                <table className="w-full border-collapse text-[0.76rem]">
                  <thead>
                    <tr className="border-b border-[#262D3B] text-right text-[#8B949E]">
                      <th className="py-1">المعامل</th>
                      <th className="py-1 text-left">Analytic</th>
                      <th className="py-1 text-left">SimPy</th>
                      <th className="py-1 text-left">Err%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E232D]">
                    {data.results.validation.map((r) => (
                      <tr key={r.sim_key} title={r.note}>
                        <td dir="ltr" className="font-mono-num py-1 pl-1 text-right font-medium text-[#E6EDF3]">
                          {r.sim_key}
                        </td>
                        <td dir="ltr" className="font-mono-num py-1 text-left text-[#8B949E]">
                          {r.unit === '-' ? r.analytic.toFixed(4) : fmtNum(r.analytic, 1)}
                        </td>
                        <td dir="ltr" className="font-mono-num py-1 text-left font-semibold text-[#38BDF8]">
                          {r.unit === '-' ? r.simulated.toFixed(4) : fmtNum(r.simulated, 1)}
                        </td>
                        <td dir="ltr" className="font-mono-num py-1 text-left text-[#8B949E]">
                          {fmtNum(r.pct_error, 2)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="panel-scroll max-h-56 space-y-2 overflow-y-auto pl-1 text-[0.76rem] text-[#C9D1D9]">
              <div className="rounded border border-[#262D3B] bg-[#151A23] p-2 leading-relaxed">
                نموذج توازن مائي ساعي في SimPy (<code dir="ltr" className="font-mono-num">model.py</code>) — لا يطبق حلّال EPANET/PDD، ومحبس PRV ثابت على منسوب التصميم، وسعة التوازن {fmtInt(balanceStorage)} m³ من أصل {fmtInt(installedStorage)} m³، وفترة الإحماء {data.results.monte_carlo.warmup_h}h.
              </div>
              <div className="divide-y divide-[#1E232D] rounded border border-[#262D3B] bg-[#151A23] px-2">
                {assumptions.map(([k, v]) => (
                  <div key={k} className="font-mono-num flex items-start justify-between gap-2 py-1">
                    <span dir="ltr" className="shrink-0 text-[#8B949E]">{k}</span>
                    <span dir="ltr" className="text-right font-semibold text-[#E6EDF3]">
                      {formatAssumptionValue(v)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
