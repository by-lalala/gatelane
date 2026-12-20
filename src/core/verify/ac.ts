import type { Card } from '../../core/model/card';
import type { ManualEvidence, VerifyEvidence } from '../../core/model/evidence';

export type AcStatus = 'PASS' | 'FAIL' | 'PENDING' | 'MISSING';

export interface AcReconciliation {
  ac: string;
  verify: string;
  status: AcStatus;
  detail: string;
}

export function reconcileAc(card: Card, evidence: VerifyEvidence | null, manual: ManualEvidence | null): AcReconciliation[] {
  return card.acceptance.map((ac) => {
    const v = ac.verify.trim();
    if (v === 'manual') {
      const conf = manual?.confirmations?.find((c) => c.ac === ac.id);
      if (conf) {
        return { ac: ac.id, verify: v, status: 'PASS', detail: `manual · ${conf.confirmed_by} ${conf.confirmed_at}` };
      }
      return {
        ac: ac.id,
        verify: v,
        status: 'PENDING',
        detail: `manual — 待人工确认 → gatelane ac confirm ${card.id} ${ac.id} --by <you>`,
      };
    }
    const m = /^cmd:(\d+)$/.exec(v);
    if (!m) return { ac: ac.id, verify: v, status: 'FAIL', detail: 'verify 值非法' };
    if (!evidence) return { ac: ac.id, verify: v, status: 'MISSING', detail: '缺少 verify.json，请先运行 gatelane verify' };
    const idx = Number(m[1]);
    if (idx >= evidence.commands.length) {
      return { ac: ac.id, verify: v, status: 'FAIL', detail: `cmd:${idx} 超出 verify_commands 下标` };
    }
    const cmd = evidence.commands[idx];
    if (evidence.passed && cmd.exit_code === 0) {
      return { ac: ac.id, verify: v, status: 'PASS', detail: `cmd:${idx} PASS` };
    }
    return { ac: ac.id, verify: v, status: 'FAIL', detail: `cmd:${idx} 失败（exit ${cmd.exit_code}）` };
  });
}

export function allAcPassed(recs: AcReconciliation[]): boolean {
  return recs.length > 0 && recs.every((r) => r.status === 'PASS');
}
