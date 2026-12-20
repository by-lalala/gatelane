import type { BoardSnapshot } from '../api/types';
import type { ConnectionState } from '../hooks/useSnapshot';
import { ThemeToggle } from './ThemeToggle';

export type TabKey = 'requirements' | 'bugs' | 'dags' | 'kanban' | 'dag';

interface Props {
  snapshot: BoardSnapshot | null;
  connectionState: ConnectionState;
  tab: TabKey;
  onTab: (t: TabKey) => void;
}

export function TopBar({ snapshot, connectionState, tab, onTab }: Props) {
  const c = snapshot?.counts;
  const connLabel = connectionState === 'open' ? '● 实时连接' : connectionState === 'connecting' ? '◌ 连接中…' : '○ 重连中…';
  // 'dag' is the full project DAG editor opened from the DAG list; keep the parent tab highlighted.
  const activeTab: TabKey = tab === 'dag' ? 'dags' : tab;
  const tabs: { key: TabKey; label: string }[] = [
    { key: 'requirements', label: '需求列表' },
    { key: 'bugs', label: '缺陷列表' },
    { key: 'dags', label: 'DAG 列表' },
    { key: 'kanban', label: '任务卡列表' },
  ];
  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="brand">
          <span className="brand-name">GateLane</span>
          <span className="brand-project">{snapshot?.project ?? '…'}</span>
        </div>
        <div className="topbar-right">
          <div className="stats">
            <span className="stat">
              Agent 槽位 <b>{c ? `${c.slots.used}/${c.slots.total}` : '—'}</b>（工作中 <b>{c ? c.workingAgents : '—'}</b>）
            </span>
            <span className="stat">
              WIP <b>{c ? `${c.wip.inProgress}/${c.wip.limitInProgress}` : '—'}</b>
            </span>
            <span className="stat">
              阻塞 <b>{c ? c.blocked : '—'}</b>
            </span>
            <span className={`conn conn-${connectionState}`}>{connLabel}</span>
          </div>
          <ThemeToggle />
        </div>
      </div>
      <nav className="tabs">
        {tabs.map((t) => (
          <button key={t.key} className={`tab ${activeTab === t.key ? 'tab-active' : ''}`} onClick={() => onTab(t.key)}>
            {t.label}
          </button>
        ))}
        {snapshot?.warnings?.length ? <span className="topbar-warn">⚠ {snapshot.warnings.join('；')}</span> : null}
      </nav>
    </header>
  );
}
