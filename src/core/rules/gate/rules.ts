import { registry, finding, runRule, type Rule, type RuleFinding } from '../registry';
import type { Card } from '../../model/card';
import type { ManualEvidence, VerifyEvidence } from '../../model/evidence';
import type { GateLevel } from '../../model/gate';
import type { Config } from '../../config/schema';
import type { DiffFile } from '../../gate/diff';
import { countTestCases } from '../../gate/diff';
import { matchAnyScope, globMatch } from '../../../adapters/fs/glob';
import type { ContractRegistryEntry } from '../dag/registry';

export interface GateRuleContext {
  config: Config;
  card: Card;
  head: string;
  base: string;
  files: DiffFile[];
  contractRegistry: ContractRegistryEntry[];
  evidence: VerifyEvidence | null;
  manual: ManualEvidence | null;
  specs: Record<string, { status: string; version: number }>;
  skipVerifyCheck: boolean;
  contractCardScopes: string[];
}

export interface GateRuleDraft {
  message: string;
  target?: string;
  hint?: string;
  levelOverride?: GateLevel;
}

export interface GateRuleDef {
  id: string;
  key: string;
  defaultLevel: GateLevel;
  title: string;
  run(ctx: GateRuleContext): GateRuleDraft[];
}

function short(sha: string): string {
  return (sha ?? '').slice(0, 7);
}

function isTestFile(ctx: GateRuleContext, p: string): boolean {
  return ctx.config.gate.test_patterns.some((pat) => globMatch(pat, p));
}

function implicitAllowed(ctx: GateRuleContext): string[] {
  return (ctx.config.gate.allowed_extra ?? []).map((e) => e.replace('{id}', ctx.card.id));
}

export function maskSecret(match: string): string {
  if (match.length <= 8) return '***';
  return `${match.slice(0, 4)}***${match.slice(-2)}`;
}

