import { isObj, ptr } from '../util';

export interface Edge {
  /** Config address of the resource holding the reference. */
  from: string;
  /** Config address being referenced. */
  to: string;
  /** JSON pointer (into the plan) of the references array that proves the edge. */
  pointer: string;
  /** The reference string as written in the plan. */
  ref: string;
}

interface ModuleScope {
  prefix: string;
  /** variable name -> resource addresses (already absolute) the module call passes in. */
  vars: Record<string, { to: string; pointer: string; ref: string }[]>;
}

/** Strip instance keys: module.a["x"].aws_subnet.b[0] -> module.a.aws_subnet.b */
export function configAddress(address: string): string {
  return address.replace(/\[[^\]]*\]/g, '');
}

function collectRefs(node: unknown, pointer: string, out: { ref: string; pointer: string }[]): void {
  if (Array.isArray(node)) {
    node.forEach((v, i) => collectRefs(v, `${pointer}/${i}`, out));
  } else if (isObj(node)) {
    if (Array.isArray(node.references)) {
      for (const r of node.references) if (typeof r === 'string') out.push({ ref: r, pointer: `${pointer}/references` });
    }
    for (const [k, v] of Object.entries(node)) if (k !== 'references') collectRefs(v, pointer + ptr(k), out);
  }
}

/**
 * Build the dependency edges from the `configuration` block of a plan JSON.
 * References through module inputs (var.x) are followed into the parent scope;
 * references to module outputs are linked to every resource in that module (an over-approximation).
 */
export function buildEdges(plan: any): { edges: Edge[]; known: Set<string> } {
  const edges: Edge[] = [];
  const known = new Set<string>();
  const moduleResources: Record<string, string[]> = {};
  const root = plan?.configuration?.root_module;
  if (!isObj(root)) return { edges, known };

  // Pass 1: register every resource address so references can be validated.
  const walk1 = (mod: any, prefix: string) => {
    for (const r of mod.resources ?? []) {
      if (typeof r?.address !== 'string') continue;
      known.add(prefix + r.address);
      (moduleResources[prefix] ??= []).push(prefix + r.address);
    }
    for (const [name, call] of Object.entries<any>(mod.module_calls ?? {})) if (isObj(call?.module)) walk1(call.module, `${prefix}module.${name}.`);
  };
  walk1(root, '');

  const resolve = (ref: string, scope: ModuleScope, pointer: string): { to: string; pointer: string; ref: string }[] => {
    const seg = ref.split('.');
    if (seg[0] === 'var') return scope.vars[seg[1]] ?? [];
    if (seg[0] === 'module' && seg[1]) {
      const p = `${scope.prefix}module.${seg[1]}.`;
      return Object.entries(moduleResources)
        .filter(([k]) => k.startsWith(p))
        .flatMap(([, v]) => v)
        .map((to) => ({ to, pointer, ref }));
    }
    if (['local', 'each', 'count', 'path', 'terraform', 'self'].includes(seg[0])) return [];
    const local = seg[0] === 'data' ? seg.slice(0, 3).join('.') : seg.slice(0, 2).join('.');
    const to = scope.prefix + local;
    return known.has(to) ? [{ to, pointer, ref }] : [];
  };

  const walk2 = (mod: any, scope: ModuleScope, base: string) => {
    (mod.resources ?? []).forEach((r: any, i: number) => {
      if (typeof r?.address !== 'string') return;
      const from = scope.prefix + r.address;
      const refs: { ref: string; pointer: string }[] = [];
      const rp = `${base}/resources/${i}`;
      collectRefs(r.expressions, `${rp}/expressions`, refs);
      for (const k of ['count_expression', 'for_each_expression']) collectRefs(r[k], `${rp}/${k}`, refs);
      for (const d of r.depends_on ?? []) if (typeof d === 'string') refs.push({ ref: d, pointer: `${rp}/depends_on` });
      const seen = new Set<string>();
      for (const { ref, pointer } of refs)
        for (const t of resolve(ref, scope, pointer)) {
          if (t.to === from || seen.has(t.to)) continue;
          seen.add(t.to);
          edges.push({ from, to: t.to, pointer: t.pointer, ref: t.ref });
        }
    });
    Object.entries<any>(mod.module_calls ?? {}).forEach(([name, call]) => {
      if (!isObj(call?.module)) return;
      const vars: ModuleScope['vars'] = {};
      const cp = `${base}/module_calls${ptr(name)}`;
      for (const [v, expr] of Object.entries<any>(call.expressions ?? {})) {
        const refs: { ref: string; pointer: string }[] = [];
        collectRefs(expr, `${cp}/expressions${ptr(v)}`, refs);
        vars[v] = refs.flatMap(({ ref, pointer }) => resolve(ref, scope, pointer));
      }
      walk2(call.module, { prefix: `${scope.prefix}module.${name}.`, vars }, `${cp}/module`);
    });
  };
  walk2(root, { prefix: '', vars: {} }, '/configuration/root_module');
  return { edges, known };
}

/** Transitive dependents of `target`, each with the edge that pulled it in. */
export function dependentsOf(target: string, edges: Edge[]): Edge[] {
  const out: Edge[] = [];
  const seen = new Set<string>([target]);
  const queue = [target];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const e of edges) {
      if (e.to !== cur || seen.has(e.from)) continue;
      seen.add(e.from);
      out.push(e);
      queue.push(e.from);
    }
  }
  return out;
}
