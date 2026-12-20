import { registry, finding, runRule, type Rule, type RuleFinding } from '../registry';
import type { DagConflict, DagInputCard, DagWave } from '../../model/dag';
import type { Config } from '../../config/schema';
import type { ContractRegistryEntry } from './registry';
import { globMatch } from '../../../adapters/fs/glob';

export interface DagRuleContext {
  cards: DagInputCard[];
  config: Config;
  levels: Record<string, number>;
  waves: DagWave[];
  conflicts: DagConflict[];
  sharedHits: Record<string, string[]>;
  cyclePath: string[];
  contractRegistry: ContractRegistryEntry[];
}

function cardOf(ctx: DagRuleContext, id: string): DagInputCard | undefined {
  return ctx.cards.find((c) => c.id === id);
}

export const dagRules: Rule<DagRuleContext>[] = [
  {
    id: 'D001',
    scope: 'dag',
    level: 'error',
    title: '无循环依赖',
    check(ctx): RuleFinding[] {
      if (!ctx.cyclePath.length) return [];
      return [
        finding('D001', 'error', `循环依赖: ${ctx.cyclePath.join(' → ')}`, {
          target: ctx.cyclePath[0],
          hint: '打破环：调整 depends_on，或把共享部分抽到契约卡/集成卡',
        }),
      ];
    },
  },
  {
    id: 'D002',
    scope: 'dag',
    level: 'error',
    title: '同层 write_scope 不冲突',
    check(ctx): RuleFinding[] {
      return ctx.conflicts.map((c) => {
        const level = ctx.levels[c.a] ?? '?';
        return finding('D002', 'error', `${c.a} 与 ${c.b} 在 Wave ${level} 冲突：${c.entries[0]} ↔ ${c.entries[1]}`, {
          target: c.a,
          hint: '给两卡加 depends_on 串行、收窄 write_scope，或把共享部分移到契约卡/集成卡',
        });
      });
    },
  },
  {
    id: 'D003',
    scope: 'dag',
    level: 'error',
    title: '共享文件不由同层多卡触碰',
    check(ctx): RuleFinding[] {
      const out: RuleFinding[] = [];
      for (const pattern of ctx.config.gate.shared_files) {
        const byWave = new Map<number, string[]>();
        for (const c of ctx.cards) {
          const hits = (ctx.sharedHits[c.id] ?? []).includes(pattern);
          if (!hits) continue;
          const lvl = ctx.levels[c.id] ?? 1;
          if (!byWave.has(lvl)) byWave.set(lvl, []);
          byWave.get(lvl)!.push(c.id);
        }
        for (const [lvl, ids] of byWave) {
          if (ids.length >= 2) {
            const sorted = [...ids].sort();
            out.push(
              finding('D003', 'error', `${pattern} 同时出现在 ${sorted.join('、')}（Wave ${lvl}）；请集中到集成卡`, {
                target: sorted[0],
                hint: '把共享文件从非集成卡的 write_scope 中移除，或在 depends_on 中错开',
              }),
            );
          }
        }
      }
      return out;
    },
  },
  {
    id: 'D004',
    scope: 'dag',
    level: 'warn',
    title: '依赖卡未被阻塞',
    check(ctx): RuleFinding[] {
      const out: RuleFinding[] = [];
      for (const c of ctx.cards) {
        for (const d of c.dependsOn) {
          const dep = cardOf(ctx, d);
          if (dep && (dep.status === 'blocked' || dep.status === 'rejected')) {
            out.push(
              finding('D004', 'warn', `${c.id} 依赖 ${d}，而 ${d} 处于 ${dep.status}，本层不可调度`, {
                target: c.id,
                hint: `先解除 ${d} 的阻塞或调整依赖`,
              }),
            );
          }
        }
      }
      return out;
    },
  },
  {
    id: 'D005',
    scope: 'dag',
    level: 'warn',
    title: '同层并行数不超过 WIP',
    check(ctx): RuleFinding[] {
      const out: RuleFinding[] = [];
      const limit = ctx.config.wip.in_progress;
      for (const w of ctx.waves) {
        if (w.cards.length > limit) {
          out.push(
            finding('D005', 'warn', `Wave ${w.level} 并行 ${w.cards.length} 张超过 WIP 上限 ${limit}，建议分两批派单`, {
              target: `Wave ${w.level}`,
              hint: '按关键路径优先分批派单，或提高 wip.in_progress',
            }),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'D006',
    scope: 'dag',
    level: 'warn',
    title: '受保护路径预警',
    check(ctx): RuleFinding[] {
      const out: RuleFinding[] = [];
      for (const c of ctx.cards) {
        for (const pattern of ctx.config.gate.protected_paths) {
          const hit = c.writeScope.find((e) => globMatch(pattern, e) || globMatch(e, pattern));
          if (hit) {
            out.push(
              finding('D006', 'warn', `${c.id} 的 write_scope 覆盖受保护路径 ${pattern}，需人工确认`, {
                target: c.id,
                hint: '确认确实需要该范围；否则收窄 write_scope',
              }),
            );
            break;
          }
        }
      }
      return out;
    },
  },
  {
    id: 'D007',
    scope: 'dag',
    level: 'warn',
    title: '同波粒度均衡',
    check(ctx): RuleFinding[] {
      const out: RuleFinding[] = [];
      const order: Record<string, number> = { S: 0, M: 1, L: 2 };
      for (const w of ctx.waves) {
        const cs = w.cards.map((id) => cardOf(ctx, id)).filter((x): x is DagInputCard => !!x);
        if (cs.length < 2) continue;
        const gaps = cs.map((c) => order[c.size] ?? 1);
        const gap = Math.max(...gaps) - Math.min(...gaps);
        if (gap > ctx.config.align.max_size_gap) {
          out.push(
            finding('D007', 'warn', `Wave ${w.level} 同层卡 size 档位差 ${gap} 超过上限 ${ctx.config.align.max_size_gap}：${cs.map((c) => `${c.id}(${c.size})`).join('、')}`, {
              target: `Wave ${w.level}`,
              hint: '拆大卡、给大卡加 depends_on 错峰或分批派单',
            }),
          );
        }
        const ests = cs.map((c) => c.estimatedFiles).filter((n): n is number => typeof n === 'number' && n > 0);
        if (ests.length >= 2) {
          const min = Math.min(...ests);
          const max = Math.max(...ests);
          if (min >= 2 && max / min > ctx.config.align.max_file_ratio) {
            out.push(
              finding('D007', 'warn', `Wave ${w.level} 同层 estimated_files 比值 ${max}/${min} 超过上限 ${ctx.config.align.max_file_ratio}`, {
                target: `Wave ${w.level}`,
                hint: '错峰或拆分文件数明显偏大的卡',
              }),
            );
          }
        }
      }
      return out;
    },
  },
  {
    id: 'D008',
    scope: 'dag',
    level: 'warn',
    title: '契约符号唯一',
    check(ctx): RuleFinding[] {
      const out: RuleFinding[] = [];
      const map = new Map<string, { owners: string[]; entries: ContractRegistryEntry[] }>();
      for (const e of ctx.contractRegistry) {
        const key = e.symbol.trim();
        if (!key) continue;
        if (!map.has(key)) map.set(key, { owners: [], entries: [] });
        const rec = map.get(key)!;
        rec.entries.push(e);
        for (const o of e.owners) if (!rec.owners.includes(o)) rec.owners.push(o);
      }
      for (const [symbol, rec] of map) {
        if (rec.owners.length > 1 || rec.entries.length > 1) {
          out.push(
            finding('D008', 'warn', `${rec.owners.join(' 与 ') || '多个卡'} 都登记了 ${symbol}：归一到唯一 owner 或合并卡`, {
              target: symbol,
              hint: '契约注册表中每个路由/导出符号/错误码/事件名只归属一张卡',
            }),
          );
        }
      }
      return out;
    },
  },
];

registry.registerAll(dagRules as Rule[]);

export function runDagRules(ctx: DagRuleContext): RuleFinding[] {
  const out: RuleFinding[] = [];
  for (const r of dagRules) out.push(...runRule(r, ctx));
  return out;
}
