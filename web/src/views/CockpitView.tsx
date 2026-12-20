import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { fetchCockpit, getCachedCockpit } from '../api/client';
import {
  CARD_STATUS_LABELS,
  REQUIREMENT_STATUS_LABELS,
  REQUIREMENT_STATUS_ORDER,
  type CockpitOverview,
  type RequirementStatus,
} from '../api/types';
import { DailyExecutionChart, DonutChart, Sparkline, type DailyBarSeries } from '../components/charts/CockpitCharts';
import { Pagination, usePagination } from '../components/Pagination';
import { ddlDisplay } from '../ddl';

interface Props {
  onOpenProject?: (projectId: string) => void;
  onOpenRequirement?: (requirementId: string) => void;
  onOpenBug?: (bugId: string) => void;
}

const BUG_SEVERITY_ORDER = ['S1', 'S2', 'S3', 'S4'];
const BUG_SEVERITY_COLORS: Record<string, string> = {
  S1: 'var(--ck-red)',
  S2: 'var(--ck-orange)',
  S3: 'var(--ck-amber)',
  S4: 'var(--ck-slate)',
};
const BUG_STATUS_ORDER = ['new', 'confirmed', 'analyzing', 'fixing', 'verifying', 'closed', 'rejected', 'duplicate', 'wontfix'];
const BUG_STATUS_SHORT: Record<string, string> = {
  new: '待分诊',
  confirmed: '已确认',
  analyzing: '复现定位',
  fixing: '修复中',
  verifying: '待验证',
  closed: '已关闭',
  rejected: '已拒绝',
  duplicate: '重复',
  wontfix: '暂不修复',
};

const REQ_COLORS: Record<RequirementStatus, string> = {
  draft: 'var(--ck-slate)',
  ai_review: 'var(--ck-violet)',
  confirmed: 'var(--ck-cyan)',
  splitting: 'var(--ck-amber)',
  developing: 'var(--ck-blue)',
  completed: 'var(--ck-green)',
};

const CARD_ORDER = ['backlog', 'ready', 'planned', 'in_progress', 'verified', 'reviewed', 'merged', 'done', 'blocked', 'rejected'];
const CARD_SHORT_LABELS: Record<string, string> = {
  backlog: '待办',
  ready: '就绪',
  planned: '计划',
  in_progress: '进行',
  verified: '自检',
  reviewed: '评审',
  merged: '合并',
  done: '验收',
  blocked: '阻塞',
  rejected: '驳回',
};
const CARD_COLORS: Record<string, string> = {
  backlog: 'var(--ck-slate)',
  ready: 'var(--ck-cyan)',
  planned: 'var(--ck-teal)',
  in_progress: 'var(--ck-blue)',
  verified: 'var(--ck-lime)',
  reviewed: 'var(--ck-violet)',
  merged: 'var(--ck-amber)',
  done: 'var(--ck-green)',
  blocked: 'var(--ck-orange)',
  rejected: 'var(--ck-red)',
};

const AGENT_LEGEND: { key: 'working' | 'waitingApproval' | 'blocked' | 'stale' | 'exited'; label: string; color: string }[] = [
  { key: 'working', label: '工作中', color: 'var(--ck-green)' },
  { key: 'waitingApproval', label: '待确认', color: 'var(--ck-amber)' },
  { key: 'blocked', label: '阻塞', color: 'var(--ck-orange)' },
  { key: 'stale', label: '心跳超时', color: 'var(--ck-red)' },
  { key: 'exited', label: '已退出', color: 'var(--ck-slate)' },
];

const ROLE_COLORS = [
  'var(--ck-cyan)',
  'var(--ck-violet)',
  'var(--ck-amber)',
  'var(--ck-green)',
  'var(--ck-rose)',
  'var(--ck-teal)',
  'var(--ck-blue)',
  'var(--ck-orange)',
];

const RANGE_OPTIONS: { days: 7 | 14 | 30; label: string }[] = [
  { days: 7, label: '近 7 天' },
  { days: 14, label: '近 14 天' },
  { days: 30, label: '近 30 天' },
];

function fmtNum(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString('en-US');
}

