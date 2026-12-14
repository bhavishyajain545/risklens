import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle, Check, ChevronDown, ClipboardCopy, Coins, Download, FileJson, FileUp, Flame, GitBranch, KeyRound, Globe2, Network, Play,
  ShieldAlert, ShieldCheck, Sparkles, Activity, X,
} from 'lucide-react';
import {
  VERDICT_LABEL, fmtUsd, renderMarkdown, review as runReview, short, verifyEvidence, VERSION,
  type Category, type Evidence, type Finding, type Review, type Severity,
} from '../../src/core/index';
import samplePlan from '../../examples/terraform/shop/plan.json?raw';
import sampleBefore from '../../examples/k8s/before.yaml?raw';
import sampleAfter from '../../examples/k8s/after.yaml?raw';

type Mode = 'terraform' | 'kubernetes';
interface Inputs { plan?: string; before?: string; after?: string }

const SEV: Record<Severity, { label: string; chip: string; bar: string; text: string }> = {
  critical: { label: 'Critical', chip: 'bg-red-500/15 text-red-300 ring-red-500/40', bar: 'bg-red-500', text: 'text-red-300' },
  high: { label: 'High', chip: 'bg-orange-500/15 text-orange-300 ring-orange-500/40', bar: 'bg-orange-500', text: 'text-orange-300' },
  medium: { label: 'Medium', chip: 'bg-amber-400/15 text-amber-200 ring-amber-400/40', bar: 'bg-amber-400', text: 'text-amber-200' },
  low: { label: 'Low', chip: 'bg-sky-400/15 text-sky-200 ring-sky-400/40', bar: 'bg-sky-400', text: 'text-sky-200' },
  info: { label: 'Info', chip: 'bg-slate-400/15 text-slate-300 ring-slate-400/30', bar: 'bg-slate-500', text: 'text-slate-300' },
};
const CAT: Record<Category, { label: string; icon: ReactNode }> = {
  irreversible: { label: 'Irreversible', icon: <Flame size={14} /> },
  iam: { label: 'IAM widening', icon: <KeyRound size={14} /> },
  exposure: { label: 'Exposure', icon: <Globe2 size={14} /> },
  'blast-radius': { label: 'Blast radius', icon: <Network size={14} /> },
  cost: { label: 'Cost', icon: <Coins size={14} /> },
  availability: { label: 'Availability', icon: <Activity size={14} /> },
};
const VERDICT_STYLE: Record<Review['verdict'], { ring: string; text: string; stroke: string; icon: ReactNode }> = {
  block: { ring: 'ring-red-500/50 bg-red-500/[0.07]', text: 'text-red-300', stroke: '#ef4444', icon: <ShieldAlert size={22} /> },
  'review-carefully': { ring: 'ring-orange-500/50 bg-orange-500/[0.07]', text: 'text-orange-300', stroke: '#f97316', icon: <AlertTriangle size={22} /> },
  review: { ring: 'ring-amber-400/50 bg-amber-400/[0.06]', text: 'text-amber-200', stroke: '#fbbf24', icon: <AlertTriangle size={22} /> },
  'low-risk': { ring: 'ring-emerald-500/50 bg-emerald-500/[0.07]', text: 'text-emerald-300', stroke: '#10b981', icon: <ShieldCheck size={22} /> },
};

function Gauge({ score, stroke }: { score: number; stroke: string }) {
  const r = 34, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 80 80" className="h-24 w-24 shrink-0" role="img" aria-label={`Risk score ${score} out of 100`}>
      <circle cx="40" cy="40" r={r} fill="none" stroke="#2a3145" strokeWidth="7" />
      <motion.circle
        cx="40" cy="40" r={r} fill="none" stroke={stroke} strokeWidth="7" strokeLinecap="round" transform="rotate(-90 40 40)"
        strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - score / 100) }} transition={{ duration: 0.9, ease: 'easeOut' }}
      />
      <text x="40" y="39" textAnchor="middle" className="fill-white font-semibold" fontSize="20" data-testid="score">{score}</text>
      <text x="40" y="52" textAnchor="middle" fill="#8b93a8" fontSize="8">risk / 100</text>
    </svg>
  );
}

/** Render `code` spans written with backticks in rule text. */
function Prose({ text }: { text: string }) {
  return <>{text.split('`').map((part, i) => (i % 2 ? <code key={i} className="rounded bg-ink-700/80 px-1 py-0.5 font-mono text-[0.85em] text-amber-100">{part}</code> : part))}</>;
}

