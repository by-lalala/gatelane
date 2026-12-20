import { useEffect, useState } from 'react';
import {
  exportCardUrl,
  fetchCardDetail,
  humanVerifyProjectCard,
  moveProjectCard,
} from '../api/client';
import {
  CARD_FLOW_STATUSES,
  CARD_STATUS_LABELS,
  type BoardCard,
  type CardDetail,
} from '../api/types';

interface Props {
  card: BoardCard;
  apiBase?: string;
  onClose?: () => void;
  /** When provided, show an "编辑任务卡" button (enabled only for editable statuses). */
  onEdit?: () => void;
  editBusy?: boolean;
  /** Increment to force re-fetching card detail (e.g. after external edit). */
  refreshKey?: number;
}

const HV_ALLOWED_STATUSES = ['verified', 'reviewed', 'merged', 'done'];

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

interface ActionMessage {
  kind: 'ok' | 'err';
  text: string;
  issues?: { rule?: string; message: string }[];
}

export function CardDrawer({ card, apiBase = '', onClose, onEdit, editBusy, refreshKey = 0 }: Props) {
  const [detail, setDetail] = useState<CardDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [operator, setOperator] = useState<string>(() => {
    try {
      return localStorage.getItem('gatelane.operator') ?? '';
    } catch {
      return '';
    }
  });
  const [verifyNote, setVerifyNote] = useState('');
  const [abnormalReason, setAbnormalReason] = useState('');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<ActionMessage | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    fetchCardDetail(apiBase, card.id)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch((e) => {
        if (alive) setError(String(e?.message ?? e));
      });
    return () => {
      alive = false;
    };
  }, [apiBase, card.id, card.cardHash, card.status, reloadTick, refreshKey]);

  // reset transient messages when switching card
  useEffect(() => {
    setActionMsg(null);
    setVerifyNote('');
    setAbnormalReason('');
  }, [card.id]);

  const saveOperator = (v: string) => {
    setOperator(v);
    try {
      localStorage.setItem('gatelane.operator', v);
    } catch {
      // ignore storage failure
    }
  };

  const doHumanVerify = async () => {
    const by = operator.trim();
    if (!by) {
      setActionMsg({ kind: 'err', text: '请先填写验证人（操作人）再点「人工验证通过」' });
      return;
    }
    setActionBusy('human');
    setActionMsg(null);
    try {
      const res = await humanVerifyProjectCard(apiBase, card.id, { by, note: verifyNote.trim() || undefined });
      setActionBusy(null);
      if (res.status === 200 && res.body?.ok) {
        const v = res.body.verification;
        setActionMsg({
          kind: 'ok',
          text: `已记录人工验证通过：${v?.verified_by ?? by} · ${fmtTime(v?.verified_at)}。卡片流转到「验收完毕」前必须已有本记录。`,
        });
        setReloadTick((t) => t + 1);
      } else {
        setActionMsg({
          kind: 'err',
          text: res.body?.error ?? `人工验证失败（HTTP ${res.status}）`,
          issues: res.body?.issues ?? undefined,
        });
      }
    } catch (e: any) {
      setActionBusy(null);
      setActionMsg({ kind: 'err', text: `人工验证失败：${e?.message ?? e}` });
    }
  };

  const doMove = async (target: string, reason?: string) => {
    const by = operator.trim();
    if (target === 'merged' && !by) {
      setActionMsg({ kind: 'err', text: '流转到「已合并」需要填写操作人（合并人）' });
      return;
    }
    if ((target === 'blocked' || target === 'rejected') && !(reason ?? '').trim()) {
      setActionMsg({ kind: 'err', text: `标记为「${CARD_STATUS_LABELS[target] ?? target}」必须填写原因` });
      return;
    }
    setActionBusy(`move:${target}`);
    setActionMsg(null);
    try {
      const res = await moveProjectCard(apiBase, card.id, {
        target,
        ...(by ? { by } : {}),
        ...(reason && reason.trim() ? { reason: reason.trim() } : {}),
      });
      setActionBusy(null);
      if (res.status === 200 && res.body?.ok) {
        if (target === 'blocked' || target === 'rejected') setAbnormalReason('');
        setActionMsg({
          kind: 'ok',
          text: `状态流转成功：${CARD_STATUS_LABELS[res.body.from] ?? res.body.from} → ${CARD_STATUS_LABELS[res.body.to] ?? res.body.to}`,
        });
        setReloadTick((t) => t + 1);
      } else {
        const missing: string[] = res.body?.missing ?? [];
        setActionMsg({
          kind: 'err',
          text: res.body?.error ?? `状态流转失败（HTTP ${res.status}）`,
          issues: res.body?.issues ?? missing.map((m) => ({ rule: 'STATE', message: m })),
        });
        setReloadTick((t) => t + 1);
      }
    } catch (e: any) {
      setActionBusy(null);
      setActionMsg({ kind: 'err', text: `状态流转失败：${e?.message ?? e}` });
    }
  };

  const flowIdx = detail ? CARD_FLOW_STATUSES.indexOf(detail.status) : -1;
  const canBlock = !!detail && ['ready', 'planned', 'in_progress', 'verified', 'reviewed'].includes(detail.status);
  const canReject = !!detail && ['in_progress', 'verified', 'reviewed'].includes(detail.status);
  const isAbnormal = !!detail && (detail.status === 'blocked' || detail.status === 'rejected');
  const transitions = detail?.transitions ?? null;
  const verification = transitions?.humanVerification ?? detail?.evidence.humanVerification ?? null;
  const hvAllowed = !!detail && HV_ALLOWED_STATUSES.includes(detail.status);

  return (
    <aside className="drawer">
      <div className="drawer-head">
        <div>
          <div className="drawer-id">
            {card.id} {(detail?.bug ?? card.bug) ? <span className="badge bug-badge-inline">缺陷 {detail?.bug ?? card.bug}</span> : null}
          </div>
          <div className="drawer-title">{card.title}</div>
        </div>
        <div className="drawer-head-actions">
          {onEdit ? (
            <button
              className="btn btn-sm"
              onClick={onEdit}
              disabled={editBusy || !detail || !['backlog', 'ready', 'planned'].includes(detail.status)}
              title={
                detail && !['backlog', 'ready', 'planned'].includes(detail.status)
                  ? `卡片状态为 ${CARD_STATUS_LABELS[detail.status] ?? detail.status}（已锁定），不可编辑`
                  : '编辑任务卡 Markdown（frontmatter + 正文），保存前执行 C001–C014 校验'
              }
            >
              {editBusy ? '读取中…' : '✎ 编辑任务卡'}
            </button>
          ) : null}
          <a className="btn btn-sm" href={exportCardUrl(apiBase, card.id)} download title="下载任务卡 Markdown（含 frontmatter 与正文）">
            ⬇ .md
          </a>
          {onClose ? (
            <button className="btn-ghost" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          ) : null}
        </div>
      </div>
      <div className="drawer-badges">
        <span className={`badge badge-${card.type}`}>{card.type}</span>
        <span className="badge">{CARD_STATUS_LABELS[card.status] ?? card.status}</span>
        <span className={`badge badge-risk-${card.risk}`}>{card.risk}</span>
        <span className="badge">{card.size}</span>
        <span className="badge">{card.wave !== null ? `wave ${card.wave}` : 'wave —'}</span>
        {card.critical ? <span className="badge badge-critical">★ critical</span> : null}
        {card.locked ? <span className="badge badge-locked">🔒 依赖已锁定</span> : null}
      </div>
      {card.flow ? (
        <div className="drawer-section">
          <h4>AgentFlow</h4>
          <div className="flow-line">
            flow: <b>{card.flow.id}</b> · step <b>{card.flow.step}</b> · attempt {card.flow.attempt}/{card.flow.max} · {card.flow.status}
          </div>
        </div>
      ) : null}
      {error ? <div className="drawer-error">加载失败：{error}</div> : null}
      {!detail && !error ? <div className="drawer-loading">加载中…</div> : null}
      {detail ? (
        <>
          <div className="drawer-section card-flow-section">
            <h4>状态流转与人工验证</h4>
            <div className="card-flow-steps">
              {CARD_FLOW_STATUSES.map((st, i) => {
                const cls = st === detail.status ? 'flow-step flow-step-current' : flowIdx >= 0 && i < flowIdx ? 'flow-step flow-step-done' : 'flow-step';
                return (
                  <span key={st} className={cls} title={st}>
                    {i + 1}. {CARD_STATUS_LABELS[st] ?? st}
                  </span>
                );
              })}
            </div>
            {flowIdx < 0 ? (
              <div className="card-flow-extra">
                当前状态：<b>{CARD_STATUS_LABELS[detail.status] ?? detail.status}</b>（{detail.status}）
              </div>
            ) : null}

            <div className={`human-verify-box ${verification ? 'hv-box-ok' : 'hv-box-missing'}`}>
              {verification ? (
                <div className="hv-status hv-status-ok">
                  ✓ 已人工验证：<b>{verification.verified_by}</b> · {fmtTime(verification.verified_at)}
                  {verification.note ? <span className="muted"> · {verification.note}</span> : null}
                </div>
              ) : (
                <div className="hv-status hv-status-missing">⚠ 尚未人工验证（卡片「验收完毕」前必须由人验证通过）</div>
              )}
              <div className="hv-form">
                <input
                  className="text-input"
                  placeholder="验证人 / 操作人 / 合并人（必填）"
                  value={operator}
                  onChange={(e) => saveOperator(e.target.value)}
                />
                <input
                  className="text-input"
                  placeholder="人工验证备注（可选）"
                  value={verifyNote}
                  onChange={(e) => setVerifyNote(e.target.value)}
                />
                <button className="btn btn-primary btn-sm" onClick={() => void doHumanVerify()} disabled={actionBusy !== null || !hvAllowed}>
                  {actionBusy === 'human' ? '记录中…' : verification ? '更新人工验证' : '人工验证通过'}
                </button>
              </div>
              {!hvAllowed ? (
                <div className="muted hv-hint">
                  当前为「{CARD_STATUS_LABELS[detail.status] ?? detail.status}」，需先完成自检（流转到「已自检」）后才能人工验证。
                </div>
              ) : null}
            </div>

            {transitions && transitions.options.length > 0 ? (
              <div className="transition-list">
                {transitions.options.map((opt) => (
                  <div key={opt.target} className="transition-row">
                    <button
                      className="btn btn-sm"
                      disabled={actionBusy !== null || !opt.allowed || (opt.target === 'merged' && !operator.trim())}
                      title={opt.allowed ? `流转到「${opt.label}」` : opt.missing.join('；')}
                      onClick={() => void doMove(opt.target)}
                    >
                      {actionBusy === `move:${opt.target}` ? '流转中…' : `流转 → ${opt.label}`}
                    </button>
                    {opt.allowed && opt.target === 'merged' && !operator.trim() ? (
                      <span className="transition-hint">需填写操作人（合并人）</span>
                    ) : null}
                    {!opt.allowed && opt.missing.length > 0 ? (
                      <ul className="transition-missing">
                        {opt.missing.map((m, i) => (
                          <li key={i}>{m}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className="muted transition-none">
                {detail.status === 'done' ? '卡片已验收完毕，状态流转完成。' : '当前状态暂无可用的前进流转；请先处理下方原因后重试。'}
              </div>
            )}

            {isAbnormal ? (
              <div className="abnormal-flow-box abnormal-flow-recover">
                ⚠ 当前为「{CARD_STATUS_LABELS[detail.status] ?? detail.status}」状态。处理完原因后，通过上方「流转 → 待办」恢复卡片并重新进入流程。
              </div>
            ) : null}
            {canBlock || canReject ? (
              <div className="abnormal-flow-box">
                <div className="abnormal-flow-head">
                  <b>异常流转</b>
                  <span className="muted">标记阻塞或驳回时必须填写原因；处理后可流转回「待办」恢复流程</span>
                </div>
                <div className="abnormal-flow-form">
                  <input
                    className="text-input"
                    placeholder="阻塞 / 驳回原因（必填）"
                    value={abnormalReason}
                    onChange={(e) => setAbnormalReason(e.target.value)}
                    disabled={actionBusy !== null}
                  />
                  {canBlock ? (
                    <button
                      className="btn btn-sm"
                      disabled={actionBusy !== null || !abnormalReason.trim()}
                      title={abnormalReason.trim() ? '标记为阻塞（稍后可流转回待办）' : '请先填写原因'}
                      onClick={() => void doMove('blocked', abnormalReason)}
                    >
                      {actionBusy === 'move:blocked' ? '处理中…' : '标记阻塞'}
                    </button>
                  ) : null}
                  {canReject ? (
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={actionBusy !== null || !abnormalReason.trim()}
                      title={abnormalReason.trim() ? '驳回该任务卡（修改后可流转回待办）' : '请先填写原因'}
                      onClick={() => void doMove('rejected', abnormalReason)}
                    >
                      {actionBusy === 'move:rejected' ? '处理中…' : '驳回'}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {actionMsg ? (
              <div className={`card-action-msg card-action-${actionMsg.kind}`}>
                <div>
                  {actionMsg.kind === 'ok' ? '✓ ' : '✗ '}
                  {actionMsg.text}
                </div>
                {actionMsg.issues?.length ? (
                  <ul>
                    {actionMsg.issues.slice(0, 8).map((it, i) => (
                      <li key={i}>
                        {it.rule ? `[${it.rule}] ` : ''}
                        {it.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="drawer-section">
            <h4>依赖 / 写入范围</h4>
            <div className="kv">
              <span>depends_on</span>
              <code>{detail.dependsOn.length ? detail.dependsOn.join(', ') : '—'}</code>
            </div>
            <div className="kv">
              <span>write_scope</span>
              <div>
                {detail.writeScope.length ? detail.writeScope.map((s) => <div key={s}><code>{s}</code></div>) : '—'}
              </div>
            </div>
            <div className="kv">
              <span>out_of_scope</span>
              <div>{detail.outOfScope.length ? detail.outOfScope.map((s) => <div key={s}>{s}</div>) : '—'}</div>
            </div>
          </div>
          {detail.agentRole ? (
            <div className="drawer-section">
              <h4>Agent 角色</h4>
              <div className="kv">
                <span>解析角色</span>
                <span>
                  <b>{detail.agentRole.roleName ?? '未配置角色'}</b>{' '}
                  {detail.agentRole.source === 'manual' ? <span className="badge">手动指定</span> : detail.agentRole.source === 'auto' ? <span className="badge">自动解析</span> : null}
                  {detail.agentRole.kindLabel ? <span className="muted"> · {detail.agentRole.kindLabel}</span> : null}
                </span>
              </div>
              <div className="kv">
                <span>大模型</span>
                <span>{detail.agentRole.model ?? '—'}</span>
              </div>
              <div className="kv">
                <span>Skills</span>
                <span className="role-skills">
                  {detail.agentRole.skills?.length ? (
                    detail.agentRole.skills.map((s) => (
                      <span key={s} className="skill-chip">
                        {s}
                      </span>
                    ))
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div className="kv">
                <span>Token 额度</span>
                <span>
                  {detail.agentRole.tokenQuota === null || detail.agentRole.tokenQuota === undefined
                    ? '—'
                    : detail.agentRole.tokenQuota > 0
                      ? `${detail.agentRole.tokenQuota.toLocaleString()} tokens`
                      : '不限额'}
                </span>
              </div>
            </div>
          ) : null}
          <div className="drawer-section">
            <h4>验收标准（AC）</h4>
            {detail.acceptance.map((a) => (
              <div key={a.id} className="ac-row">
                <span className="ac-id">{a.id}</span>
                <span className="ac-text">{a.text}</span>
                <span className="ac-verify">{a.verify}</span>
              </div>
            ))}
          </div>
          <div className="drawer-section">
            <h4>证据与门禁（只读）</h4>
            <div className="kv">
              <span>verify</span>
              <span>
                {detail.evidence.verify
                  ? `${detail.evidence.verify.passed ? 'PASS' : 'FAIL'} · HEAD ${detail.evidence.verify.head_sha.slice(0, 7)} · ${detail.evidence.verify.finished_at}`
                  : '暂无 verify.json'}
              </span>
            </div>
            <div className="kv">
              <span>manual AC</span>
              <span>{detail.evidence.manual.length ? detail.evidence.manual.map((m) => `${m.ac}（${m.confirmed_by}）`).join('、') : '暂无'}</span>
            </div>
            <div className="kv">
              <span>人工验证</span>
              <span>{verification ? `${verification.verified_by} · ${fmtTime(verification.verified_at)}${verification.note ? ` · ${verification.note}` : ''}` : '尚未人工验证'}</span>
            </div>
            <div className="kv">
              <span>最近 gate</span>
              <span>{detail.latestGate ? `${detail.latestGate.passed ? 'PASS' : 'BLOCK'} · HEAD ${detail.latestGate.head.slice(0, 7)} · ${detail.latestGate.violations.length} 条违规` : '暂无 gate 报告'}</span>
            </div>
            {detail.latestGate?.violations.length ? (
              <ul className="drawer-issues">
                {detail.latestGate.violations.map((v, i) => (
                  <li key={i} className={v.level === 'block' && !v.waived ? 'issue-error' : 'issue-warn'}>
                    [{v.rule}] {v.message}
                    {v.waived ? '（已豁免）' : ''}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {detail.checkIssues.length > 0 ? (
            <div className="drawer-section">
              <h4>card check 问题</h4>
              <ul className="drawer-issues">
                {detail.checkIssues.map((v, i) => (
                  <li key={i} className={v.level === 'error' ? 'issue-error' : 'issue-warn'}>
                    [{v.rule}] {v.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="drawer-section">
            <h4>正文（只读）</h4>
            <pre className="drawer-body">{detail.body}</pre>
          </div>
        </>
      ) : null}
    </aside>
  );
}
