import type { CustomSimulationRun, SimulationInputParams } from '../store/useView';

export interface SimJobResponse {
  runId: string;
  status: 'running' | 'completed' | 'failed';
  result?: CustomSimulationRun;
  error?: string;
}

/**
 * Submit a custom SimPy simulation job to `/api/simulate` and poll until completion.
 * Runs asynchronously on the backend Python simulation engine (`simulation/run_custom.py`).
 */
export async function runCustomSimulationJob(
  params: SimulationInputParams,
  onStatus?: (statusText: string) => void,
  signal?: AbortSignal,
): Promise<CustomSimulationRun> {
  onStatus?.('جارٍ إرسال الطلب إلى محرك المحاكاة SimPy...');
  const submitRes = await fetch('/api/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });

  if (!submitRes.ok) {
    const errText = await submitRes.text();
    throw new Error(`تعذّر الاتصال بخادم المحاكاة (${submitRes.status}): ${errText}`);
  }

  const submitted = (await submitRes.json()) as { runId: string; status: string };
  const runId = submitted.runId;
  onStatus?.(`جارٍ تشغيل مونت كارلو (${params.n_reps} تكرار × ${params.hours} ساعة) — المعرف ${runId}...`);

  const startedAt = Date.now();
  while (true) {
    if (signal?.aborted) {
      throw new Error('تم إلغاء المحاكاة');
    }
    await new Promise((r) => setTimeout(r, 350));

    const pollRes = await fetch(`/api/simulate/${encodeURIComponent(runId)}`, {
      cache: 'no-store',
      signal,
    });
    if (!pollRes.ok) {
      throw new Error(`فشل متابعة حالة المحاكاة ${runId} (HTTP ${pollRes.status})`);
    }
    const job = (await pollRes.json()) as SimJobResponse;
    if (job.status === 'completed' && job.result) {
      return job.result;
    }
    if (job.status === 'failed') {
      throw new Error(job.error || 'فشلت المحاكاة داخل محرك Python');
    }
    const sec = ((Date.now() - startedAt) / 1000).toFixed(1);
    onStatus?.(`جارٍ تنفيذ SimPy (${params.n_reps} تكرار) — ${sec} ثانية...`);
  }
}
