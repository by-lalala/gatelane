import { useCallback, useEffect, useMemo, useState } from 'react';
import { REQUIREMENT_STATUS_LABELS, REQUIREMENT_STATUS_ORDER, type ProjectInfo, type RequirementStatus, type RequirementsList } from '../api/types';
import {
  exportRequirementUrl,
  fetchProjectInfo,
  getCachedProjectInfo,
  prefetchRequirement,
  pullProjectGit,
  pushProjectGit,
  testProjectGit,
  updateProjectInfo,
} from '../api/client';
import { Pagination, usePagination } from '../components/Pagination';
import { ddlDisplay } from '../ddl';

interface Props {
  data: RequirementsList | null;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onRefresh: () => void;
  /** When set, the list is scoped to one project (project detail → 需求列表 tab). */
  projectFilter?: { projectId: string; projectLabel?: string; projectName?: string };
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 16).replace('T', ' ');
}

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function statusClass(status: RequirementStatus): string {
  return `req-badge req-badge-${status}`;
}

export function RequirementsView({ data, onCreate, onOpen, onRefresh, projectFilter }: Props) {
  const infoProjectId = projectFilter?.projectId ?? '';
  const [filter, setFilter] = useState<'all' | RequirementStatus>('all');
  const [query, setQuery] = useState('');
  const [projectInfo, setProjectInfo] = useState<ProjectInfo | null>(() => (infoProjectId ? getCachedProjectInfo(infoProjectId) : null));
  const [infoLoading, setInfoLoading] = useState(() => !!infoProjectId && !getCachedProjectInfo(infoProjectId));
  const [infoRefreshing, setInfoRefreshing] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [agentsDocOpen, setAgentsDocOpen] = useState(false);
  const [editInfoOpen, setEditInfoOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editGitUrl, setEditGitUrl] = useState('');
  const [editGitUsername, setEditGitUsername] = useState('');
  const [editGitCredential, setEditGitCredential] = useState('');
  const [editClearGitCredential, setEditClearGitCredential] = useState(false);
  const [editPushAccount, setEditPushAccount] = useState('');
  const [gitOpBusy, setGitOpBusy] = useState<string | null>(null);
  const [gitOpMsg, setGitOpMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [editAgentsDocPath, setEditAgentsDocPath] = useState('AGENTS.md');
  const [editAgentsContent, setEditAgentsContent] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const scoped = !!projectFilter;

  const loadProjectInfo = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!infoProjectId) {
        setProjectInfo(null);
        setInfoLoading(false);
        return;
      }
      if (!opts.silent) setInfoLoading(true);
      setInfoRefreshing(true);
      try {
        const info = await fetchProjectInfo(infoProjectId);
        setProjectInfo(info);
        setInfoError(null);
      } catch (e: any) {
        setInfoError(e?.message ?? String(e));
      } finally {
        setInfoRefreshing(false);
        setInfoLoading(false);
      }
    },
    [infoProjectId],
  );

  useEffect(() => {
    const cached = infoProjectId ? getCachedProjectInfo(infoProjectId) : null;
    setProjectInfo(cached);
    setInfoError(null);
    setAgentsDocOpen(false);
    setEditInfoOpen(false);
    setInfoMsg(null);
    setInfoLoading(!!infoProjectId && !cached);
    if (infoProjectId) void loadProjectInfo({ silent: !!cached });
  }, [infoProjectId, loadProjectInfo]);

  const openEditInfo = () => {
    if (!projectInfo) return;
    setEditName(projectInfo.name);
    setEditDescription(projectInfo.description);
    setEditGitUrl(projectInfo.gitUrl);
    setEditGitUsername(projectInfo.gitUsername ?? '');
    setEditGitCredential('');
    setEditClearGitCredential(false);
    setEditPushAccount(projectInfo.pushAccount);
    setGitOpBusy(null);
    setGitOpMsg(null);
    setEditAgentsDocPath(projectInfo.agentsDoc.path || 'AGENTS.md');
    setEditAgentsContent(projectInfo.agentsDoc.content ?? '');
    setEditError(null);
    setEditInfoOpen(true);
  };

  const gitFormPayload = () => ({
    gitUrl: editGitUrl.trim(),
    gitUsername: editGitUsername.trim(),
    ...(editGitCredential ? { gitCredential: editGitCredential } : {}),
  });

  const runGitOp = async (op: 'test' | 'pull' | 'push') => {
    if (!infoProjectId || gitOpBusy) return;
    setGitOpBusy(op);
    setGitOpMsg(null);
    try {
      const payload = gitFormPayload();
      const res =
        op === 'test'
          ? await testProjectGit(infoProjectId, payload)
          : op === 'pull'
            ? await pullProjectGit(infoProjectId, payload)
            : await pushProjectGit(infoProjectId, payload);
      if (res.status === 200 && res.body?.ok !== false) {
        const out = res.body?.output ? `\n${String(res.body.output)}` : '';
        setGitOpMsg({ kind: 'ok', text: `${res.body?.message ?? (op === 'test' ? '连接成功' : op === 'pull' ? '拉取完成' : '推送完成')}${out}` });
        if (op === 'pull') {
          onRefresh();
          void loadProjectInfo({ silent: true });
        }
      } else {
        const msg = res.body?.error ?? res.body?.message ?? `操作失败（HTTP ${res.status}）`;
        const hint = res.body?.hint ? ` — ${res.body.hint}` : '';
        setGitOpMsg({ kind: 'err', text: `${msg}${hint}` });
      }
    } catch (e: any) {
      setGitOpMsg({ kind: 'err', text: `Git 操作失败：${e?.message ?? e}` });
    } finally {
      setGitOpBusy(null);
    }
  };

  const saveEditInfo = async () => {
    if (!infoProjectId || editBusy) return;
    if (!editName.trim()) {
      setEditError('项目名称不能为空');
      return;
    }
    setEditBusy(true);
    setEditError(null);
    try {
      const res = await updateProjectInfo(infoProjectId, {
        name: editName.trim(),
        description: editDescription.trim(),
        gitUrl: editGitUrl.trim(),
        gitUsername: editGitUsername.trim(),
        ...(editClearGitCredential ? { clearGitCredential: true } : editGitCredential ? { gitCredential: editGitCredential } : {}),
        pushAccount: editPushAccount.trim(),
        agentsDocPath: editAgentsDocPath.trim() || 'AGENTS.md',
        agentsContent: editAgentsContent,
      });
      if (res.status === 200 && res.body?.ok && res.body.info) {
        setProjectInfo(res.body.info as ProjectInfo);
        setEditGitCredential('');
        setEditClearGitCredential(false);
        setEditInfoOpen(false);
        setInfoMsg({ kind: 'ok', text: `已保存项目信息「${editName.trim()}」` });
        onRefresh();
      } else {
        setEditError(`${res.body?.error ?? `保存失败（HTTP ${res.status}）`}${res.body?.hint ? ` — ${res.body.hint}` : ''}`);
      }
    } catch (e: any) {
      setEditError(`保存失败：${e?.message ?? e}`);
    } finally {
      setEditBusy(false);
    }
  };
  const baseList = useMemo(() => {
    const reqs = data?.requirements ?? [];
    if (!projectFilter) return reqs;
    return reqs.filter((r) => r.project === projectFilter.projectId);
  }, [data, projectFilter]);
  const counts = useMemo(() => {
    if (!projectFilter) return data?.counts ?? {};
    const c: Record<string, number> = {};
    for (const r of baseList) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [data, projectFilter, baseList]);
  const total = baseList.length;
  const list = useMemo(() => {
    return baseList.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = [r.title, r.id, r.projectName, r.projectFolder, r.branch ?? '', r.ddl ?? '', r.preview]
          .join('\n')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [baseList, filter, query]);
  const pager = usePagination(list.length, `${infoProjectId}|${filter}|${query.trim()}`, 10);
  const pageRows = list.slice(pager.start, pager.end);

  if (!data) return <div className="loading">正在读取历史开发需求…</div>;

  return (
    <div className="req-list-view">
      {scoped ? (
        <section className="project-info-card">
          {infoError ? (
            <div className="req-msg req-msg-err">
              读取项目信息失败：{infoError}{' '}
              <button className="btn btn-sm" onClick={() => void loadProjectInfo()}>
                重试
              </button>
            </div>
          ) : null}
          {!projectInfo && infoLoading ? (
            <>
              <div className="project-info-head">
                <div className="project-info-title">
                  <span className="folder-icon">📁</span>
                  <h2>{projectFilter?.projectName || projectFilter?.projectLabel || '项目'}</h2>
                  {projectFilter?.projectLabel ? <span className="folder-chip">{projectFilter.projectLabel}</span> : null}
                </div>
                <div className="project-info-actions">
                  <span className="chip skeleton-chip" aria-hidden="true" />
                  <span className="chip skeleton-chip" aria-hidden="true" />
                </div>
              </div>
              <div className="muted project-info-loading">
                <span className="spinner" /> 正在读取项目基础信息…
              </div>
              <div className="project-info-grid" aria-hidden="true">
                <div className="project-info-item">
                  <span className="skeleton-line" />
                  <span className="skeleton-line skeleton-line-lg" />
                </div>
                <div className="project-info-item">
                  <span className="skeleton-line" />
                  <span className="skeleton-line skeleton-line-lg" />
                </div>
                <div className="project-info-item">
                  <span className="skeleton-line" />
                  <span className="skeleton-line skeleton-line-lg" />
                </div>
              </div>
            </>
          ) : null}
          {projectInfo ? (
            <>
              <div className="project-info-head">
                <div className="project-info-title">
                  <span className="folder-icon">📁</span>
                  <h2>{projectInfo.name}</h2>
                  <span className="folder-chip">{projectInfo.folder}</span>
                  <span className="badge">项目 ID {projectInfo.id}</span>
                  {projectInfo.isGitRepo ? <span className="chip chip-working">Git 仓库</span> : <span className="badge">未检测到独立 Git 仓库</span>}
                </div>
                <div className="project-info-actions">
                  <span className="chip">需求 {projectInfo.stats.requirements}</span>
                  <span className="chip">任务卡 {projectInfo.stats.cards}</span>
                  <button className="btn btn-sm" onClick={openEditInfo} title="编辑项目名称、简介、Git 地址、推送账号与 AGENTS 文档">
                    ✎ 编辑项目信息
                  </button>
                  <button className="btn btn-sm" onClick={() => void loadProjectInfo()} disabled={infoRefreshing} title="刷新项目基础信息">
                    {infoRefreshing ? '刷新中…' : '刷新信息'}
                  </button>
                </div>
              </div>

              {projectInfo.description ? (
                <p className="project-info-desc">
                  {projectInfo.description}
                  {projectInfo.descriptionSource === 'readme' && projectInfo.descriptionFrom ? (
                    <span className="muted project-info-source">（提取自 {projectInfo.descriptionFrom}）</span>
                  ) : null}
                </p>
              ) : (
                <p className="muted project-info-desc">
                  暂无项目简介，可在 <code>.gatelane/config.yaml</code> 的 <code>project.description</code> 配置，或在项目根目录添加 README.md。
                </p>
              )}

              <div className="project-info-grid">
                <div className="project-info-item">
                  <span className="muted project-info-label">Git 地址</span>
                  {projectInfo.gitUrl ? (
                    <code className="project-info-value" title={projectInfo.gitUrlSource === 'config' ? '来自 project.git_url 配置' : '来自 git remote origin'}>
                      {projectInfo.gitUrl}
                    </code>
                  ) : (
                    <span className="muted">未配置（可在 project.git_url 配置，或在该项目初始化 git remote origin）</span>
                  )}
                </div>
                <div className="project-info-item">
                  <span className="muted project-info-label">推送账号</span>
                  {projectInfo.pushAccount ? (
                    <code className="project-info-value" title={projectInfo.pushAccountSource === 'config' ? '来自 project.push_account 配置' : '来自 git config user.name / user.email'}>
                      {projectInfo.pushAccount}
                    </code>
                  ) : (
                    <span className="muted">未配置（可在 project.push_account 配置）</span>
                  )}
                </div>
                <div className="project-info-item">
                  <span className="muted project-info-label">分支 / 语言</span>
                  <span className="project-info-value">
                    默认 {projectInfo.baseBranch}
                    {projectInfo.currentBranch ? ` · 当前 ${projectInfo.currentBranch}` : ''} · {projectInfo.language}
                  </span>
                </div>
              </div>

              <div className="project-info-agents-row">
                <div className="project-info-agents-main">
                  <div className="project-info-agents-title">
                    <span className="muted">AGENTS 文档</span>
                    {projectInfo.agentsDoc.exists ? (
                      <>
                        <b>{projectInfo.agentsDoc.path}</b>
                        <span className="muted">
                          {fmtBytes(projectInfo.agentsDoc.size)}
                          {projectInfo.agentsDoc.updatedAt ? ` · 更新于 ${fmtTime(projectInfo.agentsDoc.updatedAt)}` : ''}
                        </span>
                      </>
                    ) : (
                      <span className="muted">未找到 {projectInfo.agentsDoc.path}（可在 project.agents_doc 指定路径）</span>
                    )}
                  </div>
                  {projectInfo.agentsDoc.exists && projectInfo.agentsDoc.excerpt ? (
                    <div className="muted project-info-agents-excerpt">{projectInfo.agentsDoc.excerpt}</div>
                  ) : null}
                </div>
                {projectInfo.agentsDoc.exists ? (
                  <button className="btn btn-sm" onClick={() => setAgentsDocOpen(true)}>
                    查看 AGENTS 文档
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {infoMsg ? <div className={`req-msg req-msg-${infoMsg.kind}`}>{infoMsg.text}</div> : null}

      {!scoped ? (
        <div className="ws-title-row">
          <div>
            <h2>历史开发需求</h2>
            <div className="muted">需求流程：草稿 → AI 优化（人工审阅）→ 已确认 → 任务拆分（导入任务卡 + 编排 DAG）→ 开发中 → 开发完毕 · 共 {total} 条</div>
          </div>
          <div className="ws-title-actions">
            <button className="btn" onClick={onRefresh}>
              刷新
            </button>
            <button className="btn btn-primary" onClick={onCreate}>
              ＋ 新建开发需求
            </button>
          </div>
        </div>
      ) : null}

      <div className={`req-filter-row ${scoped ? 'req-filter-row-scoped' : ''}`}>
        <select
          className="text-input req-status-select"
          value={filter}
          aria-label="按状态筛选需求"
          onChange={(e) => setFilter(e.target.value as 'all' | RequirementStatus)}
        >
          <option value="all">全部状态（{total}）</option>
          {REQUIREMENT_STATUS_ORDER.map((st) => (
            <option key={st} value={st}>
              {REQUIREMENT_STATUS_LABELS[st]}（{counts[st] ?? 0}）
            </option>
          ))}
        </select>
        <div className="req-filter-right">
          <input
            className="search-input"
            placeholder={scoped ? '搜索标题 / 需求 ID / DDL…' : '搜索标题 / 需求 ID / 项目 / DDL…'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {scoped ? (
            <div className="ws-title-actions req-filter-actions">
              <button
                className="btn"
                onClick={() => {
                  onRefresh();
                  void loadProjectInfo();
                }}
              >
                刷新
              </button>
              <button className="btn btn-primary" onClick={onCreate}>
                ＋ 新建开发需求
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {list.length === 0 ? (
        <div className="empty-state">
          {total === 0 ? (
            <>
              <div>{scoped ? '该项目还没有开发需求。' : '还没有开发需求。'}</div>
              <div>
                点击「新建开发需求」：用 Markdown 写下需求（或上传 .md 文件）→ 保存草稿 / 保存并发送 AI 优化 → 人工审核确认 → 提交 Agent 拆解任务卡 → 审核任务卡、编排 DAG → 开始执行。
              </div>
            </>
          ) : (
            <div>当前筛选条件下没有需求。</div>
          )}
        </div>
      ) : (
        <>
        <div className="req-list">
          {pageRows.map((r) => (
            <div key={r.id} className="req-row" onClick={() => onOpen(r.id)} onMouseEnter={() => prefetchRequirement(r.id)}>
              <div className="req-row-main">
                <div className="req-row-title-line">
                  <span className="req-id">{r.id}</span>
                  <span className="req-title">{r.title}</span>
                  <span className={statusClass(r.status)}>
                    {r.statusLabel}
                    {r.status === 'ai_review' && r.aiState === 'running' ? ' · 优化中…' : ''}
                    {r.status === 'ai_review' && r.aiState === 'done' ? ' · 待审阅' : ''}
                  </span>
                </div>
                <div className="req-preview">{r.preview || '（暂无内容）'}</div>
                <div className="req-meta-line">
                  {!scoped ? <span className="folder-chip">📁 {r.projectFolder}</span> : null}
                  {!scoped ? <span className="muted">{r.projectName}</span> : null}
                  {r.branch ? (
                    <span className="folder-chip" title="需求关联的 Git 分支">
                      ⎇ {r.branch}
                    </span>
                  ) : null}
                  {r.ddl ? (
                    <span className={`folder-chip req-ddl-chip req-ddl-${ddlDisplay(r.ddl).tone}`} title="需求截止时间（DDL）">
                      DDL {r.ddl} · {ddlDisplay(r.ddl).label}
                    </span>
                  ) : null}
                  <span className="muted">更新于 {fmtTime(r.updatedAt)}</span>
                  {r.sourceName ? <span className="muted">来源：{r.sourceName}</span> : null}
                </div>
              </div>
              <div className="req-row-side">
                {r.progress.total > 0 ? (
                  <>
                    <div className="req-mini-progress">
                      <div className="progress-track progress-track-xs">
                        <div className="progress-fill" style={{ width: `${r.progress.percent}%` }} />
                      </div>
                    </div>
                    <div className="req-card-progress">
                      任务卡 {r.progress.done}/{r.progress.total} 验收完毕
                    </div>
                  </>
                ) : (
                  <div className="req-card-progress muted">尚未拆分任务卡</div>
                )}
                <div className="req-row-actions">
                  <a
                    className="btn btn-sm"
                    href={exportRequirementUrl(r.id)}
                    download
                    onClick={(e) => e.stopPropagation()}
                    title="下载需求 Markdown"
                  >
                    ⬇ .md
                  </a>
                  <span className="req-arrow">→</span>
                </div>
              </div>
            </div>
          ))}
        </div>
        <Pagination state={pager} unit="条需求" className="list-pager" />
        </>
      )}

      {agentsDocOpen && projectInfo?.agentsDoc.exists ? (
        <div className="modal-mask" onClick={() => setAgentsDocOpen(false)}>
          <div className="modal-card agents-doc-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>AGENTS 文档 · {projectInfo.agentsDoc.path}</b>
                <span className="muted">
                  {' '}
                  · 项目 {projectInfo.name} · {fmtBytes(projectInfo.agentsDoc.size)}
                  {projectInfo.agentsDoc.updatedAt ? ` · 更新于 ${fmtTime(projectInfo.agentsDoc.updatedAt)}` : ''}
                </span>
              </div>
              <button className="btn-ghost" onClick={() => setAgentsDocOpen(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <pre className="agents-doc-preview">{projectInfo.agentsDoc.content ?? ''}</pre>
            <div className="modal-actions">
              <button className="btn" onClick={() => setAgentsDocOpen(false)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {editInfoOpen ? (
        <div className="modal-mask" onClick={() => !editBusy && setEditInfoOpen(false)}>
          <div className="modal-card project-info-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <b>编辑项目信息</b>
                <span className="muted"> · {projectInfo?.id ?? infoProjectId}</span>
              </div>
              <button className="btn-ghost" onClick={() => !editBusy && setEditInfoOpen(false)} aria-label="关闭">
                ✕
              </button>
            </div>
            <div className="modal-sub">
              修改项目名称、简介、Git 地址与认证凭证、推送账号、AGENTS 文档路径与内容；保存后写入项目 <code>.gatelane/config.yaml</code>，密码/访问令牌保存在工作台 <code>.gatelane/runtime/git-credentials.json</code>（不写入配置、不随导出泄露），AGENTS 内容有改动时同步写入文档文件。
            </div>
            <div className="project-info-form">
              <label className="project-info-field">
                <span>项目名称</span>
                <input
                  className="text-input"
                  value={editName}
                  placeholder="如 order-service"
                  onChange={(e) => {
                    setEditName(e.target.value);
                    setEditError(null);
                  }}
                />
              </label>
              <label className="project-info-field">
                <span>项目简介</span>
                <textarea
                  className="text-input"
                  rows={3}
                  value={editDescription}
                  placeholder="一句话介绍项目；留空时自动从 README.md 提取"
                  onChange={(e) => {
                    setEditDescription(e.target.value);
                    setEditError(null);
                  }}
                />
                <span className="muted">留空保存后，将回退为自动从 README.md 提取简介</span>
              </label>
              <div className="project-info-section-title">Git 仓库与推送凭证</div>
              <div className="project-info-form-row">
                <label className="project-info-field">
                  <span>Git 仓库地址</span>
                  <input
                    className="text-input"
                    value={editGitUrl}
                    onChange={(e) => {
                      setEditGitUrl(e.target.value);
                      setEditError(null);
                      setGitOpMsg(null);
                    }}
                  />
                  <span className="muted">支持 HTTPS（https://host/team/repo.git）或 SSH（git@host:team/repo.git）；留空时自动检测 remote origin；保存时同步本地 remote origin</span>
                </label>
                <label className="project-info-field">
                  <span>推送账号 / 提交者（可选）</span>
                  <input
                    className="text-input"
                    value={editPushAccount}
                    onChange={(e) => {
                      setEditPushAccount(e.target.value);
                      setEditError(null);
                    }}
                  />
                  <span className="muted">用于 git 提交签名与展示（如姓名 &lt;邮箱&gt;）；HTTPS 认证请使用下方 Git 账号与密码/令牌</span>
                </label>
              </div>
              <div className="project-info-form-row">
                <label className="project-info-field">
                  <span>Git 账号（HTTPS 用户名）</span>
                  <input
                    className="text-input"
                    value={editGitUsername}
                    autoComplete="username"
                    onChange={(e) => {
                      setEditGitUsername(e.target.value);
                      setEditError(null);
                      setGitOpMsg(null);
                    }}
                  />
                  <span className="muted">账号密码或访问令牌认证时使用；SSH 地址走本机 SSH Key，无需填写；仅填令牌时可自动尝试常见令牌用户名</span>
                </label>
                <label className="project-info-field">
                  <span>密码 / 访问令牌</span>
                  <input
                    className="text-input"
                    type="password"
                    autoComplete="new-password"
                    value={editGitCredential}
                    disabled={editClearGitCredential}
                    placeholder={projectInfo?.gitCredentialSet ? '已保存凭证，留空保持不变' : '输入密码或个人访问令牌（PAT）'}
                    onChange={(e) => {
                      setEditGitCredential(e.target.value);
                      setEditError(null);
                      setGitOpMsg(null);
                    }}
                  />
                  <span className="muted">
                    {projectInfo?.gitCredentialSet
                      ? `已保存凭证${projectInfo.gitCredentialUpdatedAt ? `（更新于 ${fmtTime(projectInfo.gitCredentialUpdatedAt)}）` : ''}，不会回显；GitHub / GitLab / Gitee 的个人访问令牌均可作为密码使用。`
                      : '支持仓库密码或访问令牌（GitHub / GitLab / Gitee PAT）；凭证仅存于工作台 .gatelane/runtime/，不写入 config.yaml。'}
                  </span>
                  {projectInfo?.gitCredentialSet ? (
                    <label className="project-info-check-line">
                      <input
                        type="checkbox"
                        checked={editClearGitCredential}
                        onChange={(e) => {
                          setEditClearGitCredential(e.target.checked);
                          if (e.target.checked) setEditGitCredential('');
                          setGitOpMsg(null);
                        }}
                      />
                      <span>保存时清除已保存凭证</span>
                    </label>
                  ) : null}
                </label>
              </div>
              <div className="project-info-git-actions">
                <button type="button" className="btn btn-sm" disabled={gitOpBusy !== null || editBusy} onClick={() => void runGitOp('test')}>
                  {gitOpBusy === 'test' ? '测试中…' : '测试连接'}
                </button>
                <button type="button" className="btn btn-sm" disabled={gitOpBusy !== null || editBusy} onClick={() => void runGitOp('pull')}>
                  {gitOpBusy === 'pull' ? '拉取中…' : '拉取代码'}
                </button>
                <button type="button" className="btn btn-sm" disabled={gitOpBusy !== null || editBusy} onClick={() => void runGitOp('push')}>
                  {gitOpBusy === 'push' ? '推送中…' : '推送代码'}
                </button>
                <span className="muted">使用当前填写的地址/账号/凭证（密码或令牌留空时使用已保存凭证）；拉取/推送要求项目目录是 Git 仓库且本地已提交</span>
              </div>
              {gitOpMsg ? <div className={`project-info-git-msg ${gitOpMsg.kind}`}>{gitOpMsg.text}</div> : null}
              <label className="project-info-field">
                <span>AGENTS 文档路径</span>
                <input
                  className="text-input"
                  value={editAgentsDocPath}
                  placeholder="AGENTS.md 或 docs/AGENTS.md（相对项目目录）"
                  onChange={(e) => {
                    setEditAgentsDocPath(e.target.value);
                    setEditError(null);
                  }}
                />
              </label>
              <label className="project-info-field">
                <span>AGENTS 文档内容</span>
                <textarea
                  className="text-input project-info-agents-input"
                  rows={12}
                  value={editAgentsContent}
                  spellCheck={false}
                  placeholder="可在此编辑 AGENTS 文档内容（保存时写入上面的路径对应文件）"
                  onChange={(e) => {
                    setEditAgentsContent(e.target.value);
                    setEditError(null);
                  }}
                />
                <span className="muted">只有内容发生变化时才会写入文件；留空且文件不存在时不会创建空文件</span>
              </label>
            </div>
            {editError ? <div className="modal-error">✗ {editError}</div> : null}
            <div className="modal-actions">
              <button className="btn" onClick={() => setEditInfoOpen(false)} disabled={editBusy}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void saveEditInfo()} disabled={editBusy}>
                {editBusy ? '保存中…' : '保存项目信息'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
