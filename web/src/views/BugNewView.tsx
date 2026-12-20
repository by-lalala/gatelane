import { useEffect, useState } from 'react';
import {
  BUG_FIX_MODE_LABELS,
  BUG_SEVERITY_LABELS,
  BUG_SEVERITY_ORDER,
  type ProjectSummary,
  type RequirementSummary,
} from '../api/types';
import { bugAction, createBug, fetchRequirements } from '../api/client';

interface Props {
  projects: ProjectSummary[];
  defaultProjectId?: string;
  onCreated: (id: string) => void;
}

export function BugNewView({ projects, defaultProjectId, onCreated }: Props) {
  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState(() => {
    if (defaultProjectId && projects.some((p) => p.id === defaultProjectId)) return defaultProjectId;
    return projects[0]?.id ?? '';
  });
  const [severity, setSeverity] = useState('S3');
  const [fixMode, setFixMode] = useState('standard');
  const [environment, setEnvironment] = useState('');
  const [affectedVersion, setAffectedVersion] = useState('');
  const [requirement, setRequirement] = useState('');
  const [ddl, setDdl] = useState('');
  const [reproSteps, setReproSteps] = useState('');
  const [expected, setExpected] = useState('');
  const [actual, setActual] = useState('');
  const [evidence, setEvidence] = useState('');
  const [requirements, setRequirements] = useState<RequirementSummary[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<{ rule: string; message: string; hint?: string }[]>([]);

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0].id);
  }, [projectId, projects]);

  useEffect(() => {
    if (defaultProjectId && projects.some((p) => p.id === defaultProjectId)) setProjectId(defaultProjectId);
  }, [defaultProjectId, projects]);

  useEffect(() => {
    void fetchRequirements()
      .then((res) => setRequirements(res.requirements ?? []))
      .catch(() => setRequirements([]));
  }, []);

  const hotfixInvalid = fixMode === 'hotfix' && !['S1', 'S2'].includes(severity);
  const projectReqs = requirements.filter((r) => !projectId || r.project === projectId);

  const submit = async (confirmNow: boolean) => {
    if (!title.trim()) {
      setError('请填写缺陷标题');
      return;
    }
    if (!projectId) {
      setError('请选择目标项目');
      return;
    }
    if (hotfixInvalid) {
      setError('hotfix 仅允许 S1/S2 缺陷，请调整严重级别或修复方式');
      return;
    }
    setBusy(confirmNow ? 'confirm' : 'save');
    setError(null);
    setIssues([]);
    try {
      const res = await createBug({
        title: title.trim(),
        project: projectId,
        severity,
        fixMode,
        ...(environment.trim() ? { environment: environment.trim() } : {}),
        ...(affectedVersion.trim() ? { affectedVersion: affectedVersion.trim() } : {}),
        ...(requirement ? { requirement } : {}),
        ...(ddl.trim() ? { ddl: ddl.trim() } : {}),
        phenomenon: '',
        reproSteps,
        expected,
        actual,
        evidence,
      });
      if (res.status !== 200 || !res.body?.ok || !res.body.detail?.id) {
        setError(`${res.body?.error ?? `创建失败（HTTP ${res.status}）`}${res.body?.hint ? ` — ${res.body.hint}` : ''}`);
        setIssues(res.body?.issues ?? []);
        return;
      }
      const id = res.body.detail.id as string;
      if (!confirmNow) {
        onCreated(id);
        return;
      }
      const confirmed = await bugAction(id, 'confirm', { severity, fixMode });
      if (confirmed.status !== 200 || !confirmed.body?.ok) {
        setError(`缺陷 ${id} 已保存为待分诊草稿，但确认未通过：${confirmed.body?.error ?? `HTTP ${confirmed.status}`}`);
        setIssues(confirmed.body?.issues ?? []);
        setBusy(null);
        return;
      }
      onCreated(id);
    } catch (e: any) {
      setError(`保存缺陷失败：${e?.message ?? e}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="req-detail bug-new-view">
      <div className="req-breadcrumb">
        <span className="req-id">新建缺陷</span>
        <span className="badge">缺陷分诊</span>
        <span className="muted">填写基本信息与复现材料；复现步骤/期望与实际可先保存草稿，确认前必须补齐</span>
      </div>

      {error ? (
        <div className="req-msg req-msg-err">
          <div>{error}</div>
          {issues.length ? (
            <ul className="req-issue-list">
              {issues.map((it, i) => (
                <li key={i} className="issue-error">
                  [{it.rule}] {it.message}
                  {it.hint ? ` — ${it.hint}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <section className="req-card">
        <div className="req-section-head">
          <h3>1. 基本信息</h3>
          <span className="muted">标题、所属项目、严重级别与修复方式是分诊的必填项</span>
        </div>
        <div className="req-form-row">
          <label className="req-field req-field-title">
            <span>缺陷标题</span>
            <input className="text-input" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="缺陷标题" />
          </label>
          <label className="req-field req-field-project">
            <span>所属项目</span>
            <select className="text-input" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="所属项目">
              {projects.length === 0 ? <option value="">（暂无可用项目）</option> : null}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}（{p.folder}）
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="req-form-row">
          <label className="req-field">
            <span>严重级别</span>
            <select className="text-input" value={severity} onChange={(e) => setSeverity(e.target.value)} aria-label="严重级别">
              {BUG_SEVERITY_ORDER.map((s) => (
                <option key={s} value={s}>
                  {BUG_SEVERITY_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="req-field">
            <span>修复方式</span>
            <select className="text-input" value={fixMode} onChange={(e) => setFixMode(e.target.value)} aria-label="修复方式">
              {Object.entries(BUG_FIX_MODE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            {hotfixInvalid ? (
              <span className="req-dirty-hint">hotfix 仅允许 S1/S2 缺陷</span>
            ) : fixMode === 'hotfix' ? (
              <span className="muted">紧急通道跳过独立复现定位，其余分支/回归测试/verify/gate/人工验证/验收不可跳过</span>
            ) : null}
          </label>
        </div>
        <div className="req-form-row">
          <label className="req-field req-field-title">
            <span>环境与版本</span>
            <input
              className="text-input"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              aria-label="环境与版本"
            />
            <span className="muted">用于确认前 B001 校验，例如环境/版本信息</span>
          </label>
          <label className="req-field">
            <span>影响版本</span>
            <input className="text-input" value={affectedVersion} onChange={(e) => setAffectedVersion(e.target.value)} aria-label="影响版本" />
          </label>
          <label className="req-field">
            <span>关联需求（可选）</span>
            <select className="text-input" value={requirement} onChange={(e) => setRequirement(e.target.value)} aria-label="关联需求">
              <option value="">不关联需求</option>
              {projectReqs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} · {r.title}
                </option>
              ))}
            </select>
          </label>
          <label className="req-field">
            <span>DDL（截止时间，可留空）</span>
            <input className="text-input" value={ddl} onChange={(e) => setDdl(e.target.value)} aria-label="DDL 截止时间" />
            <span className="muted">格式：YYYY-MM-DD 或 YYYY-MM-DD HH:mm</span>
          </label>
        </div>
      </section>

      <section className="req-card">
        <div className="req-section-head">
          <h3>2. 现象、复现与期望</h3>
          <span className="muted">复现步骤与期望/实际允许先保存草稿，但确认缺陷（confirm）前必须补齐</span>
        </div>
        <label className="req-field">
          <span>复现步骤</span>
          <textarea
            className="text-input bug-textarea"
            rows={5}
            value={reproSteps}
            onChange={(e) => setReproSteps(e.target.value)}
            aria-label="复现步骤"
          />
        </label>
        <div className="req-form-row">
          <label className="req-field req-field-title">
            <span>期望结果</span>
            <textarea className="text-input bug-textarea" rows={3} value={expected} onChange={(e) => setExpected(e.target.value)} aria-label="期望结果" />
          </label>
          <label className="req-field req-field-title">
            <span>实际结果</span>
            <textarea className="text-input bug-textarea" rows={3} value={actual} onChange={(e) => setActual(e.target.value)} aria-label="实际结果" />
          </label>
        </div>
        <label className="req-field">
          <span>环境与证据 / 日志</span>
          <textarea className="text-input bug-textarea" rows={4} value={evidence} onChange={(e) => setEvidence(e.target.value)} aria-label="环境与证据" />
        </label>
      </section>

      <div className="req-actions">
        <button className="btn" onClick={() => void submit(false)} disabled={busy !== null}>
          {busy === 'save' ? '保存中…' : '保存草稿'}
        </button>
        <button className="btn btn-primary" onClick={() => void submit(true)} disabled={busy !== null}>
          {busy === 'confirm' ? '保存并确认中…' : '保存并确认'}
        </button>
        <span className="muted">保存草稿后进入待分诊（new）详情页；确认后进入已确认（confirmed），可开始复现定位或走 hotfix 快速通道</span>
      </div>
    </div>
  );
}
