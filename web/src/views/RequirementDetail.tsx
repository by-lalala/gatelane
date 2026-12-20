import { useCallback, useEffect, useRef, useState } from 'react';
import {
  completeRequirement,
  confirmRequirement,
  createRequirement,
  createRequirementBranch,
  exportCardUrl,
  exportRequirementUrl,
  fetchRequirement,
  fetchRequirementBranches,
  getCachedRequirement,
  getCachedRequirementBranches,
  importRequirementCards,
  mergeRequirementBranch,
  optimizeRequirement,
  projectApiBase,
  rememberRequirement,
  saveRequirement,
  setRequirementBranch,
  setRequirementDdl,
  splitRequirement,
  startRequirement,
} from '../api/client';
import {
  CARD_STATUS_LABELS,
  REQUIREMENT_STATUS_LABELS,
  REQUIREMENT_STATUS_ORDER,
  type BoardIssue,
  type LinkedCardInfo,
  type ProjectSummary,
  type RequirementBranchesView,
  type RequirementDetail as RequirementDetailData,
  type RequirementStatus,
  type RequirementSummary,
  type SplitCandidate,
} from '../api/types';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { MarkdownView } from '../components/MarkdownView';
import { CardEditor } from '../components/CardEditor';
import { CandidateEditor } from '../components/CandidateEditor';
import { statusClass } from './RequirementsView';
import { ddlDisplay } from '../ddl';
import { Pagination, usePagination } from '../components/Pagination';

interface Props {
  mode: 'new' | 'edit';
  id?: string;
  /** List-row summary: lets the header/summary card render instantly while the full detail loads. */
  summary?: RequirementSummary | null;
  projects: ProjectSummary[];
  /** For mode="new": preselect this project (when created from a project's requirement tab). */
  defaultProjectId?: string;
  onCreated?: (id: string) => void;
  onOpenProject: (projectId: string, tab?: string) => void;
  /** Open this requirement's own DAG editor (start/end nodes, cards, edge failure policies). */
  onOpenRequirementDag?: (requirementId: string) => void;
  onChanged?: () => void;
}

interface UiMessage {
  kind: 'ok' | 'err' | 'info';
  text: string;
  issues?: BoardIssue[];
}

function newSteps(): RequirementDetailData['steps'] {
  return REQUIREMENT_STATUS_ORDER.map((key, i) => ({ key, label: REQUIREMENT_STATUS_LABELS[key], done: false, active: i === 0 }));
}

