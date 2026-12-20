import { registry, finding, runRule, type Rule, type RuleFinding } from '../registry';
import type { Card } from '../../model/card';
import { CARD_STATUSES, CARD_TYPES } from '../../model/card';
import type { Config } from '../../config/schema';
import { findVagueWord } from '../text';
import { matchAnyScope } from '../../../adapters/fs/glob';

export interface CardRuleContext {
  card: Card;
  config: Config;
  allCardIds: string[];
  specs: Record<string, { status: string; version: number }>;
  planText?: string | null;
  /** Existing bug ids in the workspace (used by C015 to verify `bug` links when provided). */
  bugIds?: string[];
}

export const IMPL_CARD_TYPES = ['feature', 'bugfix', 'refactor', 'integration'];

function parseCmdIndex(verify: string): number | null {
  const m = /^cmd:(\d+)$/.exec(verify.trim());
  return m ? Number(m[1]) : null;
}

export const cardRules: Rule<CardRuleContext>[] = [
  {
    id: 'C001',
    scope: 'card',
    level: 'error',
    title: '必填 frontmatter 字段齐全',
    check({ card }): RuleFinding[] {
      const out: RuleFinding[] = [];
      const d = card.rawData ?? {};
      const needStrings = ['id', 'title', 'type', 'status', 'risk', 'size'];
      for (const k of needStrings) {
        if (d[k] === undefined || d[k] === null || String(d[k]).trim() === '') {
          out.push(finding('C001', 'error', `缺少必填字段 ${k}`, { target: card.id, hint: `在 frontmatter 中补充 ${k}` }));
        }
      }
      if (d.type !== undefined && !CARD_TYPES.includes(d.type)) {
        out.push(finding('C001', 'error', `type 取值非法：${d.type}`, { target: card.id, hint: `可选值：${CARD_TYPES.join(' / ')}` }));
      }
      if (d.status !== undefined && !CARD_STATUSES.includes(d.status)) {
        out.push(finding('C001', 'error', `status 取值非法：${d.status}`, { target: card.id, hint: `可选值：${CARD_STATUSES.join(' / ')}` }));
      }
      if (d.risk !== undefined && !['low', 'medium', 'high'].includes(d.risk)) {
        out.push(finding('C001', 'error', `risk 取值非法：${d.risk}`, { target: card.id, hint: '可选值：low / medium / high' }));
      }
      if (d.size !== undefined && !['S', 'M', 'L'].includes(d.size)) {
        out.push(finding('C001', 'error', `size 取值非法：${d.size}`, { target: card.id, hint: '可选值：S / M / L' }));
      }
      if (d.acceptance === undefined || !Array.isArray(d.acceptance)) {
        out.push(finding('C001', 'error', '缺少必填字段 acceptance', { target: card.id, hint: '提供 1–7 条验收标准' }));
      }
      if (d.verify_commands === undefined || !Array.isArray(d.verify_commands)) {
        out.push(finding('C001', 'error', '缺少必填字段 verify_commands', { target: card.id, hint: '列出验证命令，无则写 []' }));
      }
      if (d.out_of_scope === undefined || !Array.isArray(d.out_of_scope)) {
        out.push(finding('C001', 'error', '缺少必填字段 out_of_scope', { target: card.id, hint: '至少写 1 条「不做」清单' }));
      }
      return out;
    },
  },
  {
    id: 'C002',
    scope: 'card',
    level: 'error',
    title: 'AC 数量在上限内',
    check({ card, config }): RuleFinding[] {
      const n = card.acceptance.length;
      const min = config.cards.min_ac;
      const max = config.cards.max_ac;
      if (n < min) {
        return [finding('C002', 'error', `验收标准 ${n} 条，少于下限 ${min}`, { target: card.id, hint: '补充可判定的验收标准' })];
      }
      if (n > max) {
        return [finding('C002', 'error', `验收标准 ${n} 条，超过上限 ${max}，请拆分任务卡`, { target: card.id, hint: '把大卡拆成多张可独立合并的卡' })];
      }
      return [];
    },
  },
  {
    id: 'C003',
    scope: 'card',
    level: 'error',
    title: 'AC 文本与验证引用合法',
    check({ card, config }): RuleFinding[] {
      const out: RuleFinding[] = [];
      const seen = new Set<string>();
      card.acceptance.forEach((ac, i) => {
        const label = ac.id || `AC${i + 1}`;
        if (!ac.text.trim()) {
          out.push(finding('C003', 'error', `${label} 的 text 为空`, { target: card.id, hint: '写出可判定的验收标准' }));
        }
        const vague = findVagueWord(ac.text, config.spec.vague_words);
        if (vague) {
          out.push(finding('C003', 'error', `${label} 含主观词「${vague}」，无法判定`, { target: card.id, hint: `改为可观察结果，去掉「${vague}」` }));
        }
        if (seen.has(ac.id)) {
          out.push(finding('C003', 'error', `AC 编号重复：${ac.id}`, { target: card.id, hint: '每条 AC 使用唯一编号' }));
        }
        seen.add(ac.id);
        const v = ac.verify.trim();
        if (v === 'manual') return;
        const idx = parseCmdIndex(v);
        if (idx === null) {
          out.push(finding('C003', 'error', `${label} 的 verify 值非法：${ac.verify}`, { target: card.id, hint: '只能是 cmd:<下标> 或 manual' }));
        } else if (idx >= card.verifyCommands.length) {
          out.push(finding('C003', 'error', `${label} 的 verify 值为 cmd:${idx}，超出 verify_commands 下标`, { target: card.id, hint: `可用下标 0–${Math.max(0, card.verifyCommands.length - 1)}` }));
        }
      });
      return out;
    },
  },
  {
    id: 'C004',
    scope: 'card',
    level: 'error',
    title: '不做清单非空',
    check({ card }): RuleFinding[] {
      if (card.outOfScope.length === 0) {
        return [finding('C004', 'error', '未写「不做」清单（out_of_scope）', { target: card.id, hint: '至少写 1 条明确不做的事项，防止范围蔓延' })];
      }
      return [];
    },
  },
  {
    id: 'C005',
    scope: 'card',
    level: 'error',
    title: '写入范围与验证命令非空',
    check({ card }): RuleFinding[] {
      if (!IMPL_CARD_TYPES.includes(card.type)) return [];
      const out: RuleFinding[] = [];
      if (card.writeScope.length === 0) {
        out.push(finding('C005', 'error', '缺少 write_scope（无法做范围门禁）', { target: card.id, hint: '列出允许修改的文件或目录 glob' }));
      }
      if (card.verifyCommands.length === 0) {
        out.push(finding('C005', 'error', '缺少 verify_commands（无法采集证据）', { target: card.id, hint: '至少给出 1 条可执行的验证命令' }));
      }
      return out;
    },
  },
  {
    id: 'C006',
    scope: 'card',
    level: 'error',
    title: '依赖存在且非自身',
    check({ card, allCardIds }): RuleFinding[] {
      const out: RuleFinding[] = [];
      for (const dep of card.dependsOn) {
        if (dep === card.id) {
          out.push(finding('C006', 'error', `依赖了自身 ${dep}`, { target: card.id, hint: '删除 depends_on 中的自身 ID' }));
        } else if (!allCardIds.includes(dep)) {
          out.push(finding('C006', 'error', `依赖 ${dep} 不存在`, { target: card.id, hint: '检查依赖卡 ID 或先创建该卡' }));
        }
      }
      return out;
    },
  },
  {
    id: 'C007',
    scope: 'card',
    level: 'error',
    title: '契约引用版本一致',
    check({ card, specs }): RuleFinding[] {
      const out: RuleFinding[] = [];
      for (const ref of card.contractRefs) {
        const spec = specs[ref.spec];
        if (!spec) {
          out.push(finding('C007', 'error', `契约引用 ${ref.spec}@v${ref.version} 指向的规格不存在`, { target: card.id, hint: '先创建并冻结该规格' }));
        } else if (spec.status !== 'frozen') {
          out.push(finding('C007', 'error', `契约引用 ${ref.spec}@v${ref.version} 的规格状态为 ${spec.status}（需 frozen）`, { target: card.id, hint: '先执行 spec approve 冻结规格' }));
        } else if (Number(ref.version) !== Number(spec.version)) {
          out.push(finding('C007', 'error', `引用 ${ref.spec}@v${ref.version}，但当前冻结版本为 v${spec.version}`, { target: card.id, hint: '执行 spec revise 后更新 contract_refs 版本并重新确认' }));
        }
      }
      return out;
    },
  },
  {
    id: 'C008',
    scope: 'card',
    level: 'error',
    title: 'bugfix 含复现与回归说明',
    check({ card }): RuleFinding[] {
      if (card.type !== 'bugfix') return [];
      const out: RuleFinding[] = [];
      if (!card.body.includes('复现步骤')) out.push(finding('C008', 'error', 'bugfix 卡缺少复现步骤', { target: card.id, hint: '在正文补充「## 复现步骤」' }));
      if (!card.body.includes('回归测试')) out.push(finding('C008', 'error', 'bugfix 卡缺少回归测试说明', { target: card.id, hint: '在正文补充「## 回归测试」' }));
      return out;
    },
  },
  {
    id: 'C009',
    scope: 'card',
    level: 'error',
    title: 'refactor 声明行为不变与测试保护',
    check({ card }): RuleFinding[] {
      if (card.type !== 'refactor') return [];
      const out: RuleFinding[] = [];
      if (!card.body.includes('行为不变')) out.push(finding('C009', 'error', '重构卡未声明行为不变', { target: card.id, hint: '在正文写明「行为不变」及边界' }));
      if (!card.body.includes('测试保护')) out.push(finding('C009', 'error', '重构卡缺少测试保护说明', { target: card.id, hint: '列出保护现有行为的测试' }));
      return out;
    },
  },
  {
    id: 'C010',
    scope: 'card',
    level: 'error',
    title: '高风险卡指定 reviewer',
    check({ card }): RuleFinding[] {
      if (card.risk === 'high' && !String(card.reviewer ?? '').trim()) {
        return [finding('C010', 'error', '高风险卡必须指定 reviewer', { target: card.id, hint: '在 frontmatter 填写 reviewer: <name>' })];
      }
      return [];
    },
  },
  {
    id: 'C011',
    scope: 'card',
    level: 'error',
    title: 'spike 卡不声明业务写入',
    check({ card }): RuleFinding[] {
      if (card.type !== 'spike') return [];
      const out: RuleFinding[] = [];
      if (card.writeScope.length > 0) {
        out.push(finding('C011', 'error', '探索卡不应声明业务写入范围', { target: card.id, hint: '清空 write_scope，把结论沉淀到文档或契约卡' }));
      }
      const deploy = card.verifyCommands.find((c) => /\b(deploy|publish|release)\b|git\s+push/i.test(c));
      if (deploy) {
        out.push(finding('C011', 'error', `探索卡不应包含部署类命令：${deploy}`, { target: card.id, hint: '移除部署/发布命令' }));
      }
      return out;
    },
  },
  {
    id: 'C012',
    scope: 'card',
    level: 'warn',
    title: '规模预警',
    check({ card, config }): RuleFinding[] {
      if (!IMPL_CARD_TYPES.includes(card.type)) return [];
      const out: RuleFinding[] = [];
      if (card.estimatedFiles !== undefined && card.estimatedFiles > config.cards.max_changed_files) {
        out.push(
          finding('C012', 'warn', `预计改动 ${card.estimatedFiles} 个文件，建议继续拆分`, {
            target: card.id,
            hint: `单卡建议不超过 ${config.cards.max_changed_files} 个文件`,
          }),
        );
      }
      if (card.size === 'L') {
        out.push(finding('C012', 'warn', 'size 为 L，建议评估能否拆成更小的垂直切片', { target: card.id, hint: '一卡一垂直切片，diff 约 300–500 行' }));
      }
      return out;
    },
  },
  {
    id: 'C013',
    scope: 'card',
    level: 'warn',
    title: '计划文件路径不越界',
    check({ card, planText, config }): RuleFinding[] {
      if (!planText) return [];
      const out: RuleFinding[] = [];
      const re = /(?:^|[\s`'"(（：:])((?:src|tests|docs|web|packages|scripts|examples|assets|app|lib)\/[A-Za-z0-9_./\-]+)/g;
      const seen = new Set<string>();
      let m: RegExpExecArray | null;
      while ((m = re.exec(planText))) {
        const p = m[1].replace(/[.,;)]+$/, '');
        if (seen.has(p)) continue;
        seen.add(p);
        if (p.includes('{') || p.endsWith('/')) continue;
        const inScope = matchAnyScope(card.writeScope, p);
        const implicit = (config.gate.allowed_extra ?? []).map((e) => e.replace('{id}', card.id));
        if (!inScope && !matchAnyScope(implicit, p)) {
          out.push(
            finding('C013', 'warn', `计划提到 ${p}，不在 write_scope`, {
              target: card.id,
              hint: '把该文件加入 write_scope，或调整计划只改范围内文件',
            }),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'C015',
    scope: 'card',
    level: 'error',
    title: 'bugfix 卡关联缺陷并包含根因',
    check({ card, bugIds }): RuleFinding[] {
      const out: RuleFinding[] = [];
      const bugId = String(card.bug ?? '').trim();
      if (bugId && card.type !== 'bugfix') {
        out.push(finding('C015', 'error', `只有 bugfix 卡可以设置 bug 字段（当前 type=${card.type}）`, { target: card.id, hint: '把 type 改为 bugfix，或移除 bug 字段' }));
      }
      if (bugId && String(card.requirement ?? '').trim()) {
        out.push(
          finding('C015', 'error', '一张卡不能同时设置 requirement 与 bug', {
            target: card.id,
            hint: '修复卡只保留 bug 关联；需求卡只保留 requirement 关联',
          }),
        );
      }
      if (card.type !== 'bugfix') return out;
      if (String(card.requirement ?? '').trim() && !bugId) {
        out.push(
          finding('C015', 'error', 'bugfix 卡不能仅关联 requirement，必须通过 bug 字段关联缺陷单', {
            target: card.id,
            hint: '在 frontmatter 设置 bug: bug-xxxx 并移除 requirement',
          }),
        );
      }
      if (!bugId) {
        out.push(finding('C015', 'error', 'bugfix 卡缺少 bug 关联（frontmatter bug 字段）', { target: card.id, hint: '填写 bug: bug-0001' }));
      } else {
        if (!/^bug-\d{4,}$/.test(bugId)) {
          out.push(finding('C015', 'error', `bug 字段格式非法：${bugId}`, { target: card.id, hint: '使用 bug-0001 形式（bug-<4位以上数字>）' }));
        } else if (bugIds && !bugIds.includes(bugId)) {
          out.push(finding('C015', 'error', `关联的缺陷不存在：${bugId}`, { target: card.id, hint: '确认缺陷 ID，或先创建对应缺陷单' }));
        }
      }
      if (!card.body.includes('根因')) {
        out.push(finding('C015', 'error', 'bugfix 卡正文缺少根因说明', { target: card.id, hint: '在正文补充「## 根因分析」' }));
      }
      if (!card.body.includes('回归测试')) {
        out.push(finding('C015', 'error', 'bugfix 卡正文缺少回归测试说明', { target: card.id, hint: '在正文补充「## 回归测试」' }));
      }
      return out;
    },
  },
  {
    id: 'C014',
    scope: 'card',
    level: 'warn',
    title: '粒度自洽',
    check({ card, config }): RuleFinding[] {
      const out: RuleFinding[] = [];
      if (card.size === 'S') {
        if (card.acceptance.length > 3) {
          out.push(finding('C014', 'warn', `size: S 却写了 ${card.acceptance.length} 条 AC，建议拆卡或调整 size`, { target: card.id, hint: 'size=S 时 AC ≤ 3' }));
        }
        if (card.writeScope.length > 3) {
          out.push(finding('C014', 'warn', `size: S 却声明了 ${card.writeScope.length} 条 write_scope，建议拆卡或调整 size`, { target: card.id, hint: 'size=S 时 write_scope 命中文件 ≤ 3' }));
        }
      }
      if (IMPL_CARD_TYPES.includes(card.type) && card.estimatedFiles !== undefined && card.estimatedFiles > config.cards.max_changed_files) {
        out.push(
          finding('C014', 'warn', `estimated_files ${card.estimatedFiles} 超过 cards.max_changed_files=${config.cards.max_changed_files}`, {
            target: card.id,
            hint: '拆卡或更新预估',
          }),
        );
      }
      return out;
    },
  },
];

registry.registerAll(cardRules as Rule[]);

export function runCardRules(card: Card, ctx: Omit<CardRuleContext, 'card'>): RuleFinding[] {
  const full: CardRuleContext = { card, ...ctx };
  const out: RuleFinding[] = [];
  for (const r of cardRules) out.push(...runRule(r, full));
  return out;
}

export function computePlanRequired(card: Pick<Card, 'type' | 'risk'>, config: Config): boolean {
  if (config.plan.mode === 'always') return true;
  if (config.plan.mode === 'never') return false;
  return card.type === 'contract' || card.risk === 'high';
}