function secretPatterns(): { name: string; re: RegExp }[] {
  return [
    { name: 'AWS Access Key', re: /AKIA[0-9A-Z]{16}/g },
    { name: 'GitHub Token', re: /ghp_[A-Za-z0-9]{20,}/g },
    { name: 'API Key', re: /sk-[A-Za-z0-9_-]{16,}/g },
    { name: 'Private Key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
    { name: 'Credential Literal', re: /\b(?:password|secret|token)\s*[:=]\s*["'][^"']{4,}["']/gi },
  ];
}

function coveredAc(ctx: GateRuleContext): { covered: string[]; missing: string[] } {
  const covered: string[] = [];
  const missing: string[] = [];
  for (const ac of ctx.card.acceptance) {
    const v = ac.verify.trim();
    let ok = false;
    if (v === 'manual') {
      ok = !!ctx.manual?.confirmations?.some((c) => c.ac === ac.id);
    } else {
      const m = /^cmd:(\d+)$/.exec(v);
      if (m && ctx.evidence && ctx.evidence.passed) {
        const idx = Number(m[1]);
        ok = idx < ctx.evidence.commands.length && ctx.evidence.commands[idx].exit_code === 0;
      }
    }
    if (ok) covered.push(ac.id);
    else missing.push(ac.id);
  }
  return { covered, missing };
}

export const GATE_RULES: GateRuleDef[] = [
  {
    id: 'G001',
    key: 'scope',
    defaultLevel: 'block',
    title: '范围',
    run(ctx) {
      const implicit = implicitAllowed(ctx);
      const out: GateRuleDraft[] = [];
      for (const f of ctx.files) {
        if (matchAnyScope(ctx.card.writeScope, f.path)) continue;
        if (matchAnyScope(implicit, f.path)) continue;
        out.push({
          message: `超出 write_scope：${f.path}`,
          target: f.path,
          hint: '还原范围外文件；如确需改动，请移到对应卡或集成卡',
        });
      }
      return out;
    },
  },
  {
    id: 'G002',
    key: 'test_integrity',
    defaultLevel: 'block',
    title: '测试完整性',
    run(ctx) {
      const out: GateRuleDraft[] = [];
      const markers = ctx.config.gate.skip_markers;
      let addedCases = 0;
      let removedCases = 0;
      for (const f of ctx.files) {
        const isTest = isTestFile(ctx, f.path);
        if (isTest && (f.status === 'D' || f.status === 'R')) {
          out.push({ message: `测试文件被删除/改名：${f.path}`, target: f.path, hint: '恢复测试文件；确需调整需人工审查并走 override' });
        }
        if (isTest) {
          addedCases += countTestCases(f.added);
          removedCases += countTestCases(f.removed);
          for (const l of f.added) {
            for (const marker of markers) {
              if (l.content.includes(marker)) {
                out.push({
                  message: `新增跳过标记「${marker}」：${f.path}:${l.line}`,
                  target: `${f.path}:${l.line}`,
                  hint: '移除 skip/only 标记，让测试真实运行',
                });
              }
            }
          }
        }
        if (ctx.config.gate.test_config_files.some((pat) => globMatch(pat, f.path))) {
          out.push({
            message: `测试配置/CI 文件被修改：${f.path}`,
            target: f.path,
            hint: '说明理由并走人工审查',
            levelOverride: 'warn',
          });
        }
      }
      if (addedCases < removedCases) {
        out.push({
          message: `新增测试用例数 ${addedCases} 少于删除数 ${removedCases}`,
          target: ctx.card.id,
          hint: '恢复被删测试，或补充等价的新测试用例',
        });
      }
      return out;
    },
  },
  {
    id: 'G003',
    key: 'contract_integrity',
    defaultLevel: 'block',
    title: '契约完整性',
    run(ctx) {
      const out: GateRuleDraft[] = [];
      if (ctx.card.type !== 'contract') {
        for (const f of ctx.files) {
          const hitContractPath = ctx.config.gate.contract_paths.some((pat) => globMatch(pat, f.path));
          const hitContractCard = matchAnyScope(ctx.contractCardScopes, f.path);
          if (hitContractPath || hitContractCard) {
            out.push({
              message: `非契约卡修改了契约文件：${f.path}`,
              target: f.path,
              hint: '契约变更需单开契约卡并重新冻结',
            });
          }
        }
      }
      for (const ref of ctx.card.contractRefs) {
        const spec = ctx.specs[ref.spec];
        if (!spec) {
          out.push({ message: `契约引用 ${ref.spec}@v${ref.version} 的规格不存在`, target: ctx.card.id, hint: '确认规格 ID 或重新 card check' });
          continue;
        }
        if (spec.status === 'changed') {
          out.push({ message: `规格 ${ref.spec} 状态为 changed，需重新冻结`, target: ctx.card.id, hint: '完成变更评审后重新 spec approve' });
        }
        if (Number(ref.version) !== Number(spec.version)) {
          out.push({
            message: `契约引用 ${ref.spec}@v${ref.version} 与当前冻结版本 v${spec.version} 不一致`,
            target: ctx.card.id,
            hint: '更新 contract_refs 版本并重新 card check',
          });
        }
      }
      return out;
    },
  },
  {
    id: 'G004',
    key: 'evidence',
    defaultLevel: 'block',
    title: '证据',
    run(ctx) {
      const out: GateRuleDraft[] = [];
      const ev = ctx.evidence;
      if (!ev) {
        out.push({
          message: `缺少 evidence/${ctx.card.id}/verify.json`,
          target: ctx.card.id,
          hint: `运行 gatelane verify ${ctx.card.id}`,
        });
      } else {
        if (!ev.passed) {
          out.push({ message: 'verify 未通过（passed=false）', target: ctx.card.id, hint: `修复后重新运行 gatelane verify ${ctx.card.id}` });
        }
        const fresh = ev.head_sha === ctx.head;
        if (!fresh && !ctx.skipVerifyCheck) {
          out.push({
            message: `verify.json 的 head 与当前 HEAD 不匹配（${short(ev.head_sha)} ≠ ${short(ctx.head)}）`,
            target: ctx.card.id,
            hint: '提交最新改动后重新运行 gatelane verify',
          });
        }
      }
      const { missing } = coveredAc(ctx);
      for (const acId of missing) {
        const ac = ctx.card.acceptance.find((a) => a.id === acId);
        if (!ac) continue;
        if (ac.verify === 'manual') {
          out.push({
            message: `AC ${ac.id} 为 manual，尚未确认`,
            target: ctx.card.id,
            hint: `gatelane ac confirm ${ctx.card.id} ${ac.id} --by <you>`,
          });
        } else {
          out.push({ message: `AC ${ac.id} 证据缺失（${ac.verify}）`, target: ctx.card.id, hint: `运行 gatelane verify ${ctx.card.id}` });
        }
      }
      return out;
    },
  },
  {
    id: 'G005',
    key: 'secrets',
    defaultLevel: 'block',
    title: '密钥',
    run(ctx) {
      const out: GateRuleDraft[] = [];
      const allow = ctx.config.gate.secret_allowlist;
      for (const f of ctx.files) {
        for (const l of f.added) {
          if (allow.some((pat) => globMatch(pat, f.path) || globMatch(pat, l.content) || l.content.includes(pat))) continue;
          for (const { name, re } of secretPatterns()) {
            re.lastIndex = 0;
            const m = re.exec(l.content);
            if (m) {
              out.push({
                message: `疑似密钥（${name}）：${maskSecret(m[0])}`,
                target: `${f.path}:${l.line}`,
                hint: '移除并轮换密钥；必要时在 gate.secret_allowlist 登记豁免模式',
              });
            }
          }
        }
      }
      return out;
    },
  },
  {
    id: 'G006',
    key: 'debug_residue',
    defaultLevel: 'warn',
    title: '调试残留',
    run(ctx) {
      const out: GateRuleDraft[] = [];
      for (const f of ctx.files) {
        if (isTestFile(ctx, f.path)) continue;
        for (const l of f.added) {
          for (const pat of ctx.config.gate.debug_patterns) {
            if (l.content.includes(pat)) {
              out.push({
                message: `存在调试残留「${pat}」：${l.content.trim().slice(0, 80)}`,
                target: `${f.path}:${l.line}`,
                hint: '删除调试输出',
              });
            }
          }
        }
      }
      return out;
    },
  },
  {
    id: 'G007',
    key: 'protected_paths',
    defaultLevel: 'block',
    title: '受保护路径',
    run(ctx) {
      const implicit = implicitAllowed(ctx);
      const out: GateRuleDraft[] = [];
      for (const f of ctx.files) {
        if (matchAnyScope(implicit, f.path)) continue;
        const hit = ctx.config.gate.protected_paths.some((pat) => globMatch(pat, f.path));
        if (hit) {
          out.push({
            message: `触及受保护路径：${f.path}`,
            target: f.path,
            hint: '使用 --override G007 --reason <原因> --by <你> 留痕，或走独立变更',
          });
        }
      }
      return out;
    },
  },
  {
    id: 'G008',
    key: 'docs_sync',
    defaultLevel: 'warn',
    title: '文档同步',
    run(ctx) {
      if (!['feature', 'bugfix', 'refactor'].includes(ctx.card.type)) return [];
      const touched = ctx.files.some((f) => ctx.config.gate.docs_paths.some((pat) => globMatch(pat, f.path)));
      if (touched) return [];
      return [
        {
          message: '未触及 docs/、README 或 CHANGELOG',
          target: ctx.card.id,
          hint: '补充文档/CHANGELOG；若确实无需文档，可用 --override G008 --reason ... --by ...',
        },
      ];
    },
  },
  {
    id: 'G009',
    key: 'pr_size',
    defaultLevel: 'warn',
    title: 'PR 规模',
    run(ctx) {
      const fileCount = ctx.files.length;
      const lines = ctx.files.reduce((n, f) => n + f.addedCount + f.removedCount, 0);
      const { max_files, max_lines } = ctx.config.gate.pr_size;
      if (fileCount > max_files || lines > max_lines) {
        return [
          {
            message: `PR 规模超限：${fileCount} 文件 / ${lines} 行（上限 ${max_files} 文件 / ${max_lines} 行）`,
            target: ctx.card.id,
            hint: '拆分 PR 或任务卡',
          },
        ];
      }
      return [];
    },
  },
  {
    id: 'G010',
    key: 'conflict_markers',
    defaultLevel: 'block',
    title: '冲突标记',
    run(ctx) {
      const out: GateRuleDraft[] = [];
      for (const f of ctx.files) {
        for (const l of f.added) {
          const m = l.content.match(/^(<{7}|={7}|>{7})/);
          if (m) {
            out.push({
              message: `新增行包含冲突标记「${m[1]}」`,
              target: `${f.path}:${l.line}`,
              hint: '解决冲突后再提交',
            });
          }
        }
      }
      return out;
    },
  },
  {
    id: 'G012',
    key: 'bugfix_regression',
    defaultLevel: 'block',
    title: 'bugfix 回归测试',
    run(ctx) {
      if (ctx.card.type !== 'bugfix') return [];
      const testTouched = ctx.files.some((f) => isTestFile(ctx, f.path) && f.status !== 'D' && f.status !== 'R');
      const regressionCmd = ctx.card.verifyCommands.some((cmd) =>
        /(?:^|[\s/])(?:vitest|jest|pytest|test|spec|regression)(?:[\s:]|$)|回归/i.test(cmd),
      );
      const evidencePassed = !!ctx.evidence?.passed;
      if (testTouched) return [];
      if (regressionCmd && evidencePassed) return [];
      return [
        {
          message: testTouched
            ? 'bugfix 卡缺少回归测试证据'
            : 'bugfix 卡缺少回归测试证据：diff 未命中测试文件，且 verify_commands 未显式运行回归测试或 verify.json 未通过',
          target: ctx.card.id,
          hint: '在 diff 中补充回归测试文件，或在 verify_commands 中显式运行回归测试并执行 gatelane verify',
        },
      ];
    },
  },
  {
    id: 'G011',
    key: 'contract_consistency',
    defaultLevel: 'warn',
    title: '契约一致性',
    run(ctx) {
      if (!ctx.contractRegistry.length) return [];
      const out: GateRuleDraft[] = [];
      const contractPatterns = [/(?:^|\s)(?:export\s+)?(?:type|interface|class|enum)\s+([A-Za-z_]\w*)/g, /\bexport\s+(?:const|function)\s+([A-Za-z_]\w*)/g];
      const routeRe = /\.(?:get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/g;
      const ownerOf = (symbol: string): string[] => {
        const entry = ctx.contractRegistry.find((e) => e.symbol === symbol || e.symbol.includes(symbol));
        return entry?.owners ?? [];
      };
      for (const f of ctx.files) {
        const inContractArea =
          ctx.config.gate.contract_paths.some((pat) => globMatch(pat, f.path)) || !!matchAnyScope(ctx.contractCardScopes, f.path);
        if (inContractArea) continue;
        for (const l of f.added) {
          const found: string[] = [];
          for (const re of contractPatterns) {
            re.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = re.exec(l.content))) found.push(m[1]);
          }
          routeRe.lastIndex = 0;
          let rm: RegExpExecArray | null;
          while ((rm = routeRe.exec(l.content))) {
            const route = rm[1];
            const entry = ctx.contractRegistry.find((e) => e.symbol.includes(route));
            if (entry && entry.owners.length && !entry.owners.includes(ctx.card.id)) {
              out.push({
                message: `重新定义了契约已声明的路由 ${route}（归属 ${entry.owners.join(', ')}）`,
                target: `${f.path}:${l.line}`,
                hint: '改为 import/复用契约；确需变更走契约卡与 CCR',
              });
            }
          }
          for (const sym of found) {
            const owners = ownerOf(sym);
            if (owners.length && !owners.includes(ctx.card.id)) {
              out.push({
                message: `重新定义了契约已声明的符号 ${sym}（归属 ${owners.join(', ')}）`,
                target: `${f.path}:${l.line}`,
                hint: '改为 import/复用契约；确需变更走契约卡与 CCR',
              });
            }
          }
        }
      }
      return out;
    },
  },
];

export const GATE_RULE_KEYS = GATE_RULES.map((r) => r.key);

export function getGateRuleById(idOrKey: string): GateRuleDef | undefined {
  const k = idOrKey.toUpperCase();
  return GATE_RULES.find((r) => r.id === k || r.key === idOrKey);
}

/** Register gate rules into the shared registry (scope 'gate'). */
registry.registerAll(
  GATE_RULES.map(
    (r): Rule => ({
      id: r.id,
      scope: 'gate',
      level: r.defaultLevel === 'block' ? 'error' : 'warn',
      title: r.title,
      check: (ctx: GateRuleContext) => runRule({ id: r.id, scope: 'gate', level: 'warn', title: r.title, check: () => null }, ctx),
    }),
  ),
);