function Context({ e, inputs }: { e: Evidence; inputs: Inputs }) {
  if (e.source !== 'plan' && e.line) {
    const lines = (inputs[e.source as 'before' | 'after'] ?? '').split('\n');
    const from = Math.max(0, e.line - 4), to = Math.min(lines.length, e.line + 3);
    return (
      <pre className="scroll-thin mt-2 overflow-x-auto rounded-md bg-ink-950 p-2 font-mono text-[11.5px] leading-5 text-slate-300" data-testid="evidence-context">
        {lines.slice(from, to).map((l, i) => {
          const n = from + i + 1;
          return (
            <div key={n} className={n === e.line ? 'bg-amber-400/15 text-amber-100' : ''}>
              <span className="mr-3 inline-block w-8 select-none text-right text-slate-600">{n}</span>
              {l || ' '}
            </div>
          );
        })}
      </pre>
    );
  }
  let pretty = e.value === undefined ? '(value hidden)' : typeof e.value === 'string' ? e.value : JSON.stringify(e.value, null, 2);
  if (typeof e.value === 'string' && /^\s*\{/.test(e.value)) {
    try { pretty = JSON.stringify(JSON.parse(e.value), null, 2); } catch { /* keep raw */ }
  }
  return <pre className="scroll-thin mt-2 max-h-64 overflow-auto rounded-md bg-ink-950 p-2 font-mono text-[11.5px] leading-5 text-slate-300" data-testid="evidence-context">{pretty}</pre>;
}

function EvidenceRow({ e, ok, inputs }: { e: Evidence; ok: boolean; inputs: Inputs }) {
  const [open, setOpen] = useState(false);
  const where = e.source === 'plan' ? 'plan' : `${e.source}${e.line ? `:${e.line}` : ''}`;
  return (
    <li className="rounded-md border border-ink-700/70 bg-ink-900/60" data-testid="evidence">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left hover:bg-ink-800/60">
        <span title={ok ? 'Re-resolved against the input: the pointer exists and holds this value' : 'This citation did not resolve'} data-testid={ok ? 'verified' : 'unverified'}
          className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/30 text-red-200'}`}>
          {ok ? <Check size={11} strokeWidth={3} /> : <X size={11} strokeWidth={3} />}
        </span>
        <span className="min-w-0 flex-1 font-mono text-[11.5px] leading-5">
          <span className="rounded bg-ink-700 px-1.5 py-0.5 text-slate-200">{where}</span>{' '}
          <span className="break-all text-slate-400">{e.pointer}</span>
          {e.value !== undefined && <span className="break-all text-amber-200"> = {short(e.value, 110)}</span>}
          {e.note && <span className="font-sans text-slate-500"> · {e.note}</span>}
        </span>
        <ChevronDown size={14} className={`mt-1 shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-2.5 pb-2"><Context e={e} inputs={inputs} /></div>}
    </li>
  );
}

function FindingCard({ f, inputs, bad, defaultOpen }: { f: Finding; inputs: Inputs; bad: Set<string>; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const s = SEV[f.severity];
  return (
    <motion.article layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
      className="relative overflow-hidden rounded-xl border border-ink-700 bg-ink-850" data-testid="finding" data-severity={f.severity} data-rule={f.ruleId}>
      <span className={`absolute inset-y-0 left-0 w-1 ${s.bar}`} aria-hidden />
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-start gap-3 py-3 pl-5 pr-4 text-left hover:bg-ink-800/50">
        <span className="mt-0.5 w-9 shrink-0 font-mono text-xs text-slate-500">{f.id}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ${s.chip}`}>{s.label}</span>
            <span className="inline-flex items-center gap-1 text-xs text-slate-400">{CAT[f.category].icon}{CAT[f.category].label}</span>
          </span>
          <span className="mt-1 block text-[15px] font-medium leading-snug text-slate-100">{f.title}</span>
          <span className="mt-0.5 block break-all font-mono text-xs text-slate-400">{f.resource}</span>
        </span>
        <ChevronDown size={18} className={`mt-1 shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-ink-700/70 py-3 pl-5 pr-4">
          <p className="text-sm leading-relaxed text-slate-300"><Prose text={f.detail} /></p>
          {f.remediation && (
            <p className="rounded-md border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2 text-sm text-emerald-100/90">
              <span className="font-semibold text-emerald-300">Suggested: </span><Prose text={f.remediation} />
            </p>
          )}
          <div>
            <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Evidence <span className="font-normal normal-case text-slate-600">· {f.evidence.length} citation{f.evidence.length === 1 ? '' : 's'} · rule {f.ruleId}</span>
            </div>
            <ul className="space-y-1.5">
              {f.evidence.map((e, i) => <EvidenceRow key={i} e={e} ok={!bad.has(`${f.id}|${e.pointer}`)} inputs={inputs} />)}
            </ul>
          </div>
        </div>
      )}
    </motion.article>
  );
}

function BlastGraph({ center, deps }: { center: string; deps: string[] }) {
  const shown = deps.slice(0, 10);
  const W = 520, H = 250, cx = W / 2, cy = H / 2;
  const tail = (s: string) => (s.length > 30 ? '…' + s.slice(-29) : s);
  return (
    <figure className="rounded-xl border border-ink-700 bg-ink-850 p-3" data-testid="blast-graph">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${center} and ${deps.length} dependents`}>
        {shown.map((d, i) => {
          const a = (i / shown.length) * 2 * Math.PI - Math.PI / 2;
          const x = cx + Math.cos(a) * 185, y = cy + Math.sin(a) * 92;
          return (
            <g key={d}>
              <motion.line x1={cx} y1={cy} x2={x} y2={y} stroke="#f59e0b" strokeOpacity="0.45" strokeWidth="1.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, delay: i * 0.05 }} />
              <circle cx={x} cy={y} r="5" fill="#1b2030" stroke="#f59e0b" strokeWidth="1.5" />
              <text x={x} y={y + (Math.sin(a) >= 0 ? 17 : -10)} textAnchor="middle" fontSize="10" fill="#cbd2e1" fontFamily="var(--font-mono)">{tail(d)}</text>
            </g>
          );
        })}
        <circle cx={cx} cy={cy} r="11" fill="#f59e0b" />
        <circle cx={cx} cy={cy} r="18" fill="none" stroke="#f59e0b" strokeOpacity="0.35" />
        <text x={cx} y={cy + 34} textAnchor="middle" fontSize="11" fill="#fff" fontWeight="600" fontFamily="var(--font-mono)">{tail(center)}</text>
      </svg>
      <figcaption className="mt-1 text-center text-xs text-slate-400">
        {deps.length} dependent{deps.length === 1 ? '' : 's'}{deps.length > shown.length ? ` (showing ${shown.length})` : ''}
      </figcaption>
    </figure>
  );
}

function SourceBox({ label, value, onChange, testid, accept, placeholder }: { label: string; value: string; onChange: (v: string) => void; testid: string; accept: string; placeholder: string }) {
  const file = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const load = async (f?: File | null) => { if (f) onChange(await f.text()); };
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="mb-1.5 flex items-center justify-between">
        <label htmlFor={testid} className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</label>
        <span className="flex items-center gap-3 text-xs text-slate-500">
          {value && <span>{value.length.toLocaleString()} chars</span>}
          <button type="button" onClick={() => file.current?.click()} className="inline-flex items-center gap-1 text-slate-300 hover:text-white"><FileUp size={13} /> Open file</button>
          <input ref={file} type="file" accept={accept} className="hidden" data-testid={`${testid}-file`} onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
        </span>
      </div>
      <textarea id={testid} data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} placeholder={placeholder}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void load(e.dataTransfer.files?.[0]); }}
        className={`scroll-thin h-44 w-full resize-y rounded-lg border bg-ink-900 p-3 font-mono text-xs leading-5 text-slate-200 placeholder:text-slate-600 ${drag ? 'border-amber-400' : 'border-ink-700'}`} />
    </div>
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>('terraform');
  const [plan, setPlan] = useState('');
  const [before, setBefore] = useState('');
  const [after, setAfter] = useState('');
  const [result, setResult] = useState<{ review: Review; inputs: Inputs } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sevFilter, setSevFilter] = useState<Severity | 'all'>('all');
  const [catFilter, setCatFilter] = useState<Category | 'all'>('all');
  const [copied, setCopied] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);

  const run = (m: Mode, p: string, b: string, a: string) => {
    setError(null);
    setSevFilter('all');
    setCatFilter('all');
    try {
      if (m === 'terraform' && !p.trim()) throw new Error('Paste the output of `terraform show -json tfplan`, open a file, or load the example.');
      if (m === 'kubernetes' && !b.trim() && !a.trim()) throw new Error('Paste the manifests before and after the change, or load the example.');
      const inputs: Inputs = m === 'terraform' ? { plan: p } : { before: b, after: a };
      const review = runReview(m === 'terraform' ? { kind: 'terraform', plan: p } : { kind: 'kubernetes', before: b, after: a });
      setResult({ review, inputs });
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (e) {
      setResult(null);
      setError((e as Error).message);
    }
  };
  const loadExample = () => {
    if (mode === 'terraform') { setPlan(samplePlan); run('terraform', samplePlan, '', ''); }
    else { setBefore(sampleBefore); setAfter(sampleAfter); run('kubernetes', '', sampleBefore, sampleAfter); }
  };

  const r = result?.review;
  const problems = useMemo(() => (result ? verifyEvidence(result.review, result.inputs) : []), [result]);
  const bad = useMemo(() => new Set(problems.map((p) => `${p.finding}|${p.pointer}`)), [problems]);
  const totalCitations = r ? r.findings.reduce((s, f) => s + f.evidence.length, 0) + r.cost.items.reduce((s, c) => s + c.evidence.length, 0) : 0;
  const shown = r ? r.findings.filter((f) => (sevFilter === 'all' || f.severity === sevFilter) && (catFilter === 'all' || f.category === catFilter)) : [];
  const cats = r ? ([...new Set(r.findings.map((f) => f.category))] as Category[]) : [];
  const vs = r ? VERDICT_STYLE[r.verdict] : null;

  const download = (name: string, text: string, type: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(1200px_500px_at_50%_-200px,#f59e0b14,transparent)]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 pt-6">
        <div className="flex items-center gap-2.5">
          <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden><circle cx="16" cy="16" r="13" fill="none" stroke="#f59e0b" strokeWidth="3" /><circle cx="16" cy="16" r="5" fill="#f59e0b" /></svg>
          <span className="text-lg font-semibold tracking-tight">RiskLens</span>
          <span className="rounded-full bg-ink-800 px-2 py-0.5 font-mono text-[11px] text-slate-400">v{VERSION}</span>
        </div>
        <a href="https://github.com/bhavishyajain545/risklens" className="inline-flex items-center gap-1.5 text-sm text-slate-300 hover:text-white"><GitBranch size={15} /> Source and CLI</a>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-24">
        <section className="pb-7 pt-10">
          <h1 className="max-w-3xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            What could this change break? <span className="text-amber-400">Ranked, with the evidence.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-slate-400">
            Give RiskLens a Terraform plan or a Kubernetes manifest diff. It ranks what is irreversible, what widens access, what is exposed, what else gets hit, and what it costs.
            Every finding cites the exact place in your input, and each citation is re-checked before it is shown. It runs entirely in this tab; nothing is uploaded.
          </p>
        </section>

        <section className="rounded-2xl border border-ink-700 bg-ink-850/80 p-4 sm:p-5" aria-label="Input">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Input type" className="inline-flex rounded-lg bg-ink-900 p-1 ring-1 ring-ink-700">
              {(['terraform', 'kubernetes'] as Mode[]).map((m) => (
                <button key={m} role="tab" aria-selected={mode === m} data-testid={`tab-${m}`} onClick={() => { setMode(m); setError(null); }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${mode === m ? 'bg-amber-400 text-ink-950' : 'text-slate-300 hover:text-white'}`}>
                  {m === 'terraform' ? <FileJson size={15} /> : <Network size={15} />}{m === 'terraform' ? 'Terraform plan' : 'Kubernetes diff'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={loadExample} data-testid="load-example" className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-200 ring-1 ring-ink-600 hover:bg-ink-800">
                <Sparkles size={15} /> Try the example
              </button>
              <button type="button" onClick={() => run(mode, plan, before, after)} data-testid="review" className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-ink-950 hover:bg-amber-300">
                <Play size={15} /> Review
              </button>
            </div>
          </div>
          {mode === 'terraform' ? (
            <SourceBox label="Plan JSON" value={plan} onChange={setPlan} testid="plan-input" accept=".json,application/json" placeholder={'terraform plan -out=tfplan\nterraform show -json tfplan > plan.json\n\nPaste plan.json here, drop the file, or try the example.'} />
          ) : (
            <div className="flex flex-col gap-4 md:flex-row">
              <SourceBox label="Before (current manifests)" value={before} onChange={setBefore} testid="before-input" accept=".yaml,.yml,text/yaml" placeholder={'git show main:k8s/app.yaml\n\nor: kubectl get -f k8s/ -o yaml'} />
              <SourceBox label="After (proposed manifests)" value={after} onChange={setAfter} testid="after-input" accept=".yaml,.yml,text/yaml" placeholder={'The manifests on your branch,\nor the output of helm template / kustomize build.'} />
            </div>
          )}
          {error && <p role="alert" data-testid="error" className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</p>}
        </section>

        <div ref={resultRef} className="scroll-mt-4">
          {r && vs && result && (
            <section className="mt-8 space-y-6" aria-label="Review" data-testid="result">
              <div className={`flex flex-col gap-5 rounded-2xl p-5 ring-1 sm:flex-row sm:items-center ${vs.ring}`}>
                <Gauge score={r.score} stroke={vs.stroke} />
                <div className="min-w-0 flex-1">
                  <div className={`flex items-center gap-2 text-xl font-semibold ${vs.text}`} data-testid="verdict">{vs.icon}{VERDICT_LABEL[r.verdict]}</div>
                  <p className="mt-1 text-sm text-slate-300" data-testid="actions">
                    {r.kind === 'terraform' ? 'Terraform plan' : 'Kubernetes diff'}: {r.actions.create} create · {r.actions.update} update · {r.actions.replace} replace · {r.actions.delete} delete
                    {r.actions['no-op'] ? ` · ${r.actions['no-op']} unchanged` : ''}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {(['critical', 'high', 'medium', 'low', 'info'] as Severity[]).filter((s) => r.counts[s] > 0).map((s) => (
                      <button key={s} type="button" data-testid={`sev-${s}`} aria-pressed={sevFilter === s} onClick={() => setSevFilter(sevFilter === s ? 'all' : s)}
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 transition ${SEV[s].chip} ${sevFilter === s ? 'ring-2 brightness-125' : 'opacity-90 hover:opacity-100'}`}>
                        {r.counts[s]} {SEV[s].label.toLowerCase()}
                      </button>
                    ))}
                    {r.cost.items.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-ink-800 px-2.5 py-1 text-xs font-semibold text-slate-200 ring-1 ring-ink-600" data-testid="cost-chip">
                        <Coins size={13} /> {fmtUsd(r.cost.monthlyDelta)}/mo est.
                      </span>
                    )}
                    <span data-testid="verify-badge" className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${problems.length ? 'bg-red-500/15 text-red-200 ring-red-500/40' : 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30'}`}>
                      {problems.length ? <X size={13} /> : <Check size={13} />} {totalCitations - problems.length}/{totalCitations} citations verified
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2 sm:flex-col">
                  <button type="button" data-testid="copy-md" onClick={async () => { await navigator.clipboard.writeText(renderMarkdown(r)); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-slate-200 ring-1 ring-ink-600 hover:bg-ink-800">
                    {copied ? <Check size={15} /> : <ClipboardCopy size={15} />} {copied ? 'Copied' : 'Copy as PR comment'}
                  </button>
                  <button type="button" data-testid="download-json" onClick={() => download('risklens-review.json', JSON.stringify(r, null, 2), 'application/json')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-slate-200 ring-1 ring-ink-600 hover:bg-ink-800">
                    <Download size={15} /> Download JSON
                  </button>
                </div>
              </div>

              {r.findings.length === 0 ? (
                <p className="rounded-xl border border-ink-700 bg-ink-850 p-5 text-sm text-slate-300" data-testid="empty">
                  None of the built-in rules matched this change. That is not proof it is safe: RiskLens only knows the patterns listed in the README.
                </p>
              ) : (
                <div>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <h2 className="mr-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Findings <span data-testid="shown-count" className="font-normal normal-case text-slate-500">({shown.length} of {r.findings.length})</span></h2>
                    {cats.map((c) => (
                      <button key={c} type="button" data-testid={`cat-${c}`} aria-pressed={catFilter === c} onClick={() => setCatFilter(catFilter === c ? 'all' : c)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ring-1 transition ${catFilter === c ? 'bg-amber-400 text-ink-950 ring-amber-400' : 'text-slate-300 ring-ink-600 hover:bg-ink-800'}`}>
                        {CAT[c].icon}{CAT[c].label}
                      </button>
                    ))}
                    {(sevFilter !== 'all' || catFilter !== 'all') && (
                      <button type="button" data-testid="clear-filters" onClick={() => { setSevFilter('all'); setCatFilter('all'); }} className="text-xs text-slate-400 underline hover:text-white">clear filters</button>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    <AnimatePresence initial={false}>
                      {shown.map((f, i) => <FindingCard key={f.id} f={f} inputs={result.inputs} bad={bad} defaultOpen={i === 0 && sevFilter === 'all' && catFilter === 'all'} />)}
                    </AnimatePresence>
                  </div>
                </div>
              )}

              {Object.keys(r.dependents).length > 0 && (
                <div>
                  <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Blast radius</h2>
                  <div className="grid gap-3 md:grid-cols-2">
                    {Object.entries(r.dependents).map(([k, deps]) => <BlastGraph key={k} center={k} deps={deps} />)}
                  </div>
                </div>
              )}

              {r.cost.items.length > 0 && (
                <div>
                  <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">Cost estimate</h2>
                  <div className="scroll-thin overflow-x-auto rounded-xl border border-ink-700 bg-ink-850">
                    <table className="w-full text-sm" data-testid="cost-table">
                      <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                        <tr><th className="px-4 py-2.5 font-medium">Resource</th><th className="px-4 py-2.5 font-medium">Change</th><th className="px-4 py-2.5 text-right font-medium">Before</th><th className="px-4 py-2.5 text-right font-medium">After</th><th className="px-4 py-2.5 text-right font-medium">Delta / month</th></tr>
                      </thead>
                      <tbody>
                        {r.cost.items.map((c) => {
                          const d = c.afterMonthly - c.beforeMonthly;
                          return (
                            <tr key={c.resource} className="border-t border-ink-700/70">
                              <td className="px-4 py-2 font-mono text-xs text-slate-300">{c.resource}</td>
                              <td className="px-4 py-2 text-slate-300">{c.description}</td>
                              <td className="px-4 py-2 text-right tabular-nums text-slate-400">${c.beforeMonthly.toFixed(2)}</td>
                              <td className="px-4 py-2 text-right tabular-nums text-slate-400">${c.afterMonthly.toFixed(2)}</td>
                              <td className={`px-4 py-2 text-right font-medium tabular-nums ${d > 0 ? 'text-orange-300' : 'text-emerald-300'}`}>{fmtUsd(d)}</td>
                            </tr>
                          );
                        })}
                        <tr className="border-t border-ink-600 bg-ink-800/50">
                          <td className="px-4 py-2.5 font-semibold" colSpan={4}>Total</td>
                          <td className="px-4 py-2.5 text-right font-semibold tabular-nums" data-testid="cost-total">{fmtUsd(r.cost.monthlyDelta)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-500">{r.cost.assumptions}</p>
                </div>
              )}

              {r.notes.length > 0 && (
                <ul className="space-y-1 text-xs text-slate-400" data-testid="notes">
                  {r.notes.map((n) => <li key={n}>Note: {n}</li>)}
                </ul>
              )}
            </section>
          )}
        </div>

        {!r && (
          <section className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="What RiskLens checks">
            {(Object.keys(CAT) as Category[]).filter((c) => c !== 'availability').map((c) => (
              <div key={c} className="rounded-xl border border-ink-700 bg-ink-850/70 p-4">
                <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-amber-300">{CAT[c].icon}{CAT[c].label}</div>
                <p className="text-xs leading-relaxed text-slate-400">
                  {c === 'irreversible' && 'Databases, buckets, keys, volumes, namespaces and CRDs that get destroyed or silently replaced; guards switched off.'}
                  {c === 'iam' && 'New wildcard actions, admin policies, public principals, cluster-admin bindings. Compared against what was allowed before.'}
                  {c === 'exposure' && 'Ports opened to 0.0.0.0/0, public databases and buckets, privileged pods, host mounts, new load balancers.'}
                  {c === 'blast-radius' && 'Who depends on the thing being replaced or removed, taken from the plan’s own reference graph.'}
                  {c === 'cost' && 'An order-of-magnitude monthly delta from instance sizes and resource requests, with the assumptions stated.'}
                </p>
              </div>
            ))}
          </section>
        )}
      </main>

      <footer className="border-t border-ink-800 py-6 text-center text-xs text-slate-500">
        RiskLens is a rule engine, not an oracle: no finding does not mean no risk. MIT licensed.
      </footer>
    </div>
  );
}