function fmtCompact(n: number | null | undefined): string {
  const v = Number(n ?? 0) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(v >= 10_000 ? 0 : 1)}k`;
  return String(v);
}

function fmtClock(iso: string | null | undefined): string {
  if (!iso) return '—';
  return String(iso).slice(11, 19) || '—';
}

function fmtAge(ms: number): string {
  if (!Number.isFinite(ms) || ms < 15000) return '刚刚';
  if (ms < 60000) return `${Math.round(ms / 1000)} 秒前`;
  if (ms < 3600000) return `${Math.round(ms / 60000)} 分钟前`;
  return `${Math.round(ms / 3600000)} 小时前`;
}

export function CockpitView({ onOpenProject, onOpenRequirement, onOpenBug }: Props) {
  const cached = getCachedCockpit();
  const [data, setData] = useState<CockpitOverview | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(14);
  const [ledgerQuery, setLedgerQuery] = useState('');

  const load = useCallback(async (opts: { silent?: boolean } = {}) => {
    if (!opts.silent) setRefreshing(true);
    try {
      const res = await fetchCockpit();
      setData(res);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load({ silent: !!getCachedCockpit() });
    const timer = setInterval(() => void load({ silent: true }), 5000);
    return () => clearInterval(timer);
  }, [load]);

  const dailyAll = data?.daily.items ?? [];
  const dailyFocus = useMemo(() => dailyAll.slice(-rangeDays), [dailyAll, rangeDays]);

  const ledgerRows = useMemo(() => {
    const rows = [...dailyAll].reverse();
    const q = ledgerQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((p) => {
      if (q === '有活动' || q === 'active') return p.events > 0;
      if (q === '无活动' || q === 'idle') return p.events === 0;
      return p.date.includes(q) || p.date.slice(5).includes(q);
    });
  }, [dailyAll, ledgerQuery]);
  const ledgerPager = usePagination(ledgerRows.length, ledgerQuery.trim(), 10);
  const ledgerPage = ledgerRows.slice(ledgerPager.start, ledgerPager.end);

  const rangeTotals = useMemo(() => {
    const acc = {
      events: 0,
      cardMoves: 0,
      cardsDone: 0,
      requirementsCreated: 0,
      requirementsStarted: 0,
      requirementsCompleted: 0,
      agentActivities: 0,
      tokens: 0,
      gates: 0,
      gatesPassed: 0,
      humanVerifications: 0,
      bugsCreated: 0,
      bugsVerified: 0,
      bugsClosed: 0,
      bugsReopened: 0,
    };
    for (const p of dailyFocus) {
      acc.events += p.events;
      acc.cardMoves += p.cardMoves;
      acc.cardsDone += p.cardsDone;
      acc.requirementsCreated += p.requirementsCreated;
      acc.requirementsStarted += p.requirementsStarted;
      acc.requirementsCompleted += p.requirementsCompleted;
      acc.agentActivities += p.agentActivities;
      acc.tokens += p.tokens;
      acc.gates += p.gates;
      acc.gatesPassed += p.gatesPassed;
      acc.humanVerifications += p.humanVerifications;
      acc.bugsCreated += p.bugsCreated ?? 0;
      acc.bugsVerified += p.bugsVerified ?? 0;
      acc.bugsClosed += p.bugsClosed ?? 0;
      acc.bugsReopened += p.bugsReopened ?? 0;
    }
    return acc;
  }, [dailyFocus]);

  const peakDay = useMemo(() => {
    let best = dailyAll[0] ?? null;
    for (const p of dailyAll) if (!best || p.events > best.events) best = p;
    return best && best.events > 0 ? best : null;
  }, [dailyAll]);

  const hero = (current: CockpitOverview | null) => (
    <div className="ck-hero">
      <div className="ck-hero-copy">
        <div className="ck-eyebrow">
          <span className="ck-live-dot" /> GATELANE MISSION CONTROL · 研发驾驶舱
        </div>
        <h1>研发运行驾驶舱</h1>
        <p className="ck-sub">
          {current
            ? `${current.name} · 工作目录 ${current.rootFolder} · 跨项目聚合项目进度 / 需求进度 / 任务卡 / Agent / Token / DAG 与每日执行轨迹`
            : '正在汇总工作台遥测数据…'}
        </p>
      </div>
      <div className="ck-hero-side">
        <div className="ck-sync">
          <span className="ck-sync-dot" /> 自动刷新 · 每 5s
        </div>
        <div className="ck-sync-time">
          最近同步 <b className="ck-mono">{current ? fmtClock(current.generatedAt) : '—'}</b>
        </div>
        <button className="btn btn-sm ck-refresh" onClick={() => void load()} disabled={refreshing}>
          {refreshing ? '同步中…' : '刷新遥测'}
        </button>
      </div>
    </div>
  );

  if (loading && !data) {
    return (
      <div className="ws-cockpit cockpit">
        {hero(null)}
        {error ? <div className="req-msg req-msg-err">✗ 读取驾驶舱数据失败：{error}</div> : null}
        <div className="ck-kpis">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="ck-kpi ck-skeleton" />
          ))}
        </div>
        <div className="ck-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="ck-panel ck-span-4 ck-skeleton ck-skeleton-panel" />
          ))}
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="ws-cockpit cockpit">
        {hero(null)}
        <div className="req-msg req-msg-err">✗ 读取驾驶舱数据失败：{error ?? '未知错误'}</div>
      </div>
    );
  }

  const { requirements: req, cards, agents, tokens, dags } = data;
  const bugs = data.bugs ?? {
    total: 0,
    open: 0,
    closed: 0,
    bySeverity: {} as Record<string, number>,
    byStatus: {} as Record<string, number>,
    ddlOverdue: 0,
    ddlSoon: 0,
    avgFixHours: null as number | null,
    reopenRate: 0,
    activeList: [],
  };
  const reqDag = dags.requirement;
  const namedDag = dags.named;
  const dagAvg = reqDag.cardsTotal > 0 ? reqDag.avgPercent : namedDag.cardsTotal > 0 ? namedDag.avgPercent : 0;

  const daily14 = dailyAll.slice(-14);
  const reqDaily = daily14.map((p) => p.requirementsCreated + p.requirementsStarted + p.requirementsCompleted);
  const cardDaily = daily14.map((p) => p.cardsDone);
  const agentDaily = daily14.map((p) => p.agentActivities);
  const tokenDaily = daily14.map((p) => p.tokens);
  const bugDaily = daily14.map((p) => (p.bugsCreated ?? 0) + (p.bugsVerified ?? 0) + (p.bugsClosed ?? 0));
  const bugSeverityBars = BUG_SEVERITY_ORDER.map((sev) => ({ key: sev, value: bugs.bySeverity[sev] ?? 0, color: BUG_SEVERITY_COLORS[sev] }));
  const maxBugSev = Math.max(1, ...bugSeverityBars.map((b) => b.value));

  const reqSegments = REQUIREMENT_STATUS_ORDER.map((s) => ({
    key: s,
    label: REQUIREMENT_STATUS_LABELS[s],
    value: req.byStatus[s] ?? 0,
    color: REQ_COLORS[s],
  }));

  const cardDonut = [
    { key: 'done', label: '验收完毕', value: cards.done, color: 'var(--ck-green)' },
    { key: 'inProgress', label: '进行中', value: cards.inProgress, color: 'var(--ck-blue)' },
    { key: 'todo', label: '待开始', value: cards.todo, color: 'var(--ck-slate)' },
    { key: 'blocked', label: '阻塞', value: cards.blocked, color: 'var(--ck-orange)' },
  ];
  const cardBars = CARD_ORDER.map((k) => ({
    key: k,
    label: CARD_SHORT_LABELS[k] ?? CARD_STATUS_LABELS[k] ?? k,
    value: cards.byStatus[k] ?? 0,
    color: CARD_COLORS[k],
  }));
  const maxCardCount = Math.max(1, ...cardBars.map((b) => b.value));

  const agentSegments = AGENT_LEGEND.map((a) => ({ key: a.key, label: a.label, value: agents[a.key], color: a.color }));

  const maxRoleUsed = Math.max(1, ...tokens.byRole.map((r) => r.used));

  const barSeries: DailyBarSeries[] = [
    {
      key: 'requirements',
      label: '需求进展',
      color: 'var(--ck-violet)',
      valueOf: (p) => p.requirementsCreated + p.requirementsStarted + p.requirementsCompleted,
    },
    { key: 'cardsDone', label: '任务卡完成', color: 'var(--ck-green)', valueOf: (p) => p.cardsDone },
    { key: 'humanVerifications', label: '人工验证', color: 'var(--ck-teal)', valueOf: (p) => p.humanVerifications },
    { key: 'agentActivities', label: 'Agent 上报', color: 'var(--ck-cyan)', valueOf: (p) => p.agentActivities },
    { key: 'bugs', label: '缺陷进展', color: 'var(--ck-orange)', valueOf: (p) => (p.bugsCreated ?? 0) + (p.bugsVerified ?? 0) + (p.bugsClosed ?? 0) },
  ];
  const lineSeries = { key: 'events', label: '事件总量', color: 'var(--ck-amber)', valueOf: (p: (typeof dailyAll)[number]) => p.events };

  const maxDailyEvents = Math.max(1, ...dailyAll.map((p) => p.events));

  return (
    <div className="ws-cockpit cockpit">
      {hero(data)}
      {error ? <div className="req-msg req-msg-err">✗ 刷新遥测失败（展示最近一次数据）：{error}</div> : null}

      {/* ------------------------------------------------------------ KPI ribbon */}
      <section className="ck-kpis" aria-label="核心指标">
        <article className="ck-kpi" style={{ '--kpi-accent': 'var(--ck-cyan)' } as CSSProperties}>
          <span className="ck-kpi-eyebrow">PROJECTS / 项目</span>
          <div className="ck-kpi-value ck-mono">{data.projects.length}</div>
          <div className="ck-kpi-sub">
            任务卡 {cards.total} · 需求 {req.total} · 进行中 {req.active}
          </div>
          <div className="ck-kpi-foot">
            {data.projects.length === 0 ? (
              <span className="ck-muted">暂无项目</span>
            ) : (
              <div className="ck-mini-project-bars">
                {data.projects.map((p) => (
                  <span key={p.id} title={`${p.name}：任务卡完成率 ${p.percent}%`}>
                    <i style={{ width: `${Math.max(2, p.percent)}%` }} />
                  </span>
                ))}
              </div>
            )}
          </div>
        </article>

        <article className="ck-kpi" style={{ '--kpi-accent': 'var(--ck-violet)' } as CSSProperties}>
          <span className="ck-kpi-eyebrow">REQUIREMENTS / 需求</span>
          <div className="ck-kpi-value ck-mono">
            {req.completionPercent}
            <small>%</small>
          </div>
          <div className="ck-kpi-sub">
            已完成 {req.completed}/{req.total} · 平均进度 {req.avgProgress}%
          </div>
          <div className="ck-kpi-foot">
            <Sparkline values={reqDaily} color="var(--ck-violet)" height={28} />
          </div>
        </article>

        <article className="ck-kpi" style={{ '--kpi-accent': 'var(--ck-green)' } as CSSProperties}>
          <span className="ck-kpi-eyebrow">TASK CARDS / 任务卡</span>
          <div className="ck-kpi-value ck-mono">
            {cards.percent}
            <small>%</small>
          </div>
          <div className="ck-kpi-sub">
            已验收 {cards.done}/{cards.total} · 进行中 {cards.inProgress} · 阻塞 {cards.blocked}
          </div>
          <div className="ck-kpi-foot">
            <Sparkline values={cardDaily} color="var(--ck-green)" height={28} />
          </div>
        </article>

        <article className="ck-kpi" style={{ '--kpi-accent': 'var(--ck-amber)' } as CSSProperties}>
          <span className="ck-kpi-eyebrow">AGENTS / 运行中</span>
          <div className="ck-kpi-value ck-mono">
            {agents.working}
            <small> 工作中</small>
          </div>
          <div className="ck-kpi-sub">
            槽位 {agents.slotsUsed}/{agents.slotsTotal} · 待确认 {agents.waitingApproval} · 异常 {agents.blocked + agents.stale}
          </div>
          <div className="ck-kpi-foot">
            <Sparkline values={agentDaily} color="var(--ck-cyan)" height={28} />
          </div>
        </article>

        <article className="ck-kpi" style={{ '--kpi-accent': 'var(--ck-rose)' } as CSSProperties}>
          <span className="ck-kpi-eyebrow">TOKENS / 使用量</span>
          <div className="ck-kpi-value ck-mono">{fmtCompact(tokens.used)}</div>
          <div className="ck-kpi-sub">
            {tokens.quota > 0
              ? `限额 ${fmtCompact(tokens.quota)} · 已用 ${tokens.percent}% · 剩余 ${fmtCompact(tokens.remaining ?? 0)}`
              : '尚未设置 Token 额度上限'}
          </div>
          <div className="ck-kpi-foot">
            <Sparkline values={tokenDaily} color="var(--ck-rose)" height={28} />
          </div>
        </article>

        <article className="ck-kpi" style={{ '--kpi-accent': 'var(--ck-orange)' } as CSSProperties}>
          <span className="ck-kpi-eyebrow">BUGS / 缺陷修复</span>
          <div className="ck-kpi-value ck-mono">
            {bugs.open}
            <small> 未关闭</small>
          </div>
          <div className="ck-kpi-sub">
            总数 {bugs.total} · 已关闭 {bugs.closed} · 平均修复 {bugs.avgFixHours !== null ? `${bugs.avgFixHours}h` : '—'}
          </div>
          <div className="ck-kpi-foot">
            <Sparkline values={bugDaily} color="var(--ck-orange)" height={28} />
          </div>
        </article>

        <article className="ck-kpi" style={{ '--kpi-accent': 'var(--ck-blue)' } as CSSProperties}>
          <span className="ck-kpi-eyebrow">DAGS / 编排进度</span>
          <div className="ck-kpi-value ck-mono">
            {dagAvg}
            <small>%</small>
          </div>
          <div className="ck-kpi-sub">
            需求 DAG {reqDag.total} · 命名 DAG {namedDag.total} · 冲突 {dags.errors}
          </div>
          <div className="ck-kpi-foot">
            <div className="ck-bar-track ck-bar-thin">
              <div
                className="ck-bar-fill"
                style={{ width: `${dagAvg}%`, background: 'linear-gradient(90deg, var(--ck-blue), var(--ck-cyan))' }}
              />
            </div>
          </div>
        </article>
      </section>

      {/* ------------------------------------------------------------ bento grid */}
      <section className="ck-grid">
        {/* Project progress — horizontal bar chart */}
        <article className="ck-panel ck-span-4" style={{ animationDelay: '40ms' }}>
          <header className="ck-panel-head">
            <div>
              <div className="ck-eyebrow">PROJECTS</div>
              <h2>项目进度</h2>
            </div>
            <span className="ck-panel-badge">{data.projects.length} 个项目</span>
          </header>
          {data.projects.length === 0 ? (
            <div className="ck-empty">工作台还没有发现项目</div>
          ) : (
            <div className="ck-project-list">
              {data.projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="ck-project-row"
                  onClick={() => onOpenProject?.(p.id)}
                  title={`打开项目 ${p.name}`}
                >
                  <div className="ck-project-top">
                    <div className="ck-project-name">
                      <span className="ck-dot" style={{ background: 'var(--ck-cyan)' }} />
                      <b>{p.name}</b>
                      <code>{p.folder}</code>
                    </div>
                    <span className="ck-project-pct ck-mono">{p.percent}%</span>
                  </div>
                  <div className="ck-bar-track">
                    <div
                      className="ck-bar-fill"
                      style={{
                        width: `${p.percent}%`,
                        background: 'linear-gradient(90deg, var(--ck-blue), var(--ck-cyan))',
                      }}
                    />
                  </div>
                  <div className="ck-project-meta">
                    <span>
                      任务卡 <b>{p.finished}/{p.cardsTotal}</b>
                    </span>
                    <span>
                      需求 <b>{p.requirementsActive}/{p.requirementsTotal}</b>
                    </span>
                    <span>
                      Agent <b>{p.agents.working}</b>
                    </span>
                    <span>
                      Token <b>{fmtCompact(p.tokensUsed)}</b>
                    </span>
                    {p.dagErrors > 0 ? <em className="ck-warn">DAG 冲突 {p.dagErrors}</em> : null}
                    {p.blocked > 0 ? <em className="ck-warn-soft">阻塞卡 {p.blocked}</em> : null}
                  </div>
                </button>
              ))}
            </div>
          )}
          <div className="ck-panel-foot muted">
            <span>
              平均任务卡完成率{' '}
              <b className="ck-mono">
                {Math.round(data.projects.reduce((n, p) => n + p.percent, 0) / Math.max(1, data.projects.length))}%
              </b>
            </span>
            <span>点击项目卡片进入项目管理</span>
          </div>
        </article>

        {/* Requirement progress — donut by status + in-flight list */}
        <article className="ck-panel ck-span-4" style={{ animationDelay: '80ms' }}>
          <header className="ck-panel-head">
            <div>
              <div className="ck-eyebrow">REQUIREMENTS</div>
              <h2>需求进度</h2>
            </div>
            <span className="ck-panel-badge">{req.total} 个需求</span>
          </header>
          <div className="ck-donut-row">
            <DonutChart
              segments={reqSegments}
              size={158}
              thickness={17}
              centerValue={`${req.completionPercent}%`}
              centerLabel="需求完成率"
              emptyLabel="暂无需求"
            />
            <div className="ck-legend-grid">
              {reqSegments.map((s) => (
                <div key={s.key} className={`ck-legend-item ${s.value === 0 ? 'is-zero' : ''}`}>
                  <span className="ck-legend-dot" style={{ background: s.color }} />
                  <span>{s.label}</span>
                  <b className="ck-mono">{s.value}</b>
                </div>
              ))}
            </div>
          </div>
          <div className="ck-mini-stats">
            <span>
              进行中 <b>{req.active}</b>
            </span>
            <span>
              平均进度 <b>{req.avgProgress}%</b>
            </span>
            {req.ddlOverdue > 0 ? (
              <span className="ck-warn">
                DDL 逾期 <b>{req.ddlOverdue}</b>
              </span>
            ) : null}
            {req.ddlSoon > 0 ? (
              <span className="ck-warn-soft">
                3 天内到期 <b>{req.ddlSoon}</b>
              </span>
            ) : null}
          </div>
          <div className="ck-sub-list">
            <div className="ck-sub-title">进行中需求</div>
            {req.activeList.length === 0 ? (
              <div className="ck-empty-inline">当前没有进行中的需求，所有需求均已完成。</div>
            ) : (
              <>
                {req.activeList.slice(0, 5).map((r) => {
                  const ddl = ddlDisplay(r.ddl);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      className="ck-req-row"
                      onClick={() => onOpenRequirement?.(r.id)}
                      title={`打开需求 ${r.id}`}
                    >
                      <div className="ck-req-main">
                        <span className={`ck-req-status ck-status-${r.status}`}>{r.statusLabel}</span>
                        <span className="ck-req-title">{r.title}</span>
                        <b className="ck-mono">{r.percent}%</b>
                      </div>
                      <div className="ck-bar-track ck-bar-thin">
                        <div className="ck-bar-fill" style={{ width: `${r.percent}%`, background: REQ_COLORS[r.status] }} />
                      </div>
                      <div className="ck-req-meta">
                        <span>{r.projectName}</span>
                        <span>
                          任务卡 {r.done}/{r.total}
                        </span>
                        {r.ddl ? (
                          <span className={`ck-ddl ck-ddl-${ddl.tone}`}>
                            DDL {r.ddl} · {ddl.label}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
                {req.active > req.activeList.slice(0, 5).length ? (
                  <div className="ck-more-hint muted">另有 {req.active - 5} 个进行中需求未在此展开</div>
                ) : null}
              </>
            )}
          </div>
        </article>

        {/* Bug-fix workflow — open bugs, severity/status distribution, DDL risk & active list */}
        <article className="ck-panel ck-span-4" style={{ animationDelay: '100ms' }}>
          <header className="ck-panel-head">
            <div>
              <div className="ck-eyebrow">BUGS</div>
              <h2>缺陷修复</h2>
            </div>
            <span className={`ck-panel-badge ${bugs.ddlOverdue > 0 ? 'ck-badge-warn' : ''}`}>
              未关闭 {bugs.open} / 共 {bugs.total}
            </span>
          </header>
          <div className="ck-mini-stats">
            <span>
              已关闭 <b>{bugs.closed}</b>
            </span>
            <span>
              平均修复 <b>{bugs.avgFixHours !== null ? `${bugs.avgFixHours}h` : '—'}</b>
            </span>
            <span>
              重开率 <b>{bugs.reopenRate}%</b>
            </span>
            {bugs.ddlOverdue > 0 ? (
              <span className="ck-warn">
                DDL 逾期 <b>{bugs.ddlOverdue}</b>
              </span>
            ) : null}
            {bugs.ddlSoon > 0 ? (
              <span className="ck-warn-soft">
                3 天内到期 <b>{bugs.ddlSoon}</b>
              </span>
            ) : null}
          </div>
          <div className="bug-ck-sev" aria-label="未关闭缺陷按严重级别分布">
            {bugSeverityBars.map((b) => (
              <div key={b.key} className="bug-ck-sev-row">
                <span className="bug-ck-sev-label">{b.key}</span>
                <div className="ck-bar-track ck-bar-thin">
                  <div className="ck-bar-fill" style={{ width: `${b.value === 0 ? 0 : Math.max(4, (b.value / maxBugSev) * 100)}%`, background: b.color }} />
                </div>
                <b className="ck-mono">{b.value}</b>
              </div>
            ))}
          </div>
          <div className="ck-mini-stats bug-ck-statuses">
            {BUG_STATUS_ORDER.map((s) => (
              <span key={s} className={(bugs.byStatus[s] ?? 0) > 0 ? '' : 'muted'}>
                {BUG_STATUS_SHORT[s]} <b>{bugs.byStatus[s] ?? 0}</b>
              </span>
            ))}
          </div>
          <div className="ck-sub-list ck-scroll-list">
            <div className="ck-sub-title">进行中缺陷</div>
            {bugs.activeList.length === 0 ? (
              <div className="ck-empty-inline">当前没有未关闭的缺陷。</div>
            ) : (
              bugs.activeList.map((b) => {
                const ddl = b.ddl ? ddlDisplay(b.ddl) : null;
                return (
                  <button
                    key={b.id}
                    type="button"
                    className="ck-req-row"
                    onClick={() => onOpenBug?.(b.id)}
                    title={`打开缺陷 ${b.id}`}
                  >
                    <div className="ck-req-main">
                      <span className={`bug-severity bug-severity-${b.severity}`}>{b.severity}</span>
                      <span className="ck-req-title">{b.title}</span>
                      <b className="ck-mono">{b.percent}%</b>
                    </div>
                    <div className="ck-req-meta">
                      <span>{b.statusLabel}</span>
                      <span>{b.projectName}</span>
                      <span>
                        修复卡 {b.done}/{b.total}
                      </span>
                      {b.ddl && ddl ? (
                        <span className={`ck-ddl ck-ddl-${ddl.tone}`}>
                          DDL {b.ddl} · {ddl.label}
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </article>

        {/* Task cards — completion ring + vertical status bars */}
        <article className="ck-panel ck-span-4" style={{ animationDelay: '120ms' }}>
          <header className="ck-panel-head">
            <div>
              <div className="ck-eyebrow">TASK CARDS</div>
              <h2>任务卡进度</h2>
            </div>
            <span className="ck-panel-badge">{cards.total} 张任务卡</span>
          </header>
          <div className="ck-donut-row ck-donut-row-compact">
            <DonutChart
              segments={cardDonut}
              size={128}
              thickness={14}
              centerValue={`${cards.percent}%`}
              centerLabel="完成率"
              emptyLabel="暂无任务卡"
            />
            <div className="ck-legend-col">
              {cardDonut.map((s) => (
                <div key={s.key} className={`ck-legend-item ${s.value === 0 ? 'is-zero' : ''}`}>
                  <span className="ck-legend-dot" style={{ background: s.color }} />
                  <span>{s.label}</span>
                  <b className="ck-mono">{fmtNum(s.value)}</b>
                </div>
              ))}
            </div>
          </div>
          {cards.total === 0 ? (
            <div className="ck-empty">还没有任务卡</div>
          ) : (
            <div className="ck-vbars" role="img" aria-label="任务卡各状态数量柱状图">
              {cardBars.map((b, i) => (
                <div key={b.key} className="ck-vbar-col" title={`${CARD_STATUS_LABELS[b.key] ?? b.key}：${b.value} 张`}>
                  <span className={`ck-vbar-val ck-mono ${b.value === 0 ? 'is-zero' : ''}`}>{b.value}</span>
                  <div className="ck-vbar-track">
                    <div
                      className="ck-vbar-fill"
                      style={{
                        height: `${b.value === 0 ? 0 : Math.max(6, (b.value / maxCardCount) * 100)}%`,
                        background: b.color,
                        animationDelay: `${i * 35}ms`,
                      }}
                    />
                  </div>
                  <span className="ck-vbar-lab">{b.label}</span>
                </div>
              ))}
            </div>
          )}
        </article>

        {/* Agent runtime — donut by category + active agents */}
        <article className="ck-panel ck-span-4" style={{ animationDelay: '160ms' }}>
          <header className="ck-panel-head">
            <div>
              <div className="ck-eyebrow">AGENTS</div>
              <h2>Agent 运行情况</h2>
            </div>
            <span className={`ck-panel-badge ${agents.working > 0 ? 'ck-badge-live' : ''}`}>
              {agents.working > 0 ? `● 工作中 ${agents.working}` : '当前空闲'}
            </span>
          </header>
          <div className="ck-donut-row">
            <DonutChart
              segments={agentSegments}
              size={150}
              thickness={16}
              centerValue={`${agents.working}/${agents.total}`}
              centerLabel="工作中 / 总数"
              emptyLabel="无运行记录"
            />
            <div className="ck-legend-col">
              {agentSegments.map((s) => (
                <div key={s.key} className={`ck-legend-item ${s.value === 0 ? 'is-zero' : ''}`}>
                  <span className="ck-legend-dot" style={{ background: s.color }} />
                  <span>{s.label}</span>
                  <b className="ck-mono">{s.value}</b>
                </div>
              ))}
            </div>
          </div>
          <div className="ck-mini-stats">
            <span>
              槽位占用 <b>{agents.slotsUsed}/{agents.slotsTotal}</b>
            </span>
            <span>
              总运行记录 <b>{agents.total}</b>
            </span>
            {agents.blocked + agents.stale > 0 ? (
              <span className="ck-warn">
                异常 <b>{agents.blocked + agents.stale}</b>
              </span>
            ) : null}
          </div>
          <div className="ck-sub-list ck-scroll-list">
            <div className="ck-sub-title">活跃 Agent</div>
            {agents.active.length === 0 ? (
              <div className="ck-empty-inline">
                当前没有 Agent 在线运行
                <br />
                <code>gatelane agent report --card &lt;id&gt; --state working --tokens &lt;n&gt;</code>
              </div>
            ) : (
              agents.active.map((a) => (
                <div key={`${a.project}:${a.card}:${a.agent}`} className="ck-agent-row">
                  <span className={`ck-agent-dot ck-agent-${a.category}`} />
                  <div className="ck-agent-main">
                    <b>{a.card}</b>
                    <span>{a.agent}</span>
                  </div>
                  <div className="ck-agent-meta">
                    <span className={`ck-state ck-state-${a.category}`}>{a.state}</span>
                    <span className="ck-muted">
                      {a.projectName} · {fmtAge(a.heartbeatAgeMs)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </article>

        {/* Token usage — KPI + trend + per-role bars */}
        <article className="ck-panel ck-span-4" style={{ animationDelay: '200ms' }}>
          <header className="ck-panel-head">
            <div>
              <div className="ck-eyebrow">TOKENS</div>
              <h2>Token 使用情况</h2>
            </div>
            <span className={`ck-panel-badge ${tokens.quota > 0 && tokens.percent >= 85 ? 'ck-badge-warn' : ''}`}>
              {tokens.quota > 0 ? `已用 ${tokens.percent}%` : '未设置上限'}
            </span>
          </header>
          <div className="ck-token-hero">
            <div className="ck-token-copy">
              <div className="ck-token-used ck-mono">{fmtNum(tokens.used)}</div>
              <div className="ck-token-sub muted">
                {tokens.quota > 0
                  ? `有限额度 ${fmtNum(tokens.quota)} · 剩余 ${fmtNum(tokens.remaining ?? 0)}`
                  : '各角色未设置 Token 上限，按实际消耗统计'}
              </div>
            </div>
            <div className="ck-token-spark">
              <Sparkline values={tokenDaily} color="var(--ck-rose)" height={44} />
              <span className="ck-spark-cap">近 14 天事件 Token</span>
            </div>
          </div>
          {tokens.quota > 0 ? (
            <div className="ck-bar-track">
              <div
                className="ck-bar-fill"
                style={{
                  width: `${Math.min(100, tokens.percent)}%`,
                  background: 'linear-gradient(90deg, var(--ck-teal), var(--ck-amber))',
                }}
              />
            </div>
          ) : null}
          <div className="ck-sub-list ck-scroll-list">
            <div className="ck-sub-title">角色 Token 消耗 / 额度</div>
            {tokens.byRole.length === 0 ? (
              <div className="ck-empty-inline">尚未配置 Agent 角色</div>
            ) : (
              tokens.byRole.map((r, i) => {
                const color = ROLE_COLORS[i % ROLE_COLORS.length];
                const width =
                  r.quota > 0
                    ? Math.min(100, Math.round((r.used / r.quota) * 100))
                    : Math.round((r.used / maxRoleUsed) * 100);
                return (
                  <div key={r.id} className={`ck-role-row ${r.enabled ? '' : 'is-disabled'}`} title={`${r.name}（${r.model}）· ${r.kindLabel}`}>
                    <div className="ck-role-top">
                      <span className="ck-role-name">
                        <i style={{ background: color }} />
                        {r.name}
                        <code>{r.model}</code>
                      </span>
                      <span className="ck-mono ck-role-num">
                        {fmtCompact(r.used)}
                        {r.quota > 0 ? ` / ${fmtCompact(r.quota)}` : ' / ∞'}
                      </span>
                    </div>
                    <div className="ck-bar-track ck-bar-thin">
                      <div
                        className="ck-bar-fill"
                        style={{ width: `${r.used > 0 ? Math.max(2, width) : 0}%`, background: color }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </article>

        {/* DAG progress — avg ring + requirement / named DAG lists */}
        <article className="ck-panel ck-span-4" style={{ animationDelay: '240ms' }}>
          <header className="ck-panel-head">
            <div>
              <div className="ck-eyebrow">DAGS</div>
              <h2>DAG 进度</h2>
            </div>
            <span className={`ck-panel-badge ${dags.errors > 0 || namedDag.invalid > 0 ? 'ck-badge-warn' : ''}`}>
              {reqDag.total + namedDag.total} 个 DAG
            </span>
          </header>
          <div className="ck-dag-top">
            <DonutChart
              segments={
                dagAvg > 0
                  ? [{ key: 'dag', label: 'DAG 平均进度', value: dagAvg, color: 'var(--ck-cyan)' }]
                  : []
              }
              max={100}
              size={122}
              thickness={13}
              centerValue={`${dagAvg}%`}
              centerLabel="平均进度"
              emptyLabel="暂无 DAG"
            />
            <div className="ck-dag-stats">
              <div>
                <span className="muted">需求专属 DAG</span>
                <b className="ck-mono">{reqDag.total}</b>
                <small>
                  {reqDag.cardsDone}/{reqDag.cardsTotal} 张卡完成 · 完成 {reqDag.completed}
                </small>
              </div>
              <div>
                <span className="muted">命名 DAG</span>
                <b className="ck-mono">{namedDag.total}</b>
                <small>
                  校验通过 {namedDag.valid}
                  {namedDag.invalid > 0 ? ` · 异常 ${namedDag.invalid}` : ''} · {namedDag.cardsDone}/{namedDag.cardsTotal} 张卡
                </small>
              </div>
              <div>
                <span className="muted">依赖冲突</span>
                <b className={`ck-mono ${dags.errors > 0 ? 'ck-warn' : ''}`}>{dags.errors}</b>
                <small>来自项目任务卡依赖图校验</small>
              </div>
            </div>
          </div>
          <div className="ck-sub-list ck-scroll-list">
            {reqDag.items.length > 0 ? <div className="ck-sub-title">需求 DAG 进度</div> : null}
            {reqDag.items.map((d) => (
              <button
                key={d.requirementId}
                type="button"
                className="ck-dag-row"
                onClick={() => onOpenRequirement?.(d.requirementId)}
                title={`打开需求 ${d.requirementId}`}
              >
                <div className="ck-dag-row-top">
                  <b>{d.title}</b>
                  <span className="ck-mono">
                    {d.cardsDone}/{d.cardsTotal} · {d.percent}%
                  </span>
                </div>
                <div className="ck-bar-track ck-bar-thin">
                  <div
                    className="ck-bar-fill"
                    style={{
                      width: `${d.percent}%`,
                      background: 'linear-gradient(90deg, var(--ck-blue), var(--ck-cyan))',
                    }}
                  />
                </div>
                <div className="ck-dag-meta">
                  <span>{d.projectName}</span>
                  <span>{d.startMode === 'scheduled' ? `定时 ${d.schedule || '—'}` : '手动启动'}</span>
                  {d.tokenQuota > 0 ? <span>限额 {fmtCompact(d.tokenQuota)}</span> : null}
                  <span>{d.statusLabel}</span>
                </div>
              </button>
            ))}
            {namedDag.items.length > 0 ? <div className="ck-sub-title">命名 DAG</div> : null}
            {namedDag.items.map((d) => (
              <div key={`${d.project}:${d.id}`} className="ck-dag-row ck-dag-row-static">
                <div className="ck-dag-row-top">
                  <b>{d.name}</b>
                  <span className="ck-mono">
                    {d.cardsDone}/{d.cards} · {d.percent}%
                  </span>
                </div>
                <div className="ck-bar-track ck-bar-thin">
                  <div
                    className="ck-bar-fill"
                    style={{ width: `${d.percent}%`, background: d.valid ? 'var(--ck-violet)' : 'var(--ck-red)' }}
                  />
                </div>
                <div className="ck-dag-meta">
                  <span>{d.projectName}</span>
                  <span className={d.valid ? 'ck-ok' : 'ck-warn'}>
                    {d.valid ? '校验通过' : `校验异常${d.warnings ? ` · ${d.warnings} 警告` : ''}`}
                  </span>
                </div>
              </div>
            ))}
            {reqDag.items.length === 0 && namedDag.items.length === 0 ? (
              <div className="ck-empty-inline">还没有编排任何 DAG。可在项目的 DAG 列表中新建，或为需求编排专属 DAG。</div>
            ) : null}
          </div>
        </article>

        {/* Daily execution — combo chart + heatmap + ledger */}
        <article className="ck-panel ck-span-12 ck-daily-panel" style={{ animationDelay: '280ms' }}>
          <header className="ck-panel-head ck-daily-head">
            <div>
              <div className="ck-eyebrow">EXECUTION TIMELINE</div>
              <h2>过往每天执行情况</h2>
              <p className="ck-panel-sub">
                统计区间 {dailyFocus[0]?.date ?? data.daily.rangeStart} → {dailyFocus[dailyFocus.length - 1]?.date ?? data.daily.rangeEnd} ·
                数据来源：工作台与各项目事件流（.gatelane/metrics/events.jsonl）
              </p>
            </div>
            <div className="ck-range-tabs" role="tablist" aria-label="时间范围">
              {RANGE_OPTIONS.map((o) => (
                <button
                  key={o.days}
                  type="button"
                  role="tab"
                  aria-selected={rangeDays === o.days}
                  className={`ck-range-tab ${rangeDays === o.days ? 'is-active' : ''}`}
                  onClick={() => setRangeDays(o.days)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </header>

          <div className="ck-daily-grid">
            <div className="ck-daily-chart-col">
              <div className="ck-daily-legend">
                {barSeries.map((s) => (
                  <span key={s.key}>
                    <i style={{ background: s.color }} />
                    {s.label}
                  </span>
                ))}
                <span>
                  <i className="ck-line-swatch" style={{ background: lineSeries.color }} />
                  {lineSeries.label}（右轴）
                </span>
              </div>
              <DailyExecutionChart items={dailyFocus} bars={barSeries} line={lineSeries} height={304} />
            </div>

            <aside className="ck-daily-side">
              <div className="ck-side-block">
                <div className="ck-side-label">30 天活跃热力</div>
                <div className="ck-heat" aria-label="近 30 天事件活跃热力图">
                  {dailyAll.map((p) => {
                    const lvl = p.events === 0 ? 0 : Math.min(4, Math.ceil((p.events / maxDailyEvents) * 4));
                    return <span key={p.date} className={`ck-heat-cell ck-heat-${lvl}`} title={`${p.date} · ${p.events} 个事件`} />;
                  })}
                </div>
                <div className="ck-heat-axis">
                  <span>{dailyAll[0]?.date.slice(5) ?? ''}</span>
                  <span>{dailyAll[dailyAll.length - 1]?.date.slice(5) ?? ''}</span>
                </div>
              </div>
              <div className="ck-side-block">
                <div className="ck-side-label">区间累计（{rangeDays} 天）</div>
                <div className="ck-range-stats">
                  <div>
                    <span className="muted">事件总量</span>
                    <b className="ck-mono">{fmtNum(rangeTotals.events)}</b>
                  </div>
                  <div>
                    <span className="muted">任务卡完成</span>
                    <b className="ck-mono ck-ok">{fmtNum(rangeTotals.cardsDone)}</b>
                  </div>
                  <div>
                    <span className="muted">需求完成</span>
                    <b className="ck-mono">{fmtNum(rangeTotals.requirementsCompleted)}</b>
                  </div>
                  <div>
                    <span className="muted">Agent 上报</span>
                    <b className="ck-mono">{fmtNum(rangeTotals.agentActivities)}</b>
                  </div>
                  <div>
                    <span className="muted">事件 Token</span>
                    <b className="ck-mono">{fmtNum(rangeTotals.tokens)}</b>
                  </div>
                  <div>
                    <span className="muted">门禁通过</span>
                    <b className="ck-mono">
                      {rangeTotals.gatesPassed}/{rangeTotals.gates}
                    </b>
                  </div>
                  <div>
                    <span className="muted">缺陷关闭</span>
                    <b className="ck-mono">{fmtNum(rangeTotals.bugsClosed)}</b>
                  </div>
                  <div>
                    <span className="muted">缺陷新增</span>
                    <b className="ck-mono">{fmtNum(rangeTotals.bugsCreated)}</b>
                  </div>
                </div>
              </div>
              <div className="ck-peak">
                <span className="ck-side-label">峰值日</span>
                {peakDay ? (
                  <b>
                    {peakDay.date.slice(5)} · {peakDay.events} 事件 · {peakDay.cardsDone} 卡完成
                  </b>
                ) : (
                  <span className="muted">近 30 天暂无事件</span>
                )}
              </div>
            </aside>
          </div>

          <div className="ck-ledger">
            <div className="ck-ledger-head">
              <div className="ck-sub-title">每日执行明细</div>
              <div className="list-toolbar ck-ledger-tools">
                <input
                  className="search-input"
                  placeholder="搜索日期（如 2026-12 或 12-19）或 有活动 / 无活动…"
                  aria-label="搜索每日执行记录"
                  value={ledgerQuery}
                  onChange={(e) => setLedgerQuery(e.target.value)}
                />
                <span className="muted list-toolbar-count">
                  共 {ledgerRows.length} 天{ledgerQuery.trim() ? `，匹配 ${ledgerRows.length} 天` : ''}
                </span>
              </div>
            </div>
            <div className="table-scroll">
              <table className="ck-daily-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>事件</th>
                    <th>卡片流转</th>
                    <th>任务卡完成</th>
                    <th>需求 新/启/完</th>
                    <th>缺陷 新/验/关/重</th>
                    <th>Agent 上报</th>
                    <th>Token</th>
                    <th>门禁 通过/总</th>
                    <th>人工验证</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerPage.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="agents-empty">
                        当前搜索条件下没有每日执行记录
                      </td>
                    </tr>
                  ) : (
                    ledgerPage.map((p) => (
                      <tr key={p.date} className={p.date === data.daily.rangeEnd ? 'ck-today-row' : ''}>
                        <td className="ck-mono">
                          {p.date}
                          {p.date === data.daily.rangeEnd ? <span className="ck-today-tag">今天</span> : null}
                        </td>
                        <td className="ck-mono">{p.events}</td>
                        <td className="ck-mono">{p.cardMoves}</td>
                        <td className={`ck-mono ${p.cardsDone > 0 ? 'ck-ok' : ''}`}>{p.cardsDone}</td>
                        <td className="ck-mono">
                          {p.requirementsCreated}/{p.requirementsStarted}/{p.requirementsCompleted}
                        </td>
                        <td className="ck-mono">
                          {p.bugsCreated ?? 0}/{p.bugsVerified ?? 0}/{p.bugsClosed ?? 0}/{p.bugsReopened ?? 0}
                        </td>
                        <td className="ck-mono">{p.agentActivities}</td>
                        <td className="ck-mono">{fmtNum(p.tokens)}</td>
                        <td className="ck-mono">
                          {p.gatesPassed}/{p.gates}
                        </td>
                        <td className="ck-mono">{p.humanVerifications}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination state={ledgerPager} unit="天" className="list-pager" />
          </div>
        </article>
      </section>
    </div>
  );
}
