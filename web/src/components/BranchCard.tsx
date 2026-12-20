import { useEffect, useState } from 'react';
import type { BugBranchesView } from '../api/types';

interface Props {
  view: BugBranchesView | null;
  loading?: boolean;
  busy?: string | null;
  error?: string | null;
  onRefresh: () => void;
  onSelect: (branch: string | null) => void;
  onCreate: (name?: string, from?: string) => void;
  onMerge: (target: string, mode: 'no-ff' | 'ff-only') => void;
}

/**
 * Shared branch management card for bug fix workflow: view/select/create/merge Git branches.
 * Merge is gated by branch view's mergeReady/mergeBlockers (cards done + human verified).
 */
export function BranchCard({ view, loading, busy, error, onRefresh, onSelect, onCreate, onMerge }: Props) {
  const [selected, setSelected] = useState('');
  const [newName, setNewName] = useState('');
  const [from, setFrom] = useState('');
  const [target, setTarget] = useState('');
  const [mode, setMode] = useState<'no-ff' | 'ff-only'>('no-ff');

  useEffect(() => {
    if (!view) return;
    setSelected(view.bugBranch && view.bugBranchExists ? view.bugBranch : '');
    setFrom(view.baseBranch || '');
    setTarget((prev) => prev || view.defaultTarget || view.baseBranch || '');
  }, [view]);

  const branchNames = (view?.branches ?? []).map((b) => b.name);
  const isRepo = !!view?.isGitRepo;
  const mergeBlockers = view?.mergeBlockers ?? [];
  const mergeReady = !!view?.mergeReady;

  return (
    <section className="req-card">
      <div className="req-section-head">
        <h3>分支管理</h3>
        <span className="muted">修复分支用于隔离缺陷修复；合并成功会记录 branch_merged_at 与 merge_commit，作为关闭证据</span>
      </div>
      {error ? <div className="req-msg req-msg-err">{error}</div> : null}
      {loading && !view ? (
        <div className="muted">
          <span className="spinner" /> 正在读取分支信息…
        </div>
      ) : null}
      {view ? (
        <>
          <div className="bug-branch-row">
            <span className="muted">当前修复分支：</span>
            {view.bugBranch ? (
              <code className="bug-branch-code">{view.bugBranch}</code>
            ) : (
              <span className="muted">尚未关联</span>
            )}
            {view.bugBranch ? (
              view.bugBranchExists ? (
                <span className="chip chip-working">分支存在</span>
              ) : (
                <span className="badge badge-risk-high">分支不存在</span>
              )
            ) : null}
            {view.mergedAt ? <span className="chip">已合并 {view.mergedAt.slice(0, 16).replace('T', ' ')}</span> : null}
            {view.mergeCommit ? <span className="badge">{view.mergeCommit.slice(0, 7)}</span> : null}
            <button className="btn btn-sm" onClick={onRefresh} disabled={!!busy}>
              {busy === 'refresh' ? '刷新中…' : '刷新分支'}
            </button>
          </div>
          {!isRepo ? (
            <div className="req-msg req-msg-err">项目所在目录不是 Git 仓库，无法选择/新建/合并分支；请先在项目目录初始化 Git 仓库并提交，再点「刷新分支」。</div>
          ) : (
            <>
              <div className="bug-branch-grid">
                <div className="bug-branch-field">
                  <span className="muted">选择已有分支</span>
                  <div className="bug-branch-controls">
                    <select className="text-input" value={selected} onChange={(e) => setSelected(e.target.value)} aria-label="选择修复分支">
                      <option value="">（不选择）</option>
                      {view.branches.map((b) => (
                        <option key={b.name} value={b.name}>
                          {b.name}
                          {b.current ? '（当前）' : ''}
                          {b.isBase ? '（基准）' : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn btn-sm"
                      disabled={!!busy || !selected || selected === view.bugBranch}
                      onClick={() => onSelect(selected)}
                    >
                      关联分支
                    </button>
                    <button className="btn btn-sm" disabled={!!busy || !view.bugBranch} onClick={() => onSelect(null)}>
                      清除关联
                    </button>
                  </div>
                </div>
                <div className="bug-branch-field">
                  <span className="muted">新建修复分支（留空则按 fix/缺陷ID-标题 自动命名）</span>
                  <div className="bug-branch-controls">
                    <input className="text-input" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="新建分支名称" />
                    <select className="text-input bug-branch-from" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="基准分支">
                      {branchNames.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn btn-sm"
                      disabled={!!busy}
                      onClick={() => {
                        onCreate(newName.trim() || undefined, from || undefined);
                        setNewName('');
                      }}
                    >
                      {busy === 'create' ? '创建中…' : '新建并关联'}
                    </button>
                  </div>
                </div>
                <div className="bug-branch-field">
                  <span className="muted">合并修复分支（仅待验证且关联卡全部验收+人工验证后可合并）</span>
                  <div className="bug-branch-controls">
                    <select className="text-input" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="合并目标分支">
                      {branchNames.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                    <select className="text-input bug-branch-mode" value={mode} onChange={(e) => setMode(e.target.value as 'no-ff' | 'ff-only')} aria-label="合并模式">
                      <option value="no-ff">no-ff</option>
                      <option value="ff-only">ff-only</option>
                    </select>
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={!!busy || !mergeReady || !view.bugBranch || !target || target === view.bugBranch}
                      title={mergeReady ? '合并修复分支并记录合并证据' : mergeBlockers[0] ?? '当前不可合并'}
                      onClick={() => onMerge(target, mode)}
                    >
                      {busy === 'merge' ? '合并中…' : '合并分支'}
                    </button>
                  </div>
                </div>
              </div>
              {!mergeReady && mergeBlockers.length ? (
                <div className="muted bug-branch-hint">暂不可合并：{mergeBlockers[0]}{mergeBlockers.length > 1 ? `（共 ${mergeBlockers.length} 项）` : ''}</div>
              ) : null}
              <div className="muted bug-branch-hint">
                关联卡人工验证 {view.verifiedCards}/{view.totalCards}
                {view.ahead !== null ? ` · 领先基准 ${view.ahead} 个提交` : ''}
                {view.behind !== null ? ` · 落后基准 ${view.behind} 个提交` : ''}
                {view.worktreeDirty ? ' · 工作区有未提交改动（合并前请先提交）' : ''}
              </div>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
