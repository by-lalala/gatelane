import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BUG_FIX_MODE_LABELS,
  BUG_ROOT_CAUSE_LABELS,
  BUG_ROOT_CAUSE_ORDER,
  BUG_SEVERITY_LABELS,
  BUG_SEVERITY_ORDER,
  BUG_STATUS_LABELS,
  CARD_STATUS_LABELS,
  type BugBranchesView,
  type BugDetail,
  type BugLinkedCardInfo,
  type BugStatus,
  type BoardIssue,
  type ProjectSummary,
} from '../api/types';
import {
  bugAction,
  createBugBranch,
  exportBugUrl,
  fetchBug,
  fetchBugBranches,
  fetchCardDetail,
  getCachedBug,
  getCachedBugBranches,
  mergeBugBranch,
  projectApiBase,
  rememberBug,
  saveBug,
  setBugBranch,
  setBugDdl,
  splitBug,
} from '../api/client';
import { MarkdownView } from '../components/MarkdownView';
import { CardEditor } from '../components/CardEditor';
import { BranchCard } from '../components/BranchCard';
import { Pagination, usePagination } from '../components/Pagination';
import { ddlDisplay } from '../ddl';
import { bugStatusClass } from './BugListView';

interface Props {
  id: string;
  summary?: BugDetail | null;
  projects?: ProjectSummary[];
  onOpenBug: (id: string) => void;
  onOpenRequirement?: (id: string) => void;
  onChanged?: () => void;
}

interface UiMessage {
  kind: 'ok' | 'err' | 'info';
  text: string;
  issues?: BoardIssue[];
}

const BUG_FLOW: BugStatus[] = ['new', 'confirmed', 'analyzing', 'fixing', 'verifying', 'closed'];

const EVENT_LABELS: Record<string, string> = {
  bug_created: '创建缺陷',
  bug_updated: '保存修改',
  bug_confirmed: '确认缺陷',
  bug_rejected: '拒绝缺陷',
  bug_duplicated: '标记重复',
  bug_wontfix: '标记暂不修复',
  bug_analysis_started: '开始复现定位',
  bug_cards_created: '生成修复卡',
  bug_fix_started: '开始修复',
  bug_verify_submitted: '提交验证',
  bug_verification_failed: '验证退回',
  bug_branch_merged: '合并修复分支',
  bug_closed: '关闭缺陷',
  bug_reopened: '重新打开',
  bug_ddl_set: '设置 DDL',
  bug_branch_set: '选择分支',
  bug_branch_created: '新建分支',
};

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function IssueList({ issues }: { issues: BoardIssue[] }) {
  if (!issues.length) return null;
  return (
    <ul className="req-issue-list">
      {issues.slice(0, 16).map((it, i) => (
        <li key={i} className={it.level === 'error' ? 'issue-error' : 'issue-warn'}>
          [{it.rule}] {it.message}
          {it.hint ? ` — ${it.hint}` : ''}
        </li>
      ))}
    </ul>
  );
}

