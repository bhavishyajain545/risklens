import type { Review } from './core/types';

export interface BriefOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const SYSTEM =
  'You help a senior engineer review an infrastructure change. You are given findings produced by a deterministic rule engine. ' +
  'Do not invent findings, resources or facts. Refer to findings only by their id. ' +
  'Reply with complete, valid JSON only: {"summary": string (max 90 words, plain prose, what matters most and why), ' +
  '"questions": [{"finding": "<id>", "question": "<one concrete question the author must answer before merge, max 25 words>"}] (max 5)}. ' +
  'Keep the whole reply concise.';

/**
 * Ask an OpenAI-compatible endpoint (default: Fireworks, model `auto` = Nexus Auto) for a short reviewer brief.
 * The model only sees rule output, never raw inputs, and anything that cites an unknown finding id is dropped.
 */
export async function addBrief(r: Review, o: BriefOptions): Promise<Review> {
  const base = (o.baseUrl ?? 'https://api.fireworks.ai/inference/v1').replace(/\/$/, '');
  const model = o.model ?? 'auto';
  const f = o.fetchImpl ?? fetch;
  const payload = {
    verdict: r.verdict, score: r.score, kind: r.kind, monthlyCostDelta: r.cost.monthlyDelta,
    findings: r.findings.map((x) => ({ id: x.id, severity: x.severity, category: x.category, resource: x.resource, title: x.title, detail: x.detail.slice(0, 600) })),
  };
  const res = await f(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({ model, temperature: 0.2, max_tokens: 2048, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(payload) }] }),
    signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
  });
  if (!res.ok) throw new Error(`model endpoint returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body: any = await res.json();
  const text: string = body?.choices?.[0]?.message?.content ?? '';
  const brief = parseBrief(text, new Set(r.findings.map((x) => x.id)));
  if (!brief) throw new Error('model reply was not usable (not JSON, or it cited findings that do not exist)');
  return { ...r, brief: { model: String(body?.model ?? model), ...brief } };
}

export function parseBrief(text: string, ids: Set<string>): { summary: string; questions: { finding: string; question: string }[] } | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  let doc: any;
  try {
    doc = JSON.parse(m[0]);
  } catch {
    return null;
  }
  if (typeof doc?.summary !== 'string' || !doc.summary.trim()) return null;
  // Reject a summary that mentions a finding id the engine did not produce.
  const cited = doc.summary.match(/\bF\d{2,}\b/g) ?? [];
  if (cited.some((id: string) => !ids.has(id))) return null;
  const questions = (Array.isArray(doc.questions) ? doc.questions : [])
    .filter((q: any) => q && typeof q.question === 'string' && ids.has(q.finding))
    .slice(0, 5)
    .map((q: any) => ({ finding: String(q.finding), question: q.question.trim().slice(0, 300) }));
  return { summary: doc.summary.trim().slice(0, 900), questions };
}