/** Same step derivation as core/requirement/status.ts stepStates, for the pre-detail summary render. */
function stepsForStatus(status: RequirementStatus): RequirementDetailData['steps'] {
  const idx = REQUIREMENT_STATUS_ORDER.findIndex((key) => key === status);
  return REQUIREMENT_STATUS_ORDER.map((key, i) => ({
    key,
    label: REQUIREMENT_STATUS_LABELS[key],
    done: i < idx,
    active: i === idx,
  }));
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function deriveTitleFromMarkdown(text: string, fileName?: string): string {
  const m = text.match(/^#\s+(.+?)\s*$/m);
  if (m) return m[1].trim();
  if (fileName) return fileName.replace(/\.(md|markdown|txt)$/i, '').trim();
  return '';
}

export function RequirementDetail({ mode, id, summary, projects, defaultProjectId, onCreated, onOpenProject, onOpenRequirementDag, onChanged }: Props) {
  const isNew = mode === 'new';
  const cachedDetail = !isNew && id ? getCachedRequirement(id) : null;
  const cachedBranches = !isNew && id ? getCachedRequirementBranches(id) : null;
  const [detail, setDetail] = useState<RequirementDetailData | null>(cachedDetail);
  const [loading, setLoading] = useState(!isNew && !cachedDetail);
  const [notFound, setNotFound] = useState(false);
  const [title, setTitle] = useState(() => cachedDetail?.title ?? '');
  const [projectId, setProjectId] = useState(() => {
    if (defaultProjectId && projects.some((p) => p.id === defaultProjectId)) return defaultProjectId;
    return projects[0]?.id ?? '';
  });
  const [content, setContent] = useState(() => cachedDetail?.content ?? '');
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const phaseRef = useRef(cachedDetail ? `${cachedDetail.status}|${cachedDetail.aiState}|${cachedDetail.updatedAt}` : '');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<UiMessage | null>(null);
  const [importMd, setImportMd] = useState('');
  const [importIssues, setImportIssues] = useState<BoardIssue[]>([]);
  const [editingCard, setEditingCard] = useState<LinkedCardInfo | null>(null);
  const [editingCandidate, setEditingCandidate] = useState<SplitCandidate | null>(null);
  const [selection, setSelection] = useState<Record<number, boolean>>({});
  const [copied, setCopied] = useState(false);
  // Manual DDL (deadline) editor — independent of the requirement status machine.
  const [ddlEditing, setDdlEditing] = useState(false);
  const [ddlInput, setDdlInput] = useState('');
  const [ddlSaving, setDdlSaving] = useState(false);
  const [ddlError, setDdlError] = useState<string | null>(null);
  const [linkedQuery, setLinkedQuery] = useState('');
  const [linkedProgressQuery, setLinkedProgressQuery] = useState('');
  const [candidateQuery, setCandidateQuery] = useState('');
  const [splitRefreshing, setSplitRefreshing] = useState(false);
  const [splitCheckedAt, setSplitCheckedAt] = useState('');

  // Branch management (select / create / merge git branch for this requirement)
  const [branchInfo, setBranchInfo] = useState<RequirementBranchesView | null>(cachedBranches);
  const [branchLoading, setBranchLoading] = useState(!isNew && !!id && !cachedBranches);
  const [branchError, setBranchError] = useState<string | null>(null);
  const [branchBusy, setBranchBusy] = useState<string | null>(null);
  const [branchModal, setBranchModal] = useState<'create' | 'merge' | null>(null);
  const [branchModalError, setBranchModalError] = useState<string | null>(null);
  const [branchModalIssues, setBranchModalIssues] = useState<BoardIssue[]>([]);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchFrom, setNewBranchFrom] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [mergeMode, setMergeMode] = useState<'no-ff' | 'ff-only'>('no-ff');

  useEffect(() => {
    if (isNew && !projectId && projects.length) setProjectId(projects[0].id);
  }, [isNew, projectId, projects]);
  useEffect(() => {
    if (isNew && defaultProjectId && projects.some((p) => p.id === defaultProjectId)) {
      setProjectId((curr) => (curr === defaultProjectId ? curr : defaultProjectId));
    }
  }, [isNew, defaultProjectId, projects]);

  const syncDetail = useCallback((d: RequirementDetailData, opts: { resetEditor?: boolean; keepEditor?: boolean } = {}) => {
    rememberRequirement(d);
    const phase = `${d.status}|${d.aiState}|${d.updatedAt}`;
    const phaseChanged = phase !== phaseRef.current;
    phaseRef.current = phase;
    setDetail(d);
    if (opts.keepEditor) return;
    if (opts.resetEditor || phaseChanged || !dirtyRef.current) {
      setTitle(d.title);
      setContent(d.content);
      setDirty(false);
    }
  }, []);

  // Poll detail while editing: reflects AI optimize completion, card progress, derived 开发完毕
  useEffect(() => {
    if (isNew || !id) return;
    let alive = true;
    const tick = async () => {
      try {
        const d = await fetchRequirement(id);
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
    const timer = setInterval(tick, 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [isNew, id, syncDetail]);

  /** Immediately re-read the requirement (and its split-result.md) instead of waiting for the next poll. */
  const refreshSplitResult = useCallback(async () => {
    if (isNew || !id || splitRefreshing) return;
    setSplitRefreshing(true);
    try {
      const d = await fetchRequirement(id);
      syncDetail(d);
      setNotFound(false);
      setLoading(false);
    } catch (e: any) {
      if (String(e?.message ?? '').includes('不存在')) setNotFound(true);
      else setMessage({ kind: 'err', text: `刷新拆卡结果失败：${e?.message ?? e}` });
    } finally {
      setSplitRefreshing(false);
      setSplitCheckedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
    }
  }, [isNew, id, splitRefreshing, syncDetail]);

  const loadBranches = useCallback(async () => {
    if (isNew || !id) return;
    setBranchLoading(true);
    try {
      const b = await fetchRequirementBranches(id);
      setBranchInfo(b);
      setBranchError(null);
    } catch (e: any) {
      setBranchError(e?.message ?? String(e));
    } finally {
      setBranchLoading(false);
    }
  }, [isNew, id]);

  useEffect(() => {
    if (isNew || !id) {
      setBranchInfo(null);
      setBranchError(null);
      setBranchModal(null);
      return;
    }
    const cached = getCachedRequirementBranches(id);
    setBranchInfo(cached);
    setBranchError(null);
    setBranchModal(null);
    setBranchLoading(!cached);
    void loadBranches();
  }, [isNew, id, loadBranches]);

  // Candidate cards parsed from split-result.md; default selection = cards that pass validation.
  const splitCandidates = detail?.splitResult?.candidates ?? [];
  const candidateSig = splitCandidates.map((c, i) => `${i}:${c.id}:${c.ok ? 1 : 0}`).join('|');
  useEffect(() => {
    setSelection((prev) => {
      const next: Record<number, boolean> = {};
      let changed = false;
      splitCandidates.forEach((c, i) => {
        next[i] = prev[i] !== undefined ? prev[i] : c.ok;
        if (prev[i] === undefined) changed = true;
      });
      if (Object.keys(prev).length !== Object.keys(next).length) changed = true;
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidateSig]);
  const selectedCandidates = splitCandidates.filter((_c, i) => !!selection[i]);

  const handleResult = async (res: { status: number; body: any }, okText: string | ((b: any) => string)): Promise<any> => {
    const b = res.body;
    if (res.status >= 200 && res.status < 300 && b?.ok !== false) {
      if (b?.detail) syncDetail(b.detail, { resetEditor: true });
      setMessage({ kind: 'ok', text: typeof okText === 'function' ? okText(b) : okText });
      onChanged?.();
      return b;
    }
    setMessage({
      kind: 'err',
      text: `${b?.error ?? `操作失败（HTTP ${res.status}）`}${b?.hint ? ` — ${b.hint}` : ''}`,
      issues: b?.issues ?? [],
    });
    return null;
  };

  const doSaveDraft = async () => {
    if (!title.trim()) {
      setMessage({ kind: 'err', text: '请填写需求标题' });
      return;
    }
    if (isNew && !projectId) {
      setMessage({ kind: 'err', text: '工作台里没有可用项目，无法创建需求' });
      return;
    }
    setBusy('save');
    setMessage(null);
    try {
      if (isNew) {
        const res = await createRequirement({ title: title.trim(), project: projectId, content, sourceName });
        setBusy(null);
        const b = await handleResult(res, (bb) => `已保存为草稿 ${bb.detail.id}（${bb.detail.folderPath}/requirement.md）`);
        if (b?.detail?.id && onCreated) onCreated(b.detail.id);
      } else if (id) {
        const res = await saveRequirement(id, { title: title.trim(), content });
        setBusy(null);
        await handleResult(res, '已保存修改');
      }
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `保存失败：${e?.message ?? e}` });
    }
  };

  const doSaveAndOptimize = async () => {
    if (!title.trim()) {
      setMessage({ kind: 'err', text: '请填写需求标题后再发送 AI 优化' });
      return;
    }
    if (isNew && !projectId) {
      setMessage({ kind: 'err', text: '工作台里没有可用项目，无法创建需求' });
      return;
    }
    setBusy('ai');
    setMessage(null);
    try {
      if (isNew) {
        const created = await createRequirement({ title: title.trim(), project: projectId, content, sourceName });
        if (created.status !== 200 || !created.body?.ok) {
          setBusy(null);
          await handleResult(created, '');
          return;
        }
        const newId: string = created.body.detail.id;
        const opt = await optimizeRequirement(newId, { title: title.trim(), content });
        setBusy(null);
        if (opt.status !== 200 || !opt.body?.ok) {
          await handleResult(opt, '');
          onChanged?.();
          if (onCreated) onCreated(newId);
          return;
        }
        onChanged?.();
        if (onCreated) onCreated(newId);
        return;
      }
      if (id) {
        const res = await optimizeRequirement(id, { title: title.trim(), content });
        setBusy(null);
        await handleResult(res, '已发送 AI 优化，完成后会在这里显示优化结果，请人工审阅');
      }
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `AI 优化失败：${e?.message ?? e}` });
    }
  };

  const doConfirm = async () => {
    if (!id) return;
    setBusy('confirm');
    setMessage(null);
    try {
      const res = await confirmRequirement(id, { title: title.trim(), content, by: detail?.owner || '看板用户' });
      setBusy(null);
      await handleResult(res, '需求已人工确认。下一步：提交 Agent 拆卡。');
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `确认失败：${e?.message ?? e}` });
    }
  };

  const doSplit = async () => {
    if (!id) return;
    setBusy('split');
    setMessage(null);
    try {
      const res = await splitRequirement(id);
      setBusy(null);
      await handleResult(res, '已生成拆卡指令包：把指令交给 Agent 拆解任务卡；Agent 把结果写入 split-result.md 后，下方会自动列出候选任务卡，直接勾选导入即可（无需复制粘贴）。');
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `提交拆卡失败：${e?.message ?? e}` });
    }
  };

  const doImportCards = async () => {
    if (!id) return;
    if (!importMd.trim()) {
      setMessage({ kind: 'err', text: '请先粘贴或上传拆卡结果（多卡 Markdown）' });
      return;
    }
    setBusy('import');
    setMessage(null);
    setImportIssues([]);
    try {
      const res = await importRequirementCards(id, { markdown: importMd });
      setBusy(null);
      if (res.status === 200 && res.body?.ok) {
        syncDetail(res.body.detail, { resetEditor: true });
        setImportMd('');
        setImportIssues([]);
        setMessage({
          kind: 'ok',
          text: `已导入 ${res.body.count} 张任务卡到 ${res.body.detail.projectFolder}/.gatelane/cards/（${res.body.results
            .map((r: any) => r.id)
            .join('、')}）。请逐张审阅/编辑并编排 DAG，然后点击「开始执行」。`,
        });
        onChanged?.();
      } else {
        const issues: BoardIssue[] = res.body?.issues ?? [];
        setImportIssues(issues);
        setMessage({ kind: 'err', text: res.body?.error ?? `导入失败（HTTP ${res.status}）`, issues });
      }
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `导入失败：${e?.message ?? e}` });
    }
  };

  const doImportSelected = async () => {
    if (!id) return;
    const picked = splitCandidates.filter((_c, i) => !!selection[i]);
    const bad = picked.filter((c) => !c.ok);
    if (bad.length) {
      setMessage({
        kind: 'err',
        text: `所选中包含校验未通过的任务卡（${bad.map((c) => c.id || '(无 ID)').join('、')}）：请先点「编辑」修正，或取消勾选后再导入。`,
      });
      return;
    }
    const ids = [...new Set(picked.map((c) => c.id).filter(Boolean))];
    if (!ids.length) {
      setMessage({ kind: 'err', text: '请至少勾选一张校验通过的任务卡' });
      return;
    }
    setBusy('import');
    setMessage(null);
    setImportIssues([]);
    try {
      const res = await importRequirementCards(id, { selected: ids });
      setBusy(null);
      if (res.status === 200 && res.body?.ok) {
        syncDetail(res.body.detail, { resetEditor: true });
        setSelection({});
        setMessage({
          kind: 'ok',
          text: `已导入 ${res.body.count} 张任务卡（${res.body.results.map((r: any) => r.id).join('、')}）到 ${res.body.detail.projectFolder}/.gatelane/cards/。请继续审阅/编辑任务卡并编排 DAG，然后点击「开始执行」。`,
        });
        onChanged?.();
      } else {
        const issues: BoardIssue[] = res.body?.issues ?? [];
        setImportIssues(issues);
        setMessage({ kind: 'err', text: res.body?.error ?? `导入失败（HTTP ${res.status}）`, issues });
      }
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `导入失败：${e?.message ?? e}` });
    }
  };

  const doStart = async () => {
    if (!id) return;
    setBusy('start');
    setMessage(null);
    try {
      const res = await startRequirement(id);
      setBusy(null);
      if (res.status === 200 && res.body?.ok) {
        syncDetail(res.body.detail, { resetEditor: true });
        const promoted = (res.body.promoted ?? []).join('、') || '无';
        const next = (res.body.next ?? [])
          .map((n: any) => `${n.id}（Wave ${n.wave}${n.critical ? ' ★' : ''}）`)
          .join('、') || '暂无';
        setMessage({
          kind: 'ok',
          text: `需求已进入「开发中」：新置为 ready 的卡 ${promoted}。下一步可派单：${next}。可让 Agent 执行 gatelane next / dispatch，或打开项目管理跟进。`,
        });
        onChanged?.();
      } else {
        setMessage({ kind: 'err', text: res.body?.error ?? '开始执行校验未通过', issues: res.body?.issues ?? [] });
      }
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `开始执行失败：${e?.message ?? e}` });
    }
  };

  const doComplete = async () => {
    if (!id) return;
    setBusy('complete');
    setMessage(null);
    try {
      const res = await completeRequirement(id);
      setBusy(null);
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        syncDetail(res.body.detail, { resetEditor: true });
        setMessage({ kind: 'ok', text: '需求已确认开发完毕：所有任务卡均已验收完毕并由人验证通过。' });
        onChanged?.();
      } else {
        if (res.body?.detail) syncDetail(res.body.detail);
        setMessage({ kind: 'err', text: res.body?.error ?? `确认失败（HTTP ${res.status}）`, issues: res.body?.issues ?? [] });
      }
    } catch (e: any) {
      setBusy(null);
      setMessage({ kind: 'err', text: `确认开发完毕失败：${e?.message ?? e}` });
    }
  };

  const onDocFile = async (name: string, text: string) => {
    setContent(text.replace(/\r\n/g, '\n'));
    setDirty(true);
    setSourceName(name);
    if (!title.trim()) {
      const derived = deriveTitleFromMarkdown(text, name);
      if (derived) setTitle(derived);
    }
    setMessage({ kind: 'info', text: `已载入文件 ${name}（${text.length} 字符），记得保存草稿或发送 AI 优化。` });
  };

  const onImportFile = async (name: string, text: string) => {
    setImportMd(text.replace(/\r\n/g, '\n'));
    setImportIssues([]);
    setMessage({ kind: 'info', text: `已载入拆卡结果 ${name}（${text.length} 字符），请点击「导入任务卡」。` });
  };

  const copyPacket = async () => {
    if (!detail?.splitPacket) return;
    try {
      await navigator.clipboard.writeText(detail.splitPacket);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setMessage({ kind: 'err', text: '复制失败，请手动全选复制拆卡指令包内容' });
    }
  };

  const downloadPacket = () => {
    if (!detail?.splitPacket) return;
    const blob = new Blob([detail.splitPacket], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `split-packet-${detail.id}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // ---------------- branch management actions ----------------

  const afterBranchChange = async (nextDetail?: RequirementDetailData | null) => {
    if (nextDetail) syncDetail(nextDetail, { keepEditor: true });
    await loadBranches();
    onChanged?.();
  };

  const applyBranch = async (next: string | null) => {
    if (!id || branchBusy) return;
    setBranchBusy('select');
    setMessage(null);
    try {
      const res = await setRequirementBranch(id, next);
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        setMessage({
          kind: 'ok',
          text: next ? `已为需求选择分支：${next}` : '已清除需求关联的分支（不会删除 Git 分支）',
        });
        await afterBranchChange(res.body.detail);
      } else {
        setMessage({
          kind: 'err',
          text: `${res.body?.error ?? `设置分支失败（HTTP ${res.status}）`}${res.body?.hint ? ` — ${res.body.hint}` : ''}`,
          issues: res.body?.issues ?? [],
        });
      }
    } catch (e: any) {
      setMessage({ kind: 'err', text: `设置分支失败：${e?.message ?? e}` });
    } finally {
      setBranchBusy(null);
    }
  };

  const openCreateBranch = () => {
    if (!branchInfo) return;
    const fromDefault = branchInfo.branches.some((b) => b.name === branchInfo.baseBranch)
      ? branchInfo.baseBranch
      : branchInfo.currentBranch ?? branchInfo.branches[0]?.name ?? '';
    setNewBranchName(`feat/${id ?? 'requirement'}`);
    setNewBranchFrom(fromDefault);
    setBranchModal('create');
    setBranchModalError(null);
    setBranchModalIssues([]);
  };

  const submitCreateBranch = async () => {
    if (!id || branchBusy) return;
    const name = newBranchName.trim();
    if (!name) {
      setBranchModalError('请填写分支名称');
      return;
    }
    setBranchBusy('create');
    setBranchModalError(null);
    setBranchModalIssues([]);
    try {
      const res = await createRequirementBranch(id, { name, ...(newBranchFrom ? { from: newBranchFrom } : {}) });
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        const createdName = String(res.body.branch ?? name);
        const from = String(res.body.from ?? newBranchFrom ?? 'HEAD');
        setBranchModal(null);
        setMessage({ kind: 'ok', text: `已创建分支 ${createdName}（基于 ${from}）并关联到需求` });
        await afterBranchChange(res.body.detail);
      } else {
        setBranchModalError(res.body?.error ?? `创建分支失败（HTTP ${res.status}）`);
        setBranchModalIssues(res.body?.issues ?? []);
      }
    } catch (e: any) {
      setBranchModalError(`创建分支失败：${e?.message ?? e}`);
    } finally {
      setBranchBusy(null);
    }
  };

  const openMergeBranch = () => {
    if (!branchInfo?.requirementBranch) return;
    const source = branchInfo.requirementBranch;
    const others = branchInfo.branches.filter((b) => b.name !== source);
    const targetDefault = branchInfo.defaultTarget && branchInfo.defaultTarget !== source ? branchInfo.defaultTarget : others[0]?.name ?? '';
    setMergeTarget(targetDefault);
    setMergeMode('no-ff');
    setBranchModal('merge');
    setBranchModalError(null);
    setBranchModalIssues([]);
  };

  const submitMergeBranch = async () => {
    if (!id || branchBusy || !branchInfo?.requirementBranch) return;
    const source = branchInfo.requirementBranch;
    if (!mergeTarget) {
      setBranchModalError('请选择目标分支');
      return;
    }
    if (mergeTarget === source) {
      setBranchModalError('源分支与目标分支不能相同');
      return;
    }
    setBranchBusy('merge');
    setBranchModalError(null);
    setBranchModalIssues([]);
    try {
      const res = await mergeRequirementBranch(id, { source, target: mergeTarget, mode: mergeMode });
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        const commit = res.body.merge?.commit ? String(res.body.merge.commit).slice(0, 7) : '';
        setBranchModal(null);
        setMessage({ kind: 'ok', text: `已将分支 ${source} 合并到 ${mergeTarget}${commit ? `（合并提交 ${commit}）` : ''}` });
        await afterBranchChange(res.body.detail);
      } else {
        setBranchModalError(res.body?.error ?? `合并分支失败（HTTP ${res.status}）`);
        setBranchModalIssues(res.body?.issues ?? []);
      }
    } catch (e: any) {
      setBranchModalError(`合并分支失败：${e?.message ?? e}`);
    } finally {
      setBranchBusy(null);
    }
  };

  const startDdlEdit = () => {
    setDdlInput(String(detail?.ddl ?? summary?.ddl ?? ''));
    setDdlError(null);
    setDdlEditing(true);
  };

  const saveDdl = async (value?: string | null) => {
    if (!id || ddlSaving) return;
    const next = value === undefined ? ddlInput.trim() : String(value ?? '').trim();
    setDdlSaving(true);
    setDdlError(null);
    try {
      const res = await setRequirementDdl(id, next || null);
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        syncDetail(res.body.detail as RequirementDetailData, { keepEditor: true });
        setDdlEditing(false);
        setMessage({ kind: 'ok', text: next ? `已设置 DDL（截止时间）：${next}` : '已清除 DDL（截止时间）' });
        onChanged?.();
      } else {
        setDdlError(res.body?.error ?? `保存 DDL 失败（HTTP ${res.status}）`);
      }
    } catch (e: any) {
      setDdlError(`保存 DDL 失败：${e?.message ?? e}`);
    } finally {
      setDdlSaving(false);
    }
  };

  // Linked-card lists (review list + progress list) share the same paging helpers.
  const linkedAll = !isNew && detail ? detail.linkedCards : [];
  const matchLinked = (c: LinkedCardInfo, qRaw: string): boolean => {
    const q = qRaw.trim().toLowerCase();
    if (!q) return true;
    return [c.id, c.title, c.type, c.size, c.risk, c.status, ...(c.writeScope ?? []), ...(c.dependsOn ?? [])]
      .join('\n')
      .toLowerCase()
      .includes(q);
  };
  const candidateRows = splitCandidates
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => {
      const q = candidateQuery.trim().toLowerCase();
      if (!q) return true;
      return [c.id, c.title, c.type, c.size, c.risk, ...(c.dependsOn ?? []), ...(c.writeScope ?? [])]
        .join('\n')
        .toLowerCase()
        .includes(q);
    });
  const candidatePager = usePagination(candidateRows.length, `${id ?? ''}|${candidateQuery.trim()}|${candidateSig}`, 10);
  const pagedCandidateRows = candidateRows.slice(candidatePager.start, candidatePager.end);
  const filteredLinkedReview = linkedAll.filter((c) => matchLinked(c, linkedQuery));
  const linkedReviewPager = usePagination(filteredLinkedReview.length, `${id ?? ''}|${linkedQuery.trim()}`, 10);
  const pagedLinkedReview = filteredLinkedReview.slice(linkedReviewPager.start, linkedReviewPager.end);
  const filteredLinkedProgress = linkedAll.filter((c) => matchLinked(c, linkedProgressQuery));
  const linkedProgressPager = usePagination(filteredLinkedProgress.length, `${id ?? ''}|${linkedProgressQuery.trim()}`, 10);
  const pagedLinkedProgress = filteredLinkedProgress.slice(linkedProgressPager.start, linkedProgressPager.end);

  // Header data: full detail wins, otherwise fall back to the list summary so the
  // page paints immediately while the detail request is still in flight.
  const overview: RequirementSummary | RequirementDetailData | null = isNew ? null : detail ?? summary ?? null;

  if (notFound) {
    return (
      <div className="req-detail">
        <div className="empty-state">需求不存在或已被移除：{id}</div>
      </div>
    );
  }
  if (!isNew && loading && !detail && !overview) {
    return <div className="loading">正在读取需求…</div>;
  }

  const status: RequirementStatus = isNew ? 'draft' : overview?.status ?? 'draft';
  const steps = isNew ? newSteps() : detail ? detail.steps : overview ? stepsForStatus(overview.status) : newSteps();
  const baseStatus: RequirementStatus = isNew ? 'draft' : overview?.baseStatus ?? 'draft';
  const allowedSave = isNew || !!detail?.allowed.save;
  const aiRunning = !isNew && detail?.status === 'ai_review' && detail?.aiState === 'running';
  const aiDone = !isNew && detail?.status === 'ai_review' && detail?.aiState === 'done';
  const aiFailed = !isNew && detail?.status === 'ai_review' && detail?.aiState === 'failed';
  const editableDoc = isNew || baseStatus === 'draft' || aiDone || aiFailed;
  const readOnlyDoc = !isNew && !editableDoc;
  const linked = detail?.linkedCards ?? [];
  // A freshly-created empty split-result.md still counts as "splitting"; only a parsed result (or non-empty malformed file) is ready.
  const splitReady = !!detail?.splitResult?.exists && (splitCandidates.length > 0 || (detail?.splitResult?.markdown ?? '').trim().length > 0);
  const projectBase = detail ? projectApiBase(detail.project) : '';
  const canSave = !busy && allowedSave && !aiRunning;

  return (
    <div className="req-detail">
      <div className="req-breadcrumb">
        {!isNew && overview ? (
          <>
            <span className="req-id">{overview.id}</span>
            <span className={statusClass(status)}>{overview.statusLabel}</span>
            {overview.branch ? (
              <span className="folder-chip req-branch-chip" title="需求关联的 Git 分支">
                ⎇ {overview.branch}
              </span>
            ) : null}
            {overview.ddl ? (
              <span className={`folder-chip req-ddl-chip req-ddl-${ddlDisplay(overview.ddl).tone}`} title="需求截止时间（DDL）">
                DDL {overview.ddl}
              </span>
            ) : null}
            <span className="folder-chip">📁 {overview.projectFolder}</span>
            {detail ? <span className="folder-chip muted-chip">需求目录：{detail.folderPath}</span> : null}
            <span className="muted">更新于 {fmtTime(overview.updatedAt)}</span>
            {overview.sourceName ? <span className="muted">来源文件：{overview.sourceName}</span> : null}
            <a className="btn btn-sm" href={exportRequirementUrl(overview.id)} download title="下载需求 Markdown（含 frontmatter 与正文）">
              ⬇ 下载需求 .md
            </a>
          </>
        ) : (
          <span className="muted">新建开发需求</span>
        )}
      </div>

      {!isNew && overview ? (
        <section className="req-summary-card">
          <div className="req-summary-head">
            <div className="req-summary-title">
              <h2>{overview.title}</h2>
              <span className={statusClass(status)}>{overview.statusLabel}</span>
              {overview.branch ? (
                <span className="folder-chip req-branch-chip" title="需求关联的 Git 分支">
                  ⎇ {overview.branch}
                </span>
              ) : null}
            </div>
            <div className="req-summary-chips">
              <span className="chip">
                任务卡 {overview.progress.done}/{overview.progress.total} 验收完毕
              </span>
              <span className="chip">完成 {overview.progress.percent}%</span>
            </div>
          </div>
          <p className={`req-summary-desc ${overview.preview ? '' : 'muted'}`}>{overview.preview || '暂无需求描述'}</p>
          <div className="req-summary-progress">
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.max(0, Math.min(100, overview.progress.percent))}%` }} />
            </div>
            <span className="muted req-summary-progress-text">
              待办 {overview.progress.todo} · 进行中 {overview.progress.inProgress} · 阻塞 {overview.progress.blocked} · 已验收 {overview.progress.done}
            </span>
          </div>
          <div className="req-summary-grid">
            <div className="req-summary-item">
              <span className="muted">所属项目</span>
              <span>
                {overview.projectName} <code>{overview.projectFolder}</code>
              </span>
            </div>
            <div className="req-summary-item">
              <span className="muted">需求来源</span>
              <span>{overview.sourceName || '手工创建'}</span>
            </div>
            <div className="req-summary-item">
              <span className="muted">创建时间</span>
              <span>{fmtTime(overview.createdAt)}</span>
            </div>
            <div className="req-summary-item">
              <span className="muted">最近更新</span>
              <span>{fmtTime(overview.updatedAt)}</span>
            </div>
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
                {overview.ddl ? (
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
                {overview.ddl ? (
                  <span className={`req-ddl-value req-ddl-${ddlDisplay(overview.ddl).tone}`}>
                    {overview.ddl}
                    <span className="req-ddl-status">{ddlDisplay(overview.ddl).label}</span>
                  </span>
                ) : (
                  <span className="muted">未设置</span>
                )}
                <button className="btn btn-sm" onClick={startDdlEdit}>
                  {overview.ddl ? '✎ 修改 DDL' : '✎ 手动填写 DDL'}
                </button>
              </>
            )}
          </div>
        </section>
      ) : null}

      <div className="req-stepper">
        {steps.map((s, i) => (
          <div key={s.key} className={`step ${s.active ? 'step-active' : s.done ? 'step-done' : ''}`}>
            <span className="step-dot">{s.done ? '✓' : i + 1}</span>
            <span className="step-label">{s.label}</span>
            {i < steps.length - 1 ? <span className="step-line" /> : null}
          </div>
        ))}
      </div>

      {!isNew && detail ? <div className="req-hint-line">{detail.nextHint}</div> : null}

      {!isNew && detail ? (
        <section className="req-branch-card">
          <div className="req-branch-head">
            <div className="req-branch-title">
              <b>分支管理</b>
              {branchInfo?.requirementBranch ? (
                <span className={`folder-chip req-branch-current ${branchInfo.isGitRepo && !branchInfo.requirementBranchExists ? 'req-branch-missing' : ''}`}>
                  ⎇ {branchInfo.requirementBranch}
                </span>
              ) : (
                <span className="badge">未关联分支</span>
              )}
              {branchInfo && !branchInfo.isGitRepo ? <span className="badge">非 Git 仓库</span> : null}
              {branchInfo?.isGitRepo && branchInfo.requirementBranch && !branchInfo.requirementBranchExists ? <span className="badge badge-risk-high">分支不存在</span> : null}
              {branchInfo?.isGitRepo && branchInfo.mergedIntoBase ? <span className="badge">已合并入 {branchInfo.baseBranch}</span> : null}
            </div>
            <div className="req-branch-actions">
              <button className="btn btn-sm" onClick={() => void loadBranches()} disabled={branchLoading || !!branchBusy}>
                {branchLoading ? '刷新中…' : '刷新分支'}
              </button>
              <button className="btn btn-sm" onClick={openCreateBranch} disabled={!branchInfo?.isGitRepo || !!branchBusy}>
                ＋ 新建分支
              </button>
              <button
                className="btn btn-sm"
                onClick={openMergeBranch}
                disabled={!branchInfo?.isGitRepo || !branchInfo?.requirementBranch || !branchInfo?.mergeReady || branchBusy === 'merge'}
                title={
                  !branchInfo?.requirementBranch
                    ? '请先为需求选择或新建分支'
                    : !branchInfo?.mergeReady
                      ? `所有关联任务卡验收完毕并人工验证后才允许合并分支${branchInfo?.mergeBlockers[0] ? `：${branchInfo.mergeBlockers[0]}` : ''}`
                      : '将需求分支合并到目标分支'
                }
              >
                合并分支
              </button>
            </div>
          </div>
          {branchError ? <div className="req-msg req-msg-err">读取分支信息失败：{branchError}</div> : null}
          {branchInfo && !branchInfo.isGitRepo ? (
            <div className="muted req-branch-note">
              项目所在目录不是 Git 仓库，无法选择/新建/合并分支，也无法开始执行（每个需求都需关联有效 Git 分支）；可在项目目录执行 git init 并完成首次提交后点「刷新分支」。
            </div>
          ) : branchInfo ? (
            <>
              <div className="req-branch-row">
                <label className="req-branch-select-label">
                  <span className="muted">需求分支</span>
                  <select
                    className="text-input req-branch-select"
                    value={branchInfo.requirementBranch ?? ''}
                    disabled={!!branchBusy || (branchInfo.branches.length === 0 && !branchInfo.requirementBranch)}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v !== (branchInfo.requirementBranch ?? '')) void applyBranch(v || null);
                    }}
                  >
                    <option value="">— 选择分支 —</option>
                    {branchInfo.branches.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.name}
                        {b.current ? '（当前工作区）' : ''}
                        {b.isBase ? '（默认分支）' : ''}
                      </option>
                    ))}
                    {branchInfo.requirementBranch && !branchInfo.requirementBranchExists ? (
                      <option value={branchInfo.requirementBranch}>{branchInfo.requirementBranch}（不存在）</option>
                    ) : null}
                  </select>
                </label>
                {branchInfo.requirementBranch ? (
                  <button className="btn btn-sm" onClick={() => void applyBranch(null)} disabled={!!branchBusy} title="仅清除需求与分支的关联，不删除 Git 分支">
                    清除关联
                  </button>
                ) : null}
                {branchInfo.isGitRepo && branchInfo.branches.length === 0 ? (
                  <span className="muted req-branch-meta">仓库还没有提交或分支，请先在项目仓库完成首次提交。</span>
                ) : null}
                {branchInfo.currentBranch ? (
                  <span className="req-branch-meta muted">
                    当前工作区：<code>{branchInfo.currentBranch}</code>
                    {branchInfo.worktreeDirty ? '（有未提交改动）' : ''}
                  </span>
                ) : null}
                {branchInfo.ahead !== null && branchInfo.behind !== null && branchInfo.requirementBranchExists ? (
                  <span className="req-branch-meta muted">
                    相对默认分支 <code>{branchInfo.baseBranch}</code>：领先 {branchInfo.ahead} · 落后 {branchInfo.behind}
                  </span>
                ) : null}
              </div>
              {(() => {
                const cur = branchInfo.requirementBranch ? branchInfo.branches.find((b) => b.name === branchInfo.requirementBranch) : null;
                return cur?.lastCommit ? (
                  <div className="req-branch-commit muted">
                    最近提交：<code>{cur.lastCommit.sha}</code> {cur.lastCommit.subject || '（无提交说明）'}
                    {cur.lastCommit.date ? ` · ${fmtTime(cur.lastCommit.date)}` : ''}
                  </div>
                ) : null;
              })()}
              {branchInfo.isGitRepo && !branchInfo.requirementBranch ? (
                <div className="req-branch-gate muted">
                  <span className="badge">需要分支</span> 每个需求都需要新建或选择分支后才能开始执行；所有关联任务卡验收完毕并完成人工验证后才允许合并分支。
                </div>
              ) : null}
              {branchInfo.isGitRepo && branchInfo.requirementBranch ? (
                branchInfo.mergeReady ? (
                  <div className="req-branch-gate req-branch-gate-ok">
                    <span className="badge">合并门禁已通过</span> 关联任务卡已全部验收完毕并通过人工验证（{branchInfo.verifiedCards}/{branchInfo.totalCards}），允许合并分支。
                  </div>
                ) : (
                  <div className="req-branch-gate">
                    <span className="badge badge-risk-high">合并门禁未通过</span> 人工验证 {branchInfo.verifiedCards}/{branchInfo.totalCards} ·{' '}
                    {branchInfo.mergeBlockers[0] ?? '所有关联任务卡必须验收完毕并经人工验证后才允许合并分支'}
                    {branchInfo.mergeBlockers.length > 1 ? `（共 ${branchInfo.mergeBlockers.length} 项未完成）` : ''}
                  </div>
                )
              ) : null}
              <div className="muted req-branch-note">
                分支操作作用于项目仓库（{branchInfo.repoName ?? detail.projectFolder}）；选择分支只建立需求关联，不会自动切换当前工作区分支。合并前必须完成该需求全部关联任务卡的验收与人工验证。
              </div>
            </>
          ) : branchLoading ? (
            <div className="muted">正在读取分支信息…</div>
          ) : null}
        </section>
      ) : null}

      {message ? (
        <div className={`req-msg req-msg-${message.kind}`}>
          <div>{message.text}</div>
          {message.issues?.length ? (
            <ul>
              {message.issues.slice(0, 14).map((i, idx) => (
                <li key={idx}>
                  [{i.rule}] {i.message}
                  {i.hint ? ` — ${i.hint}` : ''}
                </li>
              ))}
              {message.issues.length > 14 ? <li>… 还有 {message.issues.length - 14} 条</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}

      {!isNew && !detail ? (
        <section className="req-card req-detail-loading">
          <span className="spinner" /> 正在读取需求详情…
        </section>
      ) : null}

      {/* ---------------------------------------------------------- document editor / viewer */}
      {isNew || detail ? (
      <section className="req-card">
        {(isNew || editableDoc) ? (
          <>
            <div className="req-form-row">
              <label className="req-field req-field-title">
                <span>需求标题</span>
                <input
                  className="text-input"
                  placeholder="例如：订单导出支持按状态筛选"
                  value={title}
                  readOnly={!allowedSave || aiRunning}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setDirty(true);
                  }}
                />
              </label>
              <label className="req-field req-field-project">
                <span>目标项目（文件夹）</span>
                {isNew ? (
                  <select className="text-input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    {projects.length === 0 ? <option value="">（工作台没有项目）</option> : null}
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.folder} · {p.name}（{p.id}）
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="req-project-fixed">
                    <span className="folder-chip">📁 {detail?.projectFolder}</span>
                    <span className="muted">{detail?.projectName}</span>
                  </div>
                )}
              </label>
            </div>

            {isNew ? (
              <div className="req-editor-tip">
                输入或粘贴 Markdown 文本（支持直接写标题 / 章节 / 列表），也可以上传 .md 文件；然后选择「保存草稿」或「保存并发送 AI 优化」。
              </div>
            ) : null}
            {aiDone ? (
              <div className="req-banner req-banner-info">
                AI 优化已完成（优化器：{detail?.aiOptimizer ?? 'builtin'}，{fmtTime(detail?.aiOptimizedAt)}）。请人工审阅并修改补充内容，确认无误后点击「确认需求」。
              </div>
            ) : null}
            {aiFailed ? (
              <div className="req-banner req-banner-error">
                AI 优化失败：{detail?.aiError ?? '未知错误'}。你可以直接修改文档后「重试 AI 优化」，或继续编辑。
              </div>
            ) : null}
            {aiRunning ? (
              <div className="req-banner req-banner-wait">
                <span className="spinner" /> AI 正在优化补充需求文档，请稍候…（完成后会自动显示在这里）
              </div>
            ) : null}

            <MarkdownEditor
              value={content}
              onChange={(v) => {
                setContent(v);
                setDirty(true);
              }}
              readOnly={aiRunning}
              placeholder={'# 需求标题\n\n写下背景、目标、验收标准等（Markdown）…'}
              onFile={allowedSave && !aiRunning ? onDocFile : undefined}
              onFileError={(m) => setMessage({ kind: 'err', text: m })}
              minHeight={300}
            />

            <div className="req-actions">
              {isNew || baseStatus === 'draft' ? (
                <>
                  <button className="btn" onClick={doSaveDraft} disabled={!canSave}>
                    {busy === 'save' ? '保存中…' : '保存草稿'}
                  </button>
                  <button className="btn btn-primary" onClick={doSaveAndOptimize} disabled={!canSave}>
                    {busy === 'ai' ? '发送中…' : '保存并发送 AI 优化'}
                  </button>
                </>
              ) : null}
              {!isNew && detail?.status === 'ai_review' ? (
                <>
                  <button className="btn" onClick={doSaveDraft} disabled={!canSave}>
                    {busy === 'save' ? '保存中…' : '保存修改'}
                  </button>
                  <button className="btn" onClick={doSaveAndOptimize} disabled={!canSave}>
                    {busy === 'ai' ? '优化中…' : aiFailed ? '重试 AI 优化' : '重新优化'}
                  </button>
                  <button className="btn btn-primary" onClick={doConfirm} disabled={!canSave || !detail?.allowed.confirm || dirty}>
                    {busy === 'confirm' ? '确认中…' : '确认需求（已人工审核）'}
                  </button>
                  {dirty ? <span className="req-dirty-hint">有未保存修改，请先「保存修改」再确认</span> : null}
                  {!dirty && detail?.allowed.confirm === false ? (
                    <span className="req-dirty-hint">{detail.allowedReasons.confirm ?? '暂不可确认'}</span>
                  ) : null}
                </>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <div className="req-readonly-head">
              <div>
                <h2 className="req-readonly-title">{detail?.title}</h2>
                <div className="muted">
                  {detail?.confirmedAt ? `人工确认于 ${fmtTime(detail.confirmedAt)} · ` : ''}
                  文档只读（{detail?.statusLabel}）
                </div>
              </div>
              {!isNew && detail ? (
                <span className="folder-chip muted-chip">文件：{detail.folderPath}/requirement.md</span>
              ) : null}
            </div>
            <div className="req-doc-readonly">
              <MarkdownView content={isNew ? content : detail?.content ?? ''} />
            </div>
          </>
        )}
      </section>
      ) : null}

      {/* ---------------------------------------------------------- confirmed → submit split */}
      {!isNew && detail?.status === 'confirmed' ? (
        <section className="req-card">
          <div className="req-section-head">
            <h3>提交 Agent 拆卡</h3>
            <span className="muted">需求已确认，现在可以生成拆卡指令包，交给 Agent 拆解任务卡</span>
          </div>
          <div className="req-actions">
            <button className="btn btn-primary" onClick={doSplit} disabled={busy !== null}>
              {busy === 'split' ? '生成拆卡指令包中…' : '提交 Agent 拆卡'}
            </button>
            <span className="muted">生成后进入「任务拆分」：复制指令包给 Agent（如 TRAE），再把多卡 Markdown 导入进来</span>
          </div>
        </section>
      ) : null}

      {/* ---------------------------------------------------------- splitting: packet + import + cards + dag/start */}
      {!isNew && detail && baseStatus === 'splitting' ? (
        <>
          <section className="req-card">
            <div className="req-section-head">
              <h3>1. 拆卡指令包（交给 Agent）</h3>
              <span className="muted">
                文件：<code>{detail.splitPacketPath}</code> · 让 Agent 按约束输出多卡 Markdown（每张卡 frontmatter 需含 <code>requirement: {detail.id}</code>）
              </span>
            </div>
            {detail.splitPacket ? (
              <>
                <textarea className="packet-textarea" readOnly value={detail.splitPacket} />
                <div className="req-actions">
                  <button className="btn" onClick={copyPacket}>
                    {copied ? '✓ 已复制' : '复制指令'}
                  </button>
                  <button className="btn" onClick={downloadPacket}>
                    下载 split-packet.md
                  </button>
                  <button
                    className="btn"
                    onClick={doSplit}
                    disabled={busy !== null}
                    title="按最新「需求拆卡」约束重新生成指令包（不会覆盖已有 split-result.md）"
                  >
                    {busy === 'split' ? '生成中…' : '↻ 重新生成指令包'}
                  </button>
                  <span className="muted">也可在 TRAE 中让 Agent 执行 gatelane requirement show {detail.id} 读取本需求与拆卡要求</span>
                </div>
              </>
            ) : (
              <div className="muted">尚未生成拆卡指令包</div>
            )}
          </section>

          <section className="req-card">
            <div className="req-section-head req-section-head-split">
              <h3>2. 拆卡结果（直接勾选导入）</h3>
              <div className="split-head-actions">
                {splitCheckedAt ? <span className="muted split-checked-at">已刷新 {splitCheckedAt}</span> : null}
                <button
                  type="button"
                  className="btn btn-sm split-refresh-btn"
                  onClick={refreshSplitResult}
                  disabled={splitRefreshing}
                  title="立即重新读取拆卡结果"
                >
                  <span className={splitRefreshing ? 'split-refresh-icon spinning' : 'split-refresh-icon'} aria-hidden="true">
                    ↻
                  </span>
                  {splitRefreshing ? '刷新中…' : '刷新'}
                </button>
              </div>
              <span className="muted req-section-desc">
                Agent 拆卡结果写入 <code>{detail.splitResultPath}</code> 后会自动出现在这里；勾选要采用的任务卡，可先点「编辑」修改再导入，无需复制粘贴
              </span>
            </div>
            <div
              className={`split-progress ${splitReady ? 'split-progress-ready' : 'split-progress-running'}`}
              aria-label="拆卡进度"
            >
              <div className="split-progress-head">
                {splitReady ? (
                  <span className="split-progress-label">✓ 拆卡结果已就绪</span>
                ) : (
                  <span className="split-progress-label">
                    <span className="spinner" /> Agent 正在拆解任务卡…
                  </span>
                )}
                <span className="split-progress-count">
                  已拆解 <b>{splitCandidates.length}</b> 张
                  {splitReady ? (
                    <>
                      {' '}
                      · 校验通过 <b className="ok-text">{detail.splitResult.okCount}</b> 张
                      {splitCandidates.length - detail.splitResult.okCount > 0 ? (
                        <>
                          {' '}
                          · <b className="err-text">{splitCandidates.length - detail.splitResult.okCount} 张有问题</b>（默认不勾选，可点「编辑」修正）
                        </>
                      ) : null}
                    </>
                  ) : (
                    <span className="muted"> · 自动检查中</span>
                  )}
                </span>
              </div>
              <div
                className="split-progress-track"
                role="progressbar"
                aria-label="拆卡进度条"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={splitReady ? 100 : undefined}
                aria-valuetext={`已拆解 ${splitCandidates.length} 张`}
              >
                {splitReady ? (
                  <div className="split-progress-fill split-progress-fill-done" style={{ width: '100%' }} />
                ) : (
                  <div className="split-progress-fill split-progress-fill-indeterminate" />
                )}
              </div>
            </div>
            {!splitReady ? (
              <div className="req-waiting">
                <div className="muted">
                  本页不会自动调用 Agent：请把上方拆卡指令包交给 Agent（如 TRAE），要求其把多卡 Markdown 直接写入{' '}
                  <code>{detail.splitResultPath}</code>（或执行 <code>gatelane requirement submit-split {detail.id} &lt;file&gt;</code>）。
                  若 Agent 改用 <code>gatelane card import</code> 直接导入卡片，不会出现在这里；可点第 1 节「重新生成指令包」获取最新约束，页面每
                  1.5 秒自动检查，也可点右上角「刷新」立即读取。
                </div>
                {linked.length > 0 ? (
                  <div className="req-msg req-msg-info">
                    已检测到 {linked.length} 张关联任务卡，但没有 split-result.md：可能已通过 card import
                    直接导入，可先看第 3 节任务卡列表；如仍需候选卡，请按最新指令包重新拆卡。
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <div className="split-summary">
                  <span>
                    {splitCandidates.length - detail.splitResult.okCount > 0 ? (
                      <>
                        <b className="err-text">{splitCandidates.length - detail.splitResult.okCount} 张有问题</b>（默认不勾选，可点「编辑」修正）
                      </>
                    ) : (
                      '全部候选卡已通过 C001–C014 校验，勾选后可导入'
                    )}
                  </span>
                  <span className="split-summary-actions">
                    <button
                      className="btn btn-sm"
                      onClick={() => setSelection(Object.fromEntries(splitCandidates.map((_c, i) => [i, true])))}
                    >
                      全选
                    </button>
                    <button className="btn btn-sm" onClick={() => setSelection({})}>
                      全不选
                    </button>
                  </span>
                </div>
                {splitCandidates.length === 0 ? (
                  <div className="req-msg req-msg-err">
                    拆卡结果中没有可解析的卡片块（需要以 --- frontmatter 开头且包含 id）；请让 Agent 重新输出，或在上方「拆卡指令包」核对约束。
                  </div>
                ) : (
                  <>
                  <div className="list-toolbar">
                    <input
                      className="search-input"
                      placeholder="搜索候选卡 ID / 标题 / 类型 / 依赖 / write_scope…"
                      aria-label="搜索候选任务卡"
                      value={candidateQuery}
                      onChange={(e) => setCandidateQuery(e.target.value)}
                    />
                    <span className="muted list-toolbar-count">
                      共 {splitCandidates.length} 张{splitCandidates.length === 0 ? '' : candidateQuery.trim() ? `，匹配 ${candidateRows.length} 张` : ''}
                    </span>
                  </div>
                  <div className="candidate-list">
                    {pagedCandidateRows.map(({ c, i }) => {
                      const checked = !!selection[i];
                      const errorCount = c.issues.filter((x) => x.level === 'error').length;
                      return (
                        <div key={i} className={`candidate-row ${checked ? 'candidate-selected' : ''} ${!c.ok ? 'candidate-bad' : ''}`}>
                          <label className="candidate-check">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => setSelection((prev) => ({ ...prev, [i]: e.target.checked }))}
                            />
                          </label>
                          <div className="candidate-main">
                            <div className="linked-card-title-line">
                              <span className="card-id">{c.id || '(无 ID)'}</span>
                              <span className="linked-card-title">{c.title || '（未命名）'}</span>
                              <span className="badge">{c.type}</span>
                              <span className="badge">{c.size}</span>
                              <span className={`badge badge-risk-${c.risk}`}>{c.risk}</span>
                              <span className={`status-chip ${c.ok ? 'st-done' : 'st-blocked'}`}>
                                {c.ok ? '✓ 校验通过' : `✗ ${errorCount || 1} 个问题`}
                              </span>
                              {c.isUpdate ? <span className="badge">同需求已有卡 · 导入将覆盖</span> : null}
                            </div>
                            <div className="linked-card-meta">
                              <span>AC {c.acceptanceCount} 条</span>
                              <span>
                                depends_on：<code>{c.dependsOn.length ? c.dependsOn.join(', ') : '—'}</code>
                              </span>
                              <span>
                                write_scope：<code>{c.writeScope.join('、') || '—'}</code>
                              </span>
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
                          </div>
                          <div className="linked-card-actions">
                            <button className="btn btn-sm" onClick={() => setEditingCandidate(c)}>
                              编辑
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {candidateRows.length === 0 ? <div className="muted req-empty-inline">当前搜索条件下没有候选任务卡。</div> : null}
                  </div>
                  {candidateRows.length > 0 ? <Pagination state={candidatePager} unit="张候选卡" className="list-pager" /> : null}
                  </>
                )}
                <div className="req-actions">
                  <button className="btn btn-primary" onClick={doImportSelected} disabled={busy !== null || !splitCandidates.length}>
                    {busy === 'import' ? '校验并导入中…' : `导入所选任务卡（已选 ${selectedCandidates.length} 张）`}
                  </button>
                  <span className="muted">
                    导入前再次执行 C001–C014 校验；写入目录 <code>{detail.projectFolder}/.gatelane/cards/</code>；同一需求再次导入同 ID 卡将覆盖
                  </span>
                </div>
              </>
            )}
            {importIssues.length ? (
              <ul className="req-issue-list">
                {importIssues.slice(0, 14).map((i, idx) => (
                  <li key={idx} className={i.level === 'error' ? 'issue-error' : 'issue-warn'}>
                    [{i.rule}] {i.message}
                    {i.hint ? ` — ${i.hint}` : ''}
                  </li>
                ))}
              </ul>
            ) : null}
            <details className="req-original req-advanced">
              <summary>高级：手动粘贴 / 上传拆卡结果（可选，一般无需使用）</summary>
              <MarkdownEditor
                value={importMd}
                onChange={(v) => {
                  setImportMd(v);
                }}
                onFile={onImportFile}
                onFileError={(m) => setMessage({ kind: 'err', text: m })}
                uploadLabel="上传拆卡结果 .md"
                placeholder={'---\nid: R1\ntitle: ...\ntype: feature\nrequirement: ' + detail.id + '\n---\n\n## 目标与背景\n...'}
                minHeight={180}
              />
              <div className="req-actions">
                <button className="btn" onClick={doImportCards} disabled={busy !== null || !importMd.trim()}>
                  {busy === 'import' ? '校验并导入中…' : '按粘贴内容导入任务卡'}
                </button>
              </div>
            </details>
          </section>

          <section className="req-card">
            <div className="req-section-head">
              <h3>3. 任务卡列表（审核/编辑，已导入 {linked.length} 张）</h3>
              <span className="muted">人工审阅并修改任务卡（标题、AC、write_scope、depends_on 等），校验通过后才会保存；导入后仍可继续编辑</span>
            </div>
            {linked.length === 0 ? (
              <div className="muted req-empty-inline">尚未导入任务卡。导入拆卡结果后，这里会列出生成的卡片供审阅与编辑。</div>
            ) : (
              <>
              <div className="list-toolbar">
                <input
                  className="search-input"
                  placeholder="搜索任务卡 ID / 标题 / 类型 / 状态 / write_scope…"
                  aria-label="搜索已导入任务卡"
                  value={linkedQuery}
                  onChange={(e) => setLinkedQuery(e.target.value)}
                />
                <span className="muted list-toolbar-count">
                  共 {linked.length} 张{linkedQuery.trim() ? `，匹配 ${filteredLinkedReview.length} 张` : ''}
                </span>
              </div>
              <div className="linked-cards">
                {pagedLinkedReview.map((c) => (
                  <div key={c.id} className="linked-card-row">
                    <div className="linked-card-main">
                      <div className="linked-card-title-line">
                        <span className="card-id">{c.id}</span>
                        <span className="linked-card-title">{c.title}</span>
                        <span className="badge">{c.type}</span>
                        <span className="badge">{c.size}</span>
                        <span className={`badge badge-risk-${c.risk}`}>{c.risk}</span>
                        <span className={`status-chip st-${c.status}`} title={c.status}>
                          {CARD_STATUS_LABELS[c.status] ?? c.status}
                        </span>
                        {c.humanVerified ? (
                          <span className="run-pill run-pill-ok" title={c.humanVerification ? `${c.humanVerification.verifiedBy} · ${fmtTime(c.humanVerification.verifiedAt)}` : '已人工验证'}>
                            ✓ 已人工验证
                          </span>
                        ) : null}
                        {!c.ok ? <span className="run-pill run-pill-error">校验未通过</span> : null}
                      </div>
                      <div className="linked-card-meta">
                        <span>
                          depends_on：<code>{c.dependsOn.length ? c.dependsOn.join(', ') : '—'}</code>
                        </span>
                        <span>
                          write_scope：<code>{c.writeScope.join('、')}</code>
                        </span>
                      </div>
                      <div className="linked-card-meta muted">
                        📁 {c.folderPath}/{c.fileName}
                        {c.issues.length ? ` · ${c.issues.length} 条校验提示` : ''}
                      </div>
                    </div>
                    <div className="linked-card-actions">
                      <a className="btn btn-sm" href={exportCardUrl(projectBase, c.id)} download onClick={(e) => e.stopPropagation()} title="下载任务卡 Markdown（含 frontmatter 与正文）">
                        ⬇ 下载
                      </a>
                      <button
                        className="btn btn-sm"
                        onClick={() => setEditingCard(c)}
                        disabled={c.locked}
                        title={c.locked ? `卡片已锁定（状态 ${c.status}），不可编辑` : '审阅并编辑任务卡 Markdown'}
                      >
                        {c.locked ? '🔒 已锁定' : '编辑卡片'}
                      </button>
                    </div>
                  </div>
                ))}
                {filteredLinkedReview.length === 0 ? <div className="muted req-empty-inline">当前搜索条件下没有任务卡。</div> : null}
              </div>
              {filteredLinkedReview.length > 0 ? <Pagination state={linkedReviewPager} unit="张任务卡" className="list-pager" /> : null}
              </>
            )}
          </section>

          <section className="req-card">
            <div className="req-section-head">
              <h3>4. 编排 DAG 并开始执行</h3>
              <span className="muted">打开本需求的 DAG：默认「开始 → 任务卡 → 结束」首尾相连，可拖入卡片、连线并设置上级失败策略，保存后开始执行</span>
            </div>
            <div className="req-actions">
              <button
                className="btn"
                onClick={() => {
                  if (onOpenRequirementDag) onOpenRequirementDag(detail.id);
                  else onOpenProject(detail.project, 'dag');
                }}
              >
                编辑 DAG（打开本需求的 DAG）
              </button>
              <button className="btn btn-primary" onClick={doStart} disabled={busy !== null || !detail.allowed.start}>
                {busy === 'start' ? '校验中…' : '开始执行'}
              </button>
              {!detail.allowed.start ? <span className="req-dirty-hint">{detail.allowedReasons.start ?? '导入任务卡后即可开始执行'}</span> : null}
            </div>
          </section>
        </>
      ) : null}

      {/* ---------------------------------------------------------- developing / completed progress */}
      {!isNew && detail && (detail.status === 'developing' || detail.status === 'completed') ? (
        <section className="req-card">
          <div className="req-section-head">
            <h3>{detail.status === 'completed' ? '🎉 开发完毕' : '开发进度'}</h3>
            <span className="muted">
              {detail.startedAt ? `开始执行于 ${fmtTime(detail.startedAt)} · ` : ''}
              {detail.status === 'completed' && detail.completedAt ? `确认开发完毕于 ${fmtTime(detail.completedAt)} · ` : ''}
              任务卡验收完毕 {detail.progress.done}/{detail.progress.total}（{detail.progress.percent}%）
            </span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${detail.progress.percent}%` }} />
          </div>
          <div className="status-chips req-progress-chips">
            <span className="status-chip st-done">
              验收完毕 <b>{detail.progress.done}</b>
            </span>
            <span className="status-chip st-in_progress">
              进行中/待验收 <b>{detail.progress.inProgress}</b>
            </span>
            <span className="status-chip st-blocked">
              阻塞 <b>{detail.progress.blocked}</b>
            </span>
            <span className="status-chip st-backlog">
              待开始 <b>{detail.progress.todo}</b>
            </span>
          </div>
          {linked.length > 0 ? (
            <div className="list-toolbar">
              <input
                className="search-input"
                placeholder="搜索任务卡 ID / 标题 / 状态…"
                aria-label="搜索进度任务卡"
                value={linkedProgressQuery}
                onChange={(e) => setLinkedProgressQuery(e.target.value)}
              />
              <span className="muted list-toolbar-count">
                共 {linked.length} 张{linkedProgressQuery.trim() ? `，匹配 ${filteredLinkedProgress.length} 张` : ''}
              </span>
            </div>
          ) : null}
          <div className="linked-cards">
            {pagedLinkedProgress.map((c) => (
              <div key={c.id} className="linked-card-row linked-card-row-compact">
                <div className="linked-card-main">
                  <div className="linked-card-title-line">
                    <span className="card-id">{c.id}</span>
                    <span className="linked-card-title">{c.title}</span>
                    <span className={`status-chip st-${c.status}`} title={c.status}>
                      {CARD_STATUS_LABELS[c.status] ?? c.status}
                    </span>
                    {c.humanVerified ? (
                      <span className="run-pill run-pill-ok" title={c.humanVerification ? `${c.humanVerification.verifiedBy} · ${fmtTime(c.humanVerification.verifiedAt)}` : '已人工验证'}>
                        ✓ 已人工验证
                      </span>
                    ) : c.status === 'done' ? (
                      <span className="run-pill run-pill-error">缺少人工验证记录</span>
                    ) : (
                      <span className="run-pill">待人工验证</span>
                    )}
                    {c.dependsOn.length ? <span className="muted">依赖 {c.dependsOn.join(', ')}</span> : null}
                  </div>
                  <div className="linked-card-meta muted">
                    📁 {c.folderPath}/{c.fileName}
                    {c.humanVerification ? ` · 人工验证：${c.humanVerification.verifiedBy} ${fmtTime(c.humanVerification.verifiedAt)}` : ''}
                  </div>
                </div>
              </div>
            ))}
            {linked.length > 0 && filteredLinkedProgress.length === 0 ? (
              <div className="muted req-empty-inline">当前搜索条件下没有任务卡。</div>
            ) : null}
          </div>
          {filteredLinkedProgress.length > 0 ? (
            <Pagination state={linkedProgressPager} unit="张任务卡" className="list-pager" />
          ) : null}
          {detail.status === 'developing' ? (
            <div className="req-actions">
              <button className="btn btn-primary" onClick={() => void doComplete()} disabled={busy !== null || !detail.allowed.complete}>
                {busy === 'complete' ? '确认中…' : '✓ 确认开发完毕'}
              </button>
              <button className="btn" onClick={() => onOpenProject(detail.project, 'kanban')} title="打开项目任务卡列表，在右侧任务卡详情中流转状态 / 人工验证 / 编辑">
                打开项目任务卡列表处理状态流转
              </button>
              <span className="muted">{detail.nextHint}</span>
            </div>
          ) : (
            <div className="req-actions">
              <span className="muted">{detail.nextHint}</span>
              <button className="btn" onClick={() => onOpenProject(detail.project, 'dags')}>
                打开项目（DAG 列表 / 任务卡列表）
              </button>
            </div>
          )}
          {detail.status === 'developing' && !detail.allowed.complete ? (
            <div className="req-complete-blockers">
              <div className="muted">确认开发完毕前还需完成（每张卡片必须验收完毕且由人验证通过）：</div>
              <ul>
                {(detail.completeBlockers && detail.completeBlockers.length > 0
                  ? detail.completeBlockers
                  : [detail.allowedReasons?.complete ?? '还有任务卡未验收完毕']
                ).map((b, i) => (
                  <li key={i} className="issue-warn">
                    {b}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      {detail?.original && !isNew && baseStatus !== 'draft' ? (
        <details className="req-original">
          <summary>查看原始需求草稿（首次保存内容）</summary>
          <pre className="req-original-pre">{detail.original}</pre>
        </details>
      ) : null}

      {editingCandidate && detail ? (
        <CandidateEditor
          candidate={editingCandidate}
          candidates={splitCandidates}
          requirementId={detail.id}
          onClose={() => setEditingCandidate(null)}
          onSaved={(d) => {
            const idx = editingCandidate.index;
            syncDetail(d);
            const edited = d.splitResult.candidates.find((c) => c.index === idx);
            setSelection((prev) => ({ ...prev, [idx]: !!edited?.ok }));
            setEditingCandidate(null);
            setMessage({
              kind: edited?.ok ? 'ok' : 'info',
              text: edited?.ok
                ? `候选任务卡 ${edited.id} 已保存并通过校验，已勾选；点击「导入所选任务卡」即可写入项目。`
                : `候选任务卡 ${edited?.id ?? ''} 已保存，但仍有校验问题，请继续点「编辑」修正或保持不勾选。`,
            });
            onChanged?.();
          }}
        />
      ) : null}

      {editingCard && detail ? (
        <CardEditor
          card={editingCard}
          projectBase={projectBase}
          onClose={() => setEditingCard(null)}
          onSaved={() => {
            const cardId = editingCard.id;
            setEditingCard(null);
            setMessage({ kind: 'ok', text: `任务卡 ${cardId} 已保存并通过校验。` });
            onChanged?.();
            if (id) {
              fetchRequirement(id)
                .then((d) => syncDetail(d))
                .catch(() => {});
            }
          }}
        />
      ) : null}

      {branchModal === 'create' && branchInfo ? (
        <div className="modal-mask" onClick={() => !branchBusy && setBranchModal(null)}>
          <div className="modal-card req-branch-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>＋ 新建分支</b>
                <span className="muted"> · 需求 {detail?.id}</span>
              </div>
              <button className="btn-ghost" onClick={() => !branchBusy && setBranchModal(null)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="modal-sub">
              将在项目仓库中创建新分支并自动关联到当前需求（不会切换当前工作区分支）；基线来自所选基准分支的最新提交。
            </div>
            <label className="req-branch-field">
              <span>分支名称</span>
              <input
                className="text-input"
                value={newBranchName}
                placeholder="如 feat/req-0002-export"
                autoFocus
                onChange={(e) => {
                  setNewBranchName(e.target.value);
                  setBranchModalError(null);
                }}
              />
              <span className="muted">遵循 Git 分支命名规则（不能包含空格、`..`、`~`、`^`、`:` 等）</span>
            </label>
            <label className="req-branch-field">
              <span>基准分支</span>
              <select
                className="text-input"
                value={newBranchFrom}
                onChange={(e) => {
                  setNewBranchFrom(e.target.value);
                  setBranchModalError(null);
                }}
              >
                {branchInfo.branches.length === 0 ? <option value="">HEAD（仓库首次提交）</option> : null}
                {branchInfo.branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                    {b.current ? '（当前工作区）' : ''}
                    {b.isBase ? '（默认分支）' : ''}
                  </option>
                ))}
              </select>
            </label>
            {branchModalError ? (
              <div className="modal-error">
                ✗ {branchModalError}
                {branchModalIssues.length ? (
                  <ul>
                    {branchModalIssues.map((i, idx) => (
                      <li key={idx}>{i.message}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <div className="modal-actions">
              <button className="btn" onClick={() => setBranchModal(null)} disabled={branchBusy === 'create'}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void submitCreateBranch()} disabled={branchBusy === 'create'}>
                {branchBusy === 'create' ? '创建中…' : '创建分支并关联需求'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {branchModal === 'merge' && branchInfo?.requirementBranch ? (
        <div className="modal-mask" onClick={() => !branchBusy && setBranchModal(null)}>
          <div className="modal-card req-branch-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>合并分支</b>
                <span className="muted"> · 需求 {detail?.id}</span>
              </div>
              <button className="btn-ghost" onClick={() => !branchBusy && setBranchModal(null)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="modal-sub">
              把需求分支合并到目标分支。合并前必须满足：该需求所有关联任务卡均已验收完毕（done）且通过人工验证。若目标分支是当前工作区分支，要求工作区无未提交改动后原地合并；否则会在临时 worktree 中完成合并并自动清理，不会影响当前工作区。
            </div>
            <div className="req-branch-merge-source">
              <span className="muted">人工验证进度</span>
              <span className="badge">{branchInfo.verifiedCards}/{branchInfo.totalCards} 张任务卡已验收并人工验证</span>
            </div>
            <div className="req-branch-merge-source">
              <span className="muted">源分支（需求分支）</span>
              <span className="folder-chip req-branch-chip">⎇ {branchInfo.requirementBranch}</span>
              {branchInfo.currentBranch === branchInfo.requirementBranch ? <span className="badge">当前工作区</span> : null}
            </div>
            <label className="req-branch-field">
              <span>目标分支</span>
              <select
                className="text-input"
                value={mergeTarget}
                onChange={(e) => {
                  setMergeTarget(e.target.value);
                  setBranchModalError(null);
                }}
              >
                {branchInfo.branches.filter((b) => b.name !== branchInfo.requirementBranch).length === 0 ? <option value="">（没有其他分支）</option> : null}
                {branchInfo.branches
                  .filter((b) => b.name !== branchInfo.requirementBranch)
                  .map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                      {b.current ? '（当前工作区）' : ''}
                      {b.isBase ? '（默认分支）' : ''}
                    </option>
                  ))}
              </select>
            </label>
            <div className="req-branch-field">
              <span>合并方式</span>
              <div className="req-branch-mode-options">
                <label className={`req-branch-mode-option ${mergeMode === 'no-ff' ? 'active' : ''}`}>
                  <input type="radio" name="gly-req-merge-mode" checked={mergeMode === 'no-ff'} onChange={() => setMergeMode('no-ff')} />
                  <div>
                    <b>普通合并（--no-ff）</b>
                    <div className="muted">总是生成一个合并提交，保留分支合并记录（推荐）。</div>
                  </div>
                </label>
                <label className={`req-branch-mode-option ${mergeMode === 'ff-only' ? 'active' : ''}`}>
                  <input type="radio" name="gly-req-merge-mode" checked={mergeMode === 'ff-only'} onChange={() => setMergeMode('ff-only')} />
                  <div>
                    <b>快进合并（--ff-only）</b>
                    <div className="muted">仅当目标分支可快进时成功，不产生合并提交。</div>
                  </div>
                </label>
              </div>
            </div>
            {branchInfo.currentBranch === mergeTarget && branchInfo.worktreeDirty ? (
              <div className="req-banner req-banner-wait">目标分支 {mergeTarget} 当前已检出且有未提交改动，合并会被拒绝；请先提交/暂存，或切换到其他分支后再合并。</div>
            ) : null}
            {branchModalError ? (
              <div className="modal-error">
                ✗ {branchModalError}
                {branchModalIssues.length ? (
                  <ul>
                    {branchModalIssues.map((i, idx) => (
                      <li key={idx}>{i.message}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <div className="modal-actions">
              <button className="btn" onClick={() => setBranchModal(null)} disabled={branchBusy === 'merge'}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void submitMergeBranch()} disabled={branchBusy === 'merge' || !mergeTarget}>
                {branchBusy === 'merge' ? '合并中…' : `合并到 ${mergeTarget || '…'}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