export function BugDetailView({ id, summary, onOpenBug, onOpenRequirement, onChanged }: Props) {
  const cached = getCachedBug(id);
  const cachedBranches = getCachedBugBranches(id);
  const [detail, setDetail] = useState<BugDetail | null>(cached ?? summary ?? null);
  const [loading, setLoading] = useState(!cached && !summary);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<UiMessage | null>(null);

  const [editSection, setEditSection] = useState<'basic' | 'repro' | 'root' | null>(null);
  const [basicForm, setBasicForm] = useState({
    title: '',
    severity: 'S3',
    fixMode: 'standard',
    environment: '',
    affectedVersion: '',
    requirement: '',
  });
  const [reproForm, setReproForm] = useState({ phenomenon: '', reproSteps: '', expected: '', actual: '', evidence: '' });
  const [rootForm, setRootForm] = useState({
    rootCauseCategory: '',
    rootCause: '',
    rootCauseAnalysis: '',
    fixPlan: '',
    reproCommand: '',
    reproVerified: false,
  });
  const [savingSection, setSavingSection] = useState(false);

  const [actionPanel, setActionPanel] = useState<'reject' | 'duplicate' | 'wontfix' | 'rejectVerification' | 'reopen' | 'close' | 'split' | null>(null);
  const [reason, setReason] = useState('');
  const [duplicateOf, setDuplicateOf] = useState('');
  const [closeFixedVersion, setCloseFixedVersion] = useState('');
  const [closeCategory, setCloseCategory] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [splitCards, setSplitCards] = useState('1');
  const [splitWriteScope, setSplitWriteScope] = useState('');
  const [splitVerifyCmd, setSplitVerifyCmd] = useState('');
  const [splitFixScope, setSplitFixScope] = useState('');

  const [ddlEditing, setDdlEditing] = useState(false);
  const [ddlInput, setDdlInput] = useState('');
  const [ddlSaving, setDdlSaving] = useState(false);
  const [ddlError, setDdlError] = useState<string | null>(null);

  const [branchView, setBranchView] = useState<BugBranchesView | null>(cachedBranches);
  const [branchLoading, setBranchLoading] = useState(!cachedBranches);
  const [branchBusy, setBranchBusy] = useState<string | null>(null);
  const [branchError, setBranchError] = useState<string | null>(null);

  const [linkedQuery, setLinkedQuery] = useState('');
  const [editingCard, setEditingCard] = useState<{ id: string; raw: string; fileName: string } | null>(null);

  const syncDetail = useCallback((d: BugDetail) => {
    rememberBug(d);
    setDetail(d);
  }, []);

  const loadBranches = useCallback(async () => {
    if (!id) return;
    setBranchLoading(true);
    try {
      const view = await fetchBugBranches(id);
      setBranchView(view);
      setBranchError(null);
    } catch (e: any) {
      setBranchError(e?.message ?? String(e));
    } finally {
      setBranchLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    const tick = async () => {
      try {
        const d = await fetchBug(id);
        if (!alive) return;
        syncDetail(d);
        setNotFound(false);
        setLoading(false);
      } catch (e: any) {
        if (!alive) return;
        setLoading(false);
        if (String(e?.message ?? '').includes('不存在')) setNotFound(true);
      }
    };
    void tick();
    const timer = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id, syncDetail]);

  useEffect(() => {
    if (!id) return;
    setBranchView(getCachedBugBranches(id));
    void loadBranches();
  }, [id, loadBranches]);

  const showResult = (res: { status: number; body: any }, okText: string): boolean => {
    if (res.status === 200 && res.body?.ok !== false) {
      if (res.body?.detail) syncDetail(res.body.detail as BugDetail);
      setMessage({ kind: 'ok', text: okText });
      setActionPanel(null);
      onChanged?.();
      void loadBranches();
      return true;
    }
    const issues: BoardIssue[] = res.body?.issues ?? res.body?.missing?.map((m: string) => ({ rule: 'BUG', level: 'error', message: m })) ?? [];
    setMessage({
      kind: 'err',
      text: `${res.body?.error ?? `操作失败（HTTP ${res.status}）`}${res.body?.hint ? ` — ${res.body.hint}` : ''}`,
      issues,
    });
    return false;
  };

  const doAction = async (action: string, body: Record<string, unknown> = {}, okText = '操作成功') => {
    setBusy(action);
    setMessage(null);
    try {
      const res = await bugAction(id, action, body);
      showResult(res, okText);
    } catch (e: any) {
      setMessage({ kind: 'err', text: `操作失败：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const doSplit = async () => {
    setBusy('split');
    setMessage(null);
    try {
      const res = await splitBug(id, {
        cards: Number(splitCards) || 1,
        ...(splitWriteScope.trim() ? { writeScope: splitWriteScope.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean) } : {}),
        ...(splitVerifyCmd.trim() ? { verifyCommands: splitVerifyCmd.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean) } : {}),
        ...(splitFixScope.trim() ? { fixScope: splitFixScope.trim() } : {}),
      });
      if (res.status === 200 && res.body?.ok) {
        if (res.body.detail) syncDetail(res.body.detail);
        const cards = res.body.cards ?? [];
        const bad = cards.filter((c: any) => !c.ok).length;
        setMessage({
          kind: bad ? 'info' : 'ok',
          text: `已生成 ${cards.length} 张修复卡（${cards.map((c: any) => c.id).join('、')}）${bad ? `，其中 ${bad} 张存在校验问题，请在下方任务卡列表修正` : '，校验通过'}`,
          issues: res.body.issues ?? [],
        });
        setActionPanel(null);
        setSplitCards('1');
        setSplitWriteScope('');
        setSplitVerifyCmd('');
        setSplitFixScope('');
        onChanged?.();
        void loadBranches();
      } else {
        showResult(res, '');
      }
    } catch (e: any) {
      setMessage({ kind: 'err', text: `生成修复卡失败：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const openEditBasic = () => {
    if (!detail) return;
    setBasicForm({
      title: detail.title,
      severity: detail.severity,
      fixMode: detail.fixMode,
      environment: detail.environment,
      affectedVersion: detail.affectedVersion,
      requirement: detail.requirement ?? '',
    });
    setEditSection(editSection === 'basic' ? null : 'basic');
  };

  const openEditRepro = () => {
    if (!detail) return;
    setReproForm({
      phenomenon: detail.sections.phenomenon,
      reproSteps: detail.sections.reproSteps,
      expected: detail.sections.expected,
      actual: detail.sections.actual,
      evidence: detail.sections.environmentEvidence,
    });
    setEditSection(editSection === 'repro' ? null : 'repro');
  };

  const openEditRoot = () => {
    if (!detail) return;
    setRootForm({
      rootCauseCategory: detail.rootCauseCategory ?? '',
      rootCause: detail.rootCause,
      rootCauseAnalysis: detail.sections.rootCauseAnalysis,
      fixPlan: detail.sections.fixPlan,
      reproCommand: detail.reproCommand,
      reproVerified: detail.reproVerified,
    });
    setEditSection(editSection === 'root' ? null : 'root');
  };

  const saveSection = async (section: 'basic' | 'repro' | 'root') => {
    if (!detail || savingSection) return;
    setSavingSection(true);
    setMessage(null);
    try {
      const input =
        section === 'basic'
          ? {
              title: basicForm.title,
              severity: basicForm.severity,
              fixMode: basicForm.fixMode,
              environment: basicForm.environment,
              affectedVersion: basicForm.affectedVersion,
              requirement: basicForm.requirement || null,
            }
          : section === 'repro'
            ? { ...reproForm }
            : {
                rootCauseCategory: rootForm.rootCauseCategory || null,
                rootCause: rootForm.rootCause,
                rootCauseAnalysis: rootForm.rootCauseAnalysis,
                fixPlan: rootForm.fixPlan,
                reproCommand: rootForm.reproCommand,
                reproVerified: rootForm.reproVerified,
              };
      const res = await saveBug(id, input);
      if (showResult(res, '已保存缺陷修改')) {
        setEditSection(null);
      }
    } catch (e: any) {
      setMessage({ kind: 'err', text: `保存失败：${e?.message ?? e}` });
    } finally {
      setSavingSection(false);
    }
  };

  const saveDdl = async (value?: string | null) => {
    if (ddlSaving) return;
    const next = value === undefined ? ddlInput.trim() : String(value ?? '').trim();
    setDdlSaving(true);
    setDdlError(null);
    try {
      const res = await setBugDdl(id, next || null);
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        syncDetail(res.body.detail as BugDetail);
        setDdlEditing(false);
        setMessage({ kind: 'ok', text: next ? `已设置 DDL（截止时间）：${next}` : '已清除 DDL（截止时间）' });
        onChanged?.();
      } else {
        setDdlError(`${res.body?.error ?? `保存 DDL 失败（HTTP ${res.status}）`}${res.body?.hint ? ` — ${res.body.hint}` : ''}`);
      }
    } catch (e: any) {
      setDdlError(`保存 DDL 失败：${e?.message ?? e}`);
    } finally {
      setDdlSaving(false);
    }
  };

  const openCardEditor = async (card: BugLinkedCardInfo) => {
    if (!detail) return;
    setBusy(`card:${card.id}`);
    setMessage(null);
    try {
      const d = await fetchCardDetail(projectApiBase(detail.project), card.id);
      setEditingCard({ id: d.id, raw: d.raw, fileName: d.fileName });
    } catch (e: any) {
      setMessage({ kind: 'err', text: `读取任务卡失败：${e?.message ?? e}` });
    } finally {
      setBusy(null);
    }
  };

  const handleBranchSelect = async (branch: string | null) => {
    setBranchBusy('set');
    setBranchError(null);
    try {
      const res = await setBugBranch(id, branch);
      if (res.status === 200 && res.body?.ok) {
        if (res.body.detail) syncDetail(res.body.detail as BugDetail);
        setMessage({ kind: 'ok', text: branch ? `已关联修复分支 ${branch}` : '已清除关联分支' });
        await loadBranches();
        onChanged?.();
      } else {
        setBranchError(res.body?.error ?? `设置分支失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setBranchError(`设置分支失败：${e?.message ?? e}`);
    } finally {
      setBranchBusy(null);
    }
  };

  const handleBranchCreate = async (name?: string, from?: string) => {
    setBranchBusy('create');
    setBranchError(null);
    try {
      const res = await createBugBranch(id, { ...(name ? { name } : {}), ...(from ? { from } : {}) });
      if (res.status === 200 && res.body?.ok) {
        if (res.body.detail) syncDetail(res.body.detail as BugDetail);
        setMessage({ kind: 'ok', text: `已新建并关联分支 ${res.body.branch}（基于 ${res.body.from}）` });
        await loadBranches();
        onChanged?.();
      } else {
        setBranchError(res.body?.error ?? `新建分支失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setBranchError(`新建分支失败：${e?.message ?? e}`);
    } finally {
      setBranchBusy(null);
    }
  };

  const handleBranchMerge = async (target: string, mode: 'no-ff' | 'ff-only') => {
    setBranchBusy('merge');
    setBranchError(null);
    try {
      const res = await mergeBugBranch(id, { target, mode });
      if (res.status === 200 && res.body?.ok) {
        if (res.body.detail) syncDetail(res.body.detail as BugDetail);
        const commit = res.body.merge?.commit ? String(res.body.merge.commit).slice(0, 7) : '';
        setMessage({ kind: 'ok', text: `已合并修复分支到 ${target}${commit ? `（合并提交 ${commit}）` : ''}` });
        await loadBranches();
        onChanged?.();
      } else {
        const issues: BoardIssue[] = res.body?.issues ?? [];
        setBranchError(res.body?.error ?? `合并分支失败（HTTP ${res.status}）`);
        if (issues.length) setMessage({ kind: 'err', text: res.body.error ?? '合并分支失败', issues });
      }
    } catch (e: any) {
      setBranchError(`合并分支失败：${e?.message ?? e}`);
    } finally {
      setBranchBusy(null);
    }
  };

  const linked = detail?.linkedCards ?? [];
  const filteredLinked = useMemo(() => {
    const q = linkedQuery.trim().toLowerCase();
    if (!q) return linked;
    return linked.filter((c) =>
      [c.id, c.title, c.type, c.status, ...(c.writeScope ?? []), ...(c.dependsOn ?? [])].join('\n').toLowerCase().includes(q),
    );
  }, [linked, linkedQuery]);
  const linkedPager = usePagination(filteredLinked.length, `${id}|${linkedQuery.trim()}|${linked.length}`, 10);
  const pagedLinked = filteredLinked.slice(linkedPager.start, linkedPager.end);

  if (notFound) {
    return (
      <div className="req-detail">
        <div className="empty-state">缺陷不存在或已被移除：{id}</div>
      </div>
    );
  }
  if (loading && !detail) return <div className="loading">正在读取缺陷…</div>;
  if (!detail) return <div className="loading">正在读取缺陷…</div>;

  const activeStepIdx = detail.fixMode === 'hotfix' && detail.status !== 'new' && detail.status !== 'confirmed'
    ? BUG_FLOW.indexOf(detail.status)
    : BUG_FLOW.indexOf(detail.status);
  const blockerErrors = detail.blockers.filter((b) => b.level === 'error');
  const can = (key: string) => !!detail.allowed[key] && busy === null;
  const actionTitle = (key: string, fallback: string) => detail.allowedReasons[key] ?? fallback;
  const isClosedLike = ['closed', 'rejected', 'wontfix'].includes(detail.status);
  const canEditBasic = !!detail.allowed.save;

  return (
    <div className="req-detail bug-detail-view">
      <div className="req-breadcrumb">
        <span className="req-id">{detail.id}</span>
        <span className={`bug-severity bug-severity-${detail.severity}`}>{detail.severity}</span>
        <span className={bugStatusClass(detail.status)}>{detail.statusLabel}</span>
        <span className="badge">{detail.fixModeLabel}</span>
        {detail.branch ? (
          <span className="folder-chip req-branch-chip" title="修复分支">
            ⎇ {detail.branch}
          </span>
        ) : null}
        {detail.ddl ? (
          <span className={`folder-chip req-ddl-chip req-ddl-${ddlDisplay(detail.ddl).tone}`}>
            DDL {detail.ddl}
          </span>
        ) : null}
        <span className="folder-chip">📁 {detail.projectFolder}</span>
        <span className="folder-chip muted-chip">缺陷目录：{detail.folderPath}</span>
        <span className="muted">更新于 {fmtTime(detail.updatedAt)}</span>
        <a className="btn btn-sm" href={exportBugUrl(detail.id)} download title="下载缺陷 Markdown（含关联卡清单）">
          ⬇ 下载缺陷 .md
        </a>
      </div>

      {message ? (
        <div className={`req-msg req-msg-${message.kind === 'info' ? 'info' : message.kind}`}>
          <div>{message.text}</div>
          {message.issues?.length ? <IssueList issues={message.issues} /> : null}
        </div>
      ) : null}

      <section className="req-summary-card">
        <div className="req-summary-head">
          <div className="req-summary-title">
            <h2>{detail.title}</h2>
            <span className={`bug-severity bug-severity-${detail.severity}`}>{detail.severityLabel}</span>
            <span className={bugStatusClass(detail.status)}>{detail.statusLabel}</span>
            <span className="badge">{detail.fixModeLabel}</span>
            {detail.branch ? (
              <span className="folder-chip req-branch-chip">
                ⎇ {detail.branch}
              </span>
            ) : null}
          </div>
          <div className="req-summary-chips">
            <span className="chip">
              修复卡 {detail.progress.done}/{detail.progress.total} 验收完毕
            </span>
            <span className="chip">人工验证 {detail.progress.verified}/{detail.progress.total}</span>
            <span className="chip">重开 {detail.reopenedCount} 次</span>
          </div>
        </div>
        <p className={`req-summary-desc ${detail.preview ? '' : 'muted'}`}>{detail.preview || '暂无缺陷现象描述'}</p>
        <div className="req-summary-progress">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${Math.max(0, Math.min(100, detail.progress.percent))}%` }} />
          </div>
          <span className="muted req-summary-progress-text">
            修复卡 {detail.progress.done}/{detail.progress.total} 验收完毕 · 人工验证 {detail.progress.verified}/{detail.progress.total} · 完成 {detail.progress.percent}%
          </span>
        </div>
        <div className="req-summary-grid">
          <div className="req-summary-item">
            <span className="muted">所属项目</span>
            <span>
              {detail.projectName} <code>{detail.projectFolder}</code>
            </span>
          </div>
          <div className="req-summary-item">
            <span className="muted">环境 / 影响版本</span>
            <span>
              {detail.environment || '—'} / {detail.affectedVersion || '—'}
            </span>
          </div>
          <div className="req-summary-item">
            <span className="muted">关联需求</span>
            <span>
              {detail.requirement ? (
                <button className="link-btn" onClick={() => onOpenRequirement?.(detail.requirement!)}>
                  {detail.requirement}
                </button>
              ) : (
                '—'
              )}
            </span>
          </div>
          <div className="req-summary-item">
            <span className="muted">创建 / 更新</span>
            <span>
              {fmtTime(detail.createdAt)} / {fmtTime(detail.updatedAt)}
            </span>
          </div>
          {detail.fixedVersion || detail.rootCauseCategory || detail.closedAt ? (
            <>
              <div className="req-summary-item">
                <span className="muted">根因分类 / 修复版本</span>
                <span>
                  {detail.rootCauseCategory ? BUG_ROOT_CAUSE_LABELS[detail.rootCauseCategory] ?? detail.rootCauseCategory : '—'} / {detail.fixedVersion || '—'}
                </span>
              </div>
              <div className="req-summary-item">
                <span className="muted">关闭时间</span>
                <span>{fmtTime(detail.closedAt)}</span>
              </div>
            </>
          ) : null}
        </div>
        <div className="req-ddl-row">
          <span className="req-ddl-label muted">DDL（截止时间）</span>
          {ddlEditing ? (
            <div className="req-ddl-editor">
              <input
                className="text-input req-ddl-input"
                value={ddlInput}
                autoFocus
                spellCheck={false}
                placeholder="手动填写，如 2026-12-31 或 2026-12-31 18:00"
                onChange={(e) => {
                  setDdlInput(e.target.value);
                  setDdlError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveDdl();
                  if (e.key === 'Escape' && !ddlSaving) setDdlEditing(false);
                }}
              />
              <button className="btn btn-primary btn-sm" onClick={() => void saveDdl()} disabled={ddlSaving}>
                {ddlSaving ? '保存中…' : '保存 DDL'}
              </button>
              {detail.ddl ? (
                <button className="btn btn-sm" onClick={() => void saveDdl(null)} disabled={ddlSaving}>
                  清除
                </button>
              ) : null}
              <button className="btn btn-sm" onClick={() => setDdlEditing(false)} disabled={ddlSaving}>
                取消
              </button>
              {ddlError ? <span className="req-ddl-error">{ddlError}</span> : null}
            </div>
          ) : (
            <>
              {detail.ddl ? (
                <span className={`req-ddl-value req-ddl-${ddlDisplay(detail.ddl).tone}`}>
                  {detail.ddl}
                  <span className="req-ddl-status">{ddlDisplay(detail.ddl).label}</span>
                </span>
              ) : (
                <span className="muted">未设置</span>
              )}
              <button
                className="btn btn-sm"
                onClick={() => {
                  setDdlInput(detail.ddl ?? '');
                  setDdlError(null);
                  setDdlEditing(true);
                }}
              >
                {detail.ddl ? '✎ 修改 DDL' : '✎ 手动填写 DDL'}
              </button>
            </>
          )}
        </div>
      </section>

      <div className="req-stepper">
        {BUG_FLOW.map((key, i) => {
          const active = key === detail.status;
          const done = activeStepIdx > i;
          const skipped = detail.fixMode === 'hotfix' && key === 'analyzing';
          return (
            <div key={key} className={`step ${active ? 'step-active' : done ? 'step-done' : ''} ${skipped ? 'bug-step-skipped' : ''}`}>
              <span className="step-dot">{done ? '✓' : skipped ? '—' : i + 1}</span>
              <span className="step-label">{BUG_STATUS_LABELS[key]}{skipped ? '（hotfix 跳过）' : ''}</span>
              {i < BUG_FLOW.length - 1 ? <span className="step-line" /> : null}
            </div>
          );
        })}
      </div>

      <div className="req-hint-line">{detail.nextHint}</div>

      <section className="req-card bug-action-card">
        <div className="req-section-head">
          <h3>状态动作</h3>
          <span className="muted">动作可用性由服务端 allowed / allowedReasons 判定；不可用动作会显示原因</span>
        </div>
        {blockerErrors.length ? (
          <div className="req-msg req-msg-err">
            <div>当前阻塞项（{blockerErrors.length}）：</div>
            <IssueList issues={blockerErrors} />
          </div>
        ) : null}
        <div className="req-actions bug-action-bar">
          {detail.status === 'new' ? (
            <>
              <button
                className="btn btn-primary"
                disabled={!can('confirm')}
                title={actionTitle('confirm', '补齐复现步骤/期望与实际后确认')}
                onClick={() => void doAction('confirm', { severity: detail.severity, fixMode: detail.fixMode }, `缺陷 ${detail.id} 已确认`)}
              >
                {busy === 'confirm' ? '确认中…' : '✓ 确认缺陷'}
              </button>
              <button
                className="btn"
                disabled={!can('reject')}
                title={actionTitle('reject', '填写原因后拒绝')}
                onClick={() => {
                  setReason('');
                  setActionPanel(actionPanel === 'reject' ? null : 'reject');
                }}
              >
                拒绝
              </button>
              <button
                className="btn"
                disabled={!can('duplicate')}
                onClick={() => {
                  setReason('');
                  setDuplicateOf('');
                  setActionPanel(actionPanel === 'duplicate' ? null : 'duplicate');
                }}
              >
                标记重复
              </button>
              <button
                className="btn"
                disabled={!can('wontfix')}
                onClick={() => {
                  setReason('');
                  setActionPanel(actionPanel === 'wontfix' ? null : 'wontfix');
                }}
              >
                暂不修复
              </button>
            </>
          ) : null}
          {detail.status === 'confirmed' ? (
            <>
              {detail.fixMode === 'standard' ? (
                <button
                  className="btn btn-primary"
                  disabled={!can('analyze')}
                  title={actionTitle('analyze', '开始复现定位')}
                  onClick={() => void doAction('analyze', {}, `缺陷 ${detail.id} 进入「复现定位」`)}
                >
                  {busy === 'analyze' ? '进入中…' : '开始复现定位'}
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  disabled={!can('start')}
                  title={actionTitle('start', 'hotfix：生成修复卡并关联分支后直接开始修复')}
                  onClick={() => void doAction('start', {}, `缺陷 ${detail.id} 已开始修复（hotfix）`)}
                >
                  {busy === 'start' ? '开始中…' : '开始修复（hotfix）'}
                </button>
              )}
              <button
                className="btn"
                disabled={!can('split')}
                title={actionTitle('split', '生成修复任务卡')}
                onClick={() => setActionPanel(actionPanel === 'split' ? null : 'split')}
              >
                生成修复卡
              </button>
            </>
          ) : null}
          {detail.status === 'analyzing' ? (
            <>
              <button
                className="btn btn-primary"
                disabled={!can('start')}
                title={actionTitle('start', '开始修复')}
                onClick={() => void doAction('start', {}, `缺陷 ${detail.id} 已开始修复`)}
              >
                {busy === 'start' ? '开始中…' : '开始修复'}
              </button>
              <button
                className="btn"
                disabled={!can('split')}
                title={actionTitle('split', '生成修复任务卡')}
                onClick={() => setActionPanel(actionPanel === 'split' ? null : 'split')}
              >
                生成修复卡
              </button>
            </>
          ) : null}
          {detail.status === 'fixing' ? (
            <button
              className="btn btn-primary"
              disabled={!can('submitVerify')}
              title={actionTitle('submitVerify', '所有修复卡验收完毕、人工验证通过且 verify 通过后提交验证')}
              onClick={() => void doAction('submit-verify', {}, `缺陷 ${detail.id} 已提交验证`)}
            >
              {busy === 'submit-verify' ? '提交中…' : '提交验证'}
            </button>
          ) : null}
          {detail.status === 'verifying' ? (
            <>
              <button
                className="btn btn-primary"
                disabled={!can('close')}
                title={actionTitle('close', '满足关闭门禁后填写验收信息并关闭')}
                onClick={() => {
                  setCloseFixedVersion(detail.fixedVersion ?? '');
                  setCloseCategory(detail.rootCauseCategory ?? '');
                  setCloseNote('');
                  setActionPanel(actionPanel === 'close' ? null : 'close');
                }}
              >
                验收通过并关闭
              </button>
              <button
                className="btn"
                disabled={!can('rejectVerification')}
                title={actionTitle('rejectVerification', '回归失败/验收不通过退回修复中')}
                onClick={() => {
                  setReason('');
                  setActionPanel(actionPanel === 'rejectVerification' ? null : 'rejectVerification');
                }}
              >
                验证不通过
              </button>
            </>
          ) : null}
          {isClosedLike ? (
            <button
              className="btn btn-primary"
              disabled={!can('reopen')}
              title={actionTitle('reopen', '填写原因后重新打开')}
              onClick={() => {
                setReason('');
                setActionPanel(actionPanel === 'reopen' ? null : 'reopen');
              }}
            >
              重新打开
            </button>
          ) : null}
          {detail.status === 'duplicate' && detail.duplicateOf ? (
            <button className="btn" onClick={() => onOpenBug(detail.duplicateOf!)}>
              查看主缺陷 {detail.duplicateOf} ↗
            </button>
          ) : null}
          {detail.status === 'duplicate' ? (
            <span className="muted">重复缺陷不可直接重开；请跟进主缺陷 {detail.duplicateOf || '—'}</span>
          ) : null}
          {canEditBasic ? (
            <button className="btn" onClick={openEditBasic}>
              ✎ 编辑基本信息
            </button>
          ) : (
            <span className="muted">当前状态「{detail.statusLabel}」下基本信息只读</span>
          )}
        </div>

        {actionPanel === 'reject' || actionPanel === 'wontfix' || actionPanel === 'rejectVerification' || actionPanel === 'reopen' ? (
          <div className="bug-action-panel">
            <div className="muted">
              {actionPanel === 'reject' ? '拒绝缺陷（必填原因）' : actionPanel === 'wontfix' ? '标记暂不修复（必填原因）' : actionPanel === 'rejectVerification' ? '验证不通过，退回修复中（必填原因）' : '重新打开缺陷（必填原因）'}
            </div>
            <input className="text-input" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="原因" />
            <div className="req-actions">
              <button
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => {
                  if (actionPanel === 'reject') void doAction('reject', { reason }, `缺陷 ${detail.id} 已拒绝`);
                  else if (actionPanel === 'wontfix') void doAction('wontfix', { reason }, `缺陷 ${detail.id} 已标记暂不修复`);
                  else if (actionPanel === 'rejectVerification') void doAction('reject-verification', { reason }, `缺陷 ${detail.id} 已退回修复中`);
                  else void doAction('reopen', { reason }, `缺陷 ${detail.id} 已重新打开`);
                }}
              >
                {busy ? '提交中…' : '确认提交'}
              </button>
              <button className="btn" onClick={() => setActionPanel(null)} disabled={busy !== null}>
                取消
              </button>
            </div>
          </div>
        ) : null}

        {actionPanel === 'duplicate' ? (
          <div className="bug-action-panel">
            <div className="muted">标记为重复缺陷：填写主缺陷 ID 与原因</div>
            <input className="text-input" value={duplicateOf} onChange={(e) => setDuplicateOf(e.target.value)} aria-label="主缺陷 ID" placeholder="主缺陷 ID（如 bug-0001）" />
            <input className="text-input" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="重复原因" />
            <div className="req-actions">
              <button className="btn btn-primary" disabled={busy !== null} onClick={() => void doAction('duplicate', { of: duplicateOf.trim(), reason }, `缺陷 ${detail.id} 已标记为重复`)}>
                {busy ? '提交中…' : '确认标记重复'}
              </button>
              <button className="btn" onClick={() => setActionPanel(null)} disabled={busy !== null}>
                取消
              </button>
            </div>
          </div>
        ) : null}

        {actionPanel === 'split' ? (
          <div className="bug-action-panel">
            <div className="muted">生成 bugfix 修复任务卡：默认 1 张，可拆 1–10 张；卡片写入项目任务卡目录并通过项目校验</div>
            <div className="req-form-row">
              <label className="req-field">
                <span>修复卡数量</span>
                <input className="text-input" value={splitCards} onChange={(e) => setSplitCards(e.target.value)} aria-label="修复卡数量" />
              </label>
              <label className="req-field req-field-title">
                <span>write_scope（逗号分隔，默认 src/**、tests/**）</span>
                <input className="text-input" value={splitWriteScope} onChange={(e) => setSplitWriteScope(e.target.value)} aria-label="write_scope" />
              </label>
              <label className="req-field req-field-title">
                <span>验证/回归命令（逗号分隔，默认 pnpm test）</span>
                <input className="text-input" value={splitVerifyCmd} onChange={(e) => setSplitVerifyCmd(e.target.value)} aria-label="验证命令" />
              </label>
            </div>
            <label className="req-field">
              <span>修复范围说明（可选，附加到修复卡「修复与回归方案」）</span>
              <textarea className="text-input bug-textarea" rows={2} value={splitFixScope} onChange={(e) => setSplitFixScope(e.target.value)} aria-label="修复范围说明" />
            </label>
            <div className="req-actions">
              <button className="btn btn-primary" disabled={busy !== null} onClick={() => void doSplit()}>
                {busy === 'split' ? '生成中…' : '生成修复卡'}
              </button>
              <button className="btn" onClick={() => setActionPanel(null)} disabled={busy !== null}>
                取消
              </button>
            </div>
          </div>
        ) : null}

        {actionPanel === 'close' ? (
          <div className="bug-action-panel">
            <div className="muted">关闭门禁：全部关联卡 done + 人工验证、verify 证据通过、分支已合并；并填写修复版本与根因分类</div>
            <div className="req-form-row">
              <label className="req-field">
                <span>修复版本（必填）</span>
                <input className="text-input" value={closeFixedVersion} onChange={(e) => setCloseFixedVersion(e.target.value)} aria-label="修复版本" />
              </label>
              <label className="req-field">
                <span>根因分类（必填）</span>
                <select className="text-input" value={closeCategory} onChange={(e) => setCloseCategory(e.target.value)} aria-label="根因分类">
                  <option value="">请选择</option>
                  {BUG_ROOT_CAUSE_ORDER.map((c) => (
                    <option key={c} value={c}>
                      {BUG_ROOT_CAUSE_LABELS[c]}（{c}）
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="req-field">
              <span>关闭备注（可选）</span>
              <input className="text-input" value={closeNote} onChange={(e) => setCloseNote(e.target.value)} aria-label="关闭备注" />
            </label>
            <div className="req-actions">
              <button
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => void doAction('close', { fixedVersion: closeFixedVersion.trim(), rootCauseCategory: closeCategory, ...(closeNote.trim() ? { note: closeNote.trim() } : {}) }, `缺陷 ${detail.id} 已关闭`)}
              >
                {busy === 'close' ? '关闭中…' : '确认关闭'}
              </button>
              <button className="btn" onClick={() => setActionPanel(null)} disabled={busy !== null}>
                取消
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="req-card">
        <div className="req-section-head">
          <h3>1. 复现信息</h3>
          <span className="muted">现象与影响、复现步骤、期望与实际、环境与证据；new/confirmed/analyzing 可编辑</span>
          {canEditBasic ? (
            <button className="btn btn-sm req-section-action" onClick={openEditRepro}>
              {editSection === 'repro' ? '收起编辑' : '✎ 编辑复现信息'}
            </button>
          ) : null}
        </div>
        {editSection === 'repro' ? (
          <div className="bug-edit-form">
            <label className="req-field">
              <span>现象与影响</span>
              <textarea className="text-input bug-textarea" rows={3} value={reproForm.phenomenon} onChange={(e) => setReproForm({ ...reproForm, phenomenon: e.target.value })} />
            </label>
            <label className="req-field">
              <span>复现步骤</span>
              <textarea className="text-input bug-textarea" rows={4} value={reproForm.reproSteps} onChange={(e) => setReproForm({ ...reproForm, reproSteps: e.target.value })} />
            </label>
            <div className="req-form-row">
              <label className="req-field req-field-title">
                <span>期望结果</span>
                <textarea className="text-input bug-textarea" rows={2} value={reproForm.expected} onChange={(e) => setReproForm({ ...reproForm, expected: e.target.value })} />
              </label>
              <label className="req-field req-field-title">
                <span>实际结果</span>
                <textarea className="text-input bug-textarea" rows={2} value={reproForm.actual} onChange={(e) => setReproForm({ ...reproForm, actual: e.target.value })} />
              </label>
            </div>
            <label className="req-field">
              <span>环境与证据 / 日志</span>
              <textarea className="text-input bug-textarea" rows={3} value={reproForm.evidence} onChange={(e) => setReproForm({ ...reproForm, evidence: e.target.value })} />
            </label>
            <div className="req-actions">
              <button className="btn btn-primary" disabled={savingSection} onClick={() => void saveSection('repro')}>
                {savingSection ? '保存中…' : '保存复现信息'}
              </button>
              <button className="btn" disabled={savingSection} onClick={() => setEditSection(null)}>
                取消
              </button>
            </div>
          </div>
        ) : (
          <div className="bug-section-grid">
            <div className="bug-section-block">
              <span className="muted">现象与影响</span>
              {detail.sections.phenomenon ? <MarkdownView content={detail.sections.phenomenon} /> : <div className="muted">（待补充）</div>}
            </div>
            <div className="bug-section-block">
              <span className="muted">复现步骤</span>
              {detail.sections.reproSteps ? <MarkdownView content={detail.sections.reproSteps} /> : <div className="muted">（待补充）</div>}
            </div>
            <div className="bug-section-block">
              <span className="muted">期望与实际</span>
              <div className="bug-expected-grid">
                <div>
                  <b>期望：</b>
                  {detail.sections.expected || <span className="muted">（待补充）</span>}
                </div>
                <div>
                  <b>实际：</b>
                  {detail.sections.actual || <span className="muted">（待补充）</span>}
                </div>
              </div>
            </div>
            <div className="bug-section-block">
              <span className="muted">环境与证据</span>
              {detail.sections.environmentEvidence ? <MarkdownView content={detail.sections.environmentEvidence} /> : <div className="muted">（待补充）</div>}
            </div>
          </div>
        )}
      </section>

      <section className="req-card">
        <div className="req-section-head">
          <h3>2. 根因与修复方案</h3>
          <span className="muted">根因分类、根因分析、复现命令与回归方案；标准流程 start 前必须完成复现并填写根因/复现命令</span>
          {canEditBasic ? (
            <button className="btn btn-sm req-section-action" onClick={openEditRoot}>
              {editSection === 'root' ? '收起编辑' : '✎ 编辑根因与方案'}
            </button>
          ) : null}
        </div>
        {editSection === 'root' ? (
          <div className="bug-edit-form">
            <div className="req-form-row">
              <label className="req-field">
                <span>根因分类</span>
                <select className="text-input" value={rootForm.rootCauseCategory} onChange={(e) => setRootForm({ ...rootForm, rootCauseCategory: e.target.value })}>
                  <option value="">未分类</option>
                  {BUG_ROOT_CAUSE_ORDER.map((c) => (
                    <option key={c} value={c}>
                      {BUG_ROOT_CAUSE_LABELS[c]}（{c}）
                    </option>
                  ))}
                </select>
              </label>
              <label className="req-field req-field-title">
                <span>根因摘要（frontmatter root_cause，必填用于 start）</span>
                <input className="text-input" value={rootForm.rootCause} onChange={(e) => setRootForm({ ...rootForm, rootCause: e.target.value })} />
              </label>
              <label className="req-field">
                <span>复现/失败回归测试命令（repro_command）</span>
                <input className="text-input" value={rootForm.reproCommand} onChange={(e) => setRootForm({ ...rootForm, reproCommand: e.target.value })} />
              </label>
            </div>
            <label className="bug-check-line">
              <input type="checkbox" checked={rootForm.reproVerified} onChange={(e) => setRootForm({ ...rootForm, reproVerified: e.target.checked })} />
              <span>已复现并记录失败回归用例（repro_verified）</span>
            </label>
            <label className="req-field">
              <span>根因分析（Markdown）</span>
              <textarea className="text-input bug-textarea" rows={4} value={rootForm.rootCauseAnalysis} onChange={(e) => setRootForm({ ...rootForm, rootCauseAnalysis: e.target.value })} />
            </label>
            <label className="req-field">
              <span>修复与回归方案（Markdown）</span>
              <textarea className="text-input bug-textarea" rows={4} value={rootForm.fixPlan} onChange={(e) => setRootForm({ ...rootForm, fixPlan: e.target.value })} />
            </label>
            <div className="req-actions">
              <button className="btn btn-primary" disabled={savingSection} onClick={() => void saveSection('root')}>
                {savingSection ? '保存中…' : '保存根因与方案'}
              </button>
              <button className="btn" disabled={savingSection} onClick={() => setEditSection(null)}>
                取消
              </button>
            </div>
          </div>
        ) : (
          <div className="bug-section-grid">
            <div className="bug-section-block">
              <span className="muted">根因分类 / 根因摘要</span>
              <div>
                {detail.rootCauseCategory ? (
                  <span className="badge">{BUG_ROOT_CAUSE_LABELS[detail.rootCauseCategory] ?? detail.rootCauseCategory}</span>
                ) : (
                  <span className="muted">未分类</span>
                )}{' '}
                {detail.rootCause || <span className="muted">（待补充）</span>}
              </div>
            </div>
            <div className="bug-section-block">
              <span className="muted">复现与回归测试</span>
              <div>
                <span className={`status-chip ${detail.reproVerified ? 'st-done' : 'st-blocked'}`}>
                  {detail.reproVerified ? '✓ 已复现' : '未复现'}
                </span>{' '}
                {detail.reproCommand ? <code>{detail.reproCommand}</code> : <span className="muted">尚未填写复现命令</span>}
              </div>
            </div>
            <div className="bug-section-block">
              <span className="muted">根因分析</span>
              {detail.sections.rootCauseAnalysis ? <MarkdownView content={detail.sections.rootCauseAnalysis} /> : <div className="muted">（待补充）</div>}
            </div>
            <div className="bug-section-block">
              <span className="muted">修复与回归方案</span>
              {detail.sections.fixPlan ? <MarkdownView content={detail.sections.fixPlan} /> : <div className="muted">（待补充）</div>}
            </div>
          </div>
        )}
      </section>

      <section className="req-card">
        <div className="req-section-head">
          <h3>3. 修复任务卡（{linked.length} 张）</h3>
          <span className="muted">关联卡通过 frontmatter bug: {detail.id} 反查；展示 card check（C008/C015）与人工验证/verify 状态</span>
        </div>
        {linked.length === 0 ? (
          <div className="muted req-empty-inline">
            {can('split') ? '尚未生成修复卡；点击上方「生成修复卡」自动创建 bugfix 任务卡并带入复现/根因/回归测试说明。' : '尚未生成或关联修复卡。'}
          </div>
        ) : (
          <>
            <div className="list-toolbar">
              <input
                className="search-input"
                placeholder="搜索修复卡 ID / 标题 / 类型 / 状态 / write_scope…"
                aria-label="搜索修复任务卡"
                value={linkedQuery}
                onChange={(e) => setLinkedQuery(e.target.value)}
              />
              <span className="muted list-toolbar-count">
                共 {linked.length} 张{linkedQuery.trim() ? `，匹配 ${filteredLinked.length} 张` : ''}
              </span>
            </div>
            <div className="linked-cards">
              {pagedLinked.map((c) => {
                const errors = c.issues.filter((x) => x.level === 'error');
                return (
                  <div key={c.id} className="linked-card-row">
                    <div className="linked-card-main">
                      <div className="linked-card-title-line">
                        <span className="card-id">{c.id}</span>
                        <span className="linked-card-title">{c.title}</span>
                        <span className="badge">{c.type}</span>
                        <span className={`status-chip st-${c.status}`}>{CARD_STATUS_LABELS[c.status] ?? c.status}</span>
                        <span className={`status-chip ${c.ok ? 'st-done' : 'st-blocked'}`}>{c.ok ? '✓ card check 通过' : `✗ ${errors.length || 1} 个校验问题`}</span>
                        <span className={`badge ${c.humanVerified ? '' : 'badge-risk-medium'}`}>{c.humanVerified ? '已人工验证' : '待人工验证'}</span>
                        <span className={`badge ${c.verifyPassed ? '' : 'badge-risk-medium'}`}>{c.verifyPassed ? 'verify 通过' : '无 verify 证据'}</span>
                      </div>
                      <div className="linked-card-meta">
                        <span>
                          depends_on：<code>{c.dependsOn.length ? c.dependsOn.join(', ') : '—'}</code>
                        </span>
                        <span>
                          write_scope：<code>{c.writeScope.join('、') || '—'}</code>
                        </span>
                        <span>文件：<code>{c.filePath}</code></span>
                      </div>
                      {c.issues.length ? (
                        <ul className="req-issue-list candidate-issues">
                          {c.issues.slice(0, 6).map((it, k) => (
                            <li key={k} className={it.level === 'error' ? 'issue-error' : 'issue-warn'}>
                              [{it.rule}] {it.message}
                              {it.hint ? ` — ${it.hint}` : ''}
                            </li>
                          ))}
                          {c.issues.length > 6 ? <li className="muted">… 共 {c.issues.length} 条</li> : null}
                        </ul>
                      ) : null}
                      {c.latestGate ? (
                        <div className="muted linked-card-gate">
                          最近门禁：{c.latestGate.passed ? '通过' : '未通过'} · {fmtTime(c.latestGate.generatedAt)}
                        </div>
                      ) : null}
                    </div>
                    <div className="linked-card-actions">
                      <button
                        className="btn btn-sm"
                        disabled={busy === `card:${c.id}`}
                        title="打开任务卡编辑器（仅 backlog/ready/planned 可编辑）"
                        onClick={() => void openCardEditor(c)}
                      >
                        {busy === `card:${c.id}` ? '读取中…' : '编辑卡片'}
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredLinked.length === 0 ? <div className="muted req-empty-inline">当前搜索条件下没有修复任务卡。</div> : null}
            </div>
            {filteredLinked.length > 0 ? <Pagination state={linkedPager} unit="张修复卡" className="list-pager" /> : null}
          </>
        )}
      </section>

      <BranchCard
        view={branchView}
        loading={branchLoading}
        busy={branchBusy}
        error={branchError}
        onRefresh={() => void loadBranches()}
        onSelect={(branch) => void handleBranchSelect(branch)}
        onCreate={(name, from) => void handleBranchCreate(name, from)}
        onMerge={(target, mode) => void handleBranchMerge(target, mode)}
      />

      <section className="req-card">
        <div className="req-section-head">
          <h3>4. 变更时间线</h3>
          <span className="muted">按缺陷过滤工作台事件（创建、确认、分析、修复、验证、合并、关闭、重开等）</span>
        </div>
        {detail.events.length === 0 ? (
          <div className="muted req-empty-inline">暂无缺陷事件记录。</div>
        ) : (
          <ul className="bug-timeline">
            {detail.events.map((ev, i) => (
              <li key={`${ev.ts}-${i}`} className="bug-timeline-item">
                <span className="bug-timeline-dot" />
                <span className="bug-timeline-time muted">{fmtTime(ev.ts)}</span>
                <span className="bug-timeline-label">{EVENT_LABELS[ev.event] ?? ev.event}</span>
                <code className="bug-timeline-event">{ev.event}</code>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editSection === 'basic' ? (
        <div className="modal-mask" onClick={() => !savingSection && setEditSection(null)}>
          <div className="modal-card bug-basic-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>编辑缺陷基本信息</b>
                <span className="muted"> · {detail.id}</span>
              </div>
              <button className="btn-ghost" onClick={() => !savingSection && setEditSection(null)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="bug-edit-form">
              <div className="req-form-row">
                <label className="req-field req-field-title">
                  <span>缺陷标题</span>
                  <input className="text-input" value={basicForm.title} onChange={(e) => setBasicForm({ ...basicForm, title: e.target.value })} />
                </label>
                <label className="req-field">
                  <span>严重级别</span>
                  <select className="text-input" value={basicForm.severity} onChange={(e) => setBasicForm({ ...basicForm, severity: e.target.value })}>
                    {BUG_SEVERITY_ORDER.map((s) => (
                      <option key={s} value={s}>
                        {BUG_SEVERITY_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="req-field">
                  <span>修复方式</span>
                  <select className="text-input" value={basicForm.fixMode} onChange={(e) => setBasicForm({ ...basicForm, fixMode: e.target.value })}>
                    {Object.entries(BUG_FIX_MODE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="req-form-row">
                <label className="req-field req-field-title">
                  <span>环境与版本</span>
                  <input className="text-input" value={basicForm.environment} onChange={(e) => setBasicForm({ ...basicForm, environment: e.target.value })} />
                </label>
                <label className="req-field">
                  <span>影响版本</span>
                  <input className="text-input" value={basicForm.affectedVersion} onChange={(e) => setBasicForm({ ...basicForm, affectedVersion: e.target.value })} />
                </label>
              </div>
              <label className="req-field">
                <span>关联需求 ID（可留空）</span>
                <input className="text-input" value={basicForm.requirement} onChange={(e) => setBasicForm({ ...basicForm, requirement: e.target.value })} />
              </label>
              <div className="modal-actions">
                <button className="btn" onClick={() => setEditSection(null)} disabled={savingSection}>
                  取消
                </button>
                <button className="btn btn-primary" onClick={() => void saveSection('basic')} disabled={savingSection}>
                  {savingSection ? '保存中…' : '保存基本信息'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {editingCard && detail ? (
        <CardEditor
          card={{
            id: editingCard.id,
            raw: editingCard.raw,
            filePath: `${detail.projectFolder}/.gatelane/cards/${editingCard.fileName}`,
            fileName: editingCard.fileName,
            folderPath: `${detail.projectFolder}/.gatelane/cards`,
          }}
          projectBase={projectApiBase(detail.project)}
          onClose={() => setEditingCard(null)}
          onSaved={() => {
            setEditingCard(null);
            setMessage({ kind: 'ok', text: `已保存任务卡 ${editingCard.id}，缺陷详情已刷新。` });
            void loadBranches();
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}
