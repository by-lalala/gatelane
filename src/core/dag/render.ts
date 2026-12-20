import type { DagInputCard, DagModel } from '../model/dag';

export interface RenderCardInfo {
  id: string;
  title: string;
  type: string;
  size: string;
  risk?: string;
}

export function maxParallelism(model: DagModel): number {
  return model.waves.reduce((m, w) => Math.max(m, w.cards.length), 0);
}

export function renderDagText(model: DagModel, cards: RenderCardInfo[], project: string): string {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const crit = new Set(model.criticalPath);
  const lines: string[] = [];
  lines.push(`DAG · ${project} (${cards.length} cards)`);
  lines.push('');
  for (const w of model.waves) {
    w.cards.forEach((id, i) => {
      const c = byId.get(id);
      const shared = model.sharedHits[id]?.length ? `  (shared: ${model.sharedHits[id].join(', ')})` : '';
      const title = (c?.title ?? '').slice(0, 34);
      const star = crit.has(id) ? '  ★ critical' : '';
      const prefix = i === 0 ? `Wave ${w.level}  ` : '        ';
      lines.push(`${prefix}${pad(id, 4)}${pad(c?.type ?? '', 12)}${pad(title, 12)}${shared}${star}`.replace(/ {2,}$/, ''));
    });
  }
  lines.push('');
  if (model.criticalPath.length) {
    lines.push(`Critical path: ${model.criticalPath.join(' → ')}  (weight ${model.criticalWeight})`);
  } else {
    lines.push('Critical path: —');
  }
  const groups = model.parallelGroups.map((g) => `{${g.join(', ')}}`).join(', ');
  lines.push(`Parallel groups: [${groups}]   → 最大并行度 ${maxParallelism(model)}`);
  const errors = model.issues.filter((i) => i.level === 'error');
  const warns = model.issues.filter((i) => i.level !== 'error');
  if (errors.length) {
    lines.push('');
    lines.push('Errors:');
    for (const e of errors) lines.push(`  - ${e.rule} ${e.message}`);
  }
  if (warns.length) {
    lines.push('');
    lines.push('Warnings:');
    for (const w of warns) lines.push(`  - ${w.rule} ${w.message}`);
  }
  return lines.join('\n');
}

function pad(s: string, n: number): string {
  // Account for CJK width roughly: 1 char = 1 unit here, keep simple and deterministic
  const width = s.length;
  return s + ' '.repeat(Math.max(0, n - width));
}

export function renderDagMarkdown(model: DagModel, cards: RenderCardInfo[], project: string): string {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const crit = new Set(model.criticalPath);
  const lines: string[] = [];
  lines.push(`# DAG · ${project}`);
  lines.push('');
  lines.push('| Wave | Card | Type | Title | Critical |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const w of model.waves) {
    for (const id of w.cards) {
      const c = byId.get(id);
      lines.push(`| ${w.level} | ${id} | ${c?.type ?? ''} | ${c?.title ?? ''} | ${crit.has(id) ? '★' : ''} |`);
    }
  }
  lines.push('');
  if (model.criticalPath.length) lines.push(`关键路径：${model.criticalPath.join(' → ')}（weight ${model.criticalWeight}）`);
  lines.push('');
  lines.push(`最大并行度：${maxParallelism(model)}`);
  lines.push('');
  lines.push('```mermaid');
  lines.push('graph LR');
  for (const c of cards) lines.push(`  ${c.id}["${c.id} ${(c.title ?? '').replace(/"/g, "'")}"]`);
  lines.push('```');
  return lines.join('\n');
}

export function renderDagMermaid(model: DagModel, cards: DagInputCard[]): string {
  const lines = ['graph LR'];
  for (const c of cards) lines.push(`  ${c.id}["${c.id}"]`);
  for (const c of cards) for (const d of c.dependsOn) lines.push(`  ${d} --> ${c.id}`);
  return lines.join('\n');
}

export function renderDagDot(model: DagModel, cards: DagInputCard[]): string {
  const lines = ['digraph G {', '  rankdir=LR;'];
  for (const c of cards) lines.push(`  "${c.id}";`);
  for (const c of cards) for (const d of c.dependsOn) lines.push(`  "${d}" -> "${c.id}";`);
  lines.push('}');
  return lines.join('\n');
}
