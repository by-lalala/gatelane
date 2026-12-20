/*
 * GateLane DSH web client half.
 *
 * Loaded by the DSH web shell via window.__ModuleLoader__.load; the factory
 * only requires platform-provided modules (react), so this file is a
 * self-contained CJS bundle and is copied verbatim to lib/client.js.
 *
 * The left sidebar entry ("GateLane 看板") opens a native React panel inside
 * DSH. It reads GateLane data through the host plugin's exact Fetch route
 * (GET /api/gatelane/panel), which proxies the loopback GateLane board server.
 * No iframe or external web page is embedded.
 */
window.__ModuleLoader__.load({
  id: 'dsh-gatelane',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const ID = 'dsh-gatelane';
    const TITLE = 'GateLane 看板';
    const DEFAULT_BOARD_URL = 'http://127.0.0.1:4173';
    const STORAGE_KEY = 'dsh-gatelane.board.url';
    const PANEL_API = 'api/gatelane/panel';
    const POLL_MS = 6000;
    const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];

    const CARD_STATUS_LABELS = {
      backlog: '待办',
      ready: '就绪',
      planned: '已计划',
      in_progress: '进行中',
      verified: '已自检',
      reviewed: '已评审',
      merged: '已合并',
      done: '验收完毕',
      blocked: '阻塞',
      rejected: '已驳回',
    };
    const CARD_STATUS_ORDER = [
      'in_progress',
      'blocked',
      'verified',
      'reviewed',
      'ready',
      'planned',
      'backlog',
      'merged',
      'done',
      'rejected',
    ];

    const REQ_STATUS_LABELS = {
      draft: '草稿',
      ai_review: 'AI 优化',
      confirmed: '已确认',
      splitting: '任务拆分',
      developing: '开发中',
      completed: '开发完毕',
    };
    const REQ_STATUS_ORDER = ['draft', 'ai_review', 'confirmed', 'splitting', 'developing', 'completed'];

    const BUG_STATUS_LABELS = {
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
    const BUG_STATUS_ORDER = ['new', 'confirmed', 'analyzing', 'fixing', 'verifying', 'closed', 'rejected', 'duplicate', 'wontfix'];
    const BUG_OPEN_STATUSES = ['new', 'confirmed', 'analyzing', 'fixing', 'verifying'];

    const AGENT_STATE_LABELS = {
      claimed: '已认领',
      working: '工作中',
      testing: '测试中',
      verifying: '验证中',
      waiting_approval: '待确认',
      blocked: '已阻塞',
      exited: '已退出',
    };

    const STYLES = `
.gl-root { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; box-sizing: border-box; color: inherit; font-family: inherit; font-size: 13px; line-height: 1.45; }
.gl-root * { box-sizing: border-box; }
.gl-header { display: flex; align-items: center; gap: 10px; padding: 14px 18px 10px; flex-wrap: wrap; flex: 0 0 auto; }
.gl-logo { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 9px; background: color-mix(in srgb, #3b82f6 14%, transparent); color: #2563eb; flex: 0 0 auto; }
.gl-heading { display: flex; flex-direction: column; min-width: 0; gap: 2px; }
.gl-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.gl-title { font-size: 16px; font-weight: 650; margin: 0; line-height: 1.2; letter-spacing: .1px; }
.gl-sub { font-size: 11.5px; opacity: .58; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 62vw; }
.gl-status { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; opacity: .72; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 6%, transparent); white-space: nowrap; }
.gl-dot { width: 6px; height: 6px; border-radius: 50%; background: #16a34a; box-shadow: 0 0 0 2px color-mix(in srgb, #16a34a 22%, transparent); }
.gl-status-off .gl-dot { background: #d97706; box-shadow: 0 0 0 2px color-mix(in srgb, #d97706 22%, transparent); }
.gl-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 5px 10px; border-radius: 7px; border: 1px solid color-mix(in srgb, currentColor 16%, transparent); background: color-mix(in srgb, currentColor 3%, transparent); color: inherit; font: inherit; font-size: 12px; line-height: 1.3; cursor: pointer; text-decoration: none; white-space: nowrap; }
.gl-btn:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
.gl-btn-primary { background: #2563eb; border-color: #2563eb; color: #fff; }
.gl-btn-primary:hover { background: #1d4ed8; }
.gl-btn-active { background: color-mix(in srgb, currentColor 10%, transparent); }
.gl-spacer { flex: 1 1 auto; }
.gl-settings { display: flex; align-items: center; gap: 8px; padding: 0 18px 10px; flex-wrap: wrap; flex: 0 0 auto; }
.gl-settings-label { font-size: 12px; opacity: .64; }
.gl-input { flex: 1 1 220px; min-width: 0; max-width: 420px; padding: 6px 9px; border-radius: 7px; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); background: color-mix(in srgb, currentColor 2%, transparent); color: inherit; font: inherit; font-size: 12px; }
.gl-input:focus { outline: 2px solid color-mix(in srgb, #3b82f6 45%, transparent); outline-offset: 1px; }
.gl-settings-hint, .gl-settings-error { font-size: 11.5px; }
.gl-settings-hint { opacity: .55; }
.gl-settings-error { color: #dc2626; }
.gl-banner { margin: 0 18px 8px; padding: 7px 10px; border-radius: 7px; border: 1px solid color-mix(in srgb, #f59e0b 35%, transparent); background: color-mix(in srgb, #f59e0b 10%, transparent); font-size: 12px; flex: 0 0 auto; }
.gl-tabs { display: flex; gap: 2px; padding: 0 18px; border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent); overflow-x: auto; flex: 0 0 auto; }
.gl-tab { appearance: none; background: transparent; border: 0; border-bottom: 2px solid transparent; color: inherit; opacity: .62; padding: 8px 10px 7px; font: inherit; font-size: 12.5px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.gl-tab:hover { opacity: .86; }
.gl-tab-active { opacity: 1; font-weight: 600; border-bottom-color: #2563eb; }
.gl-tab-count { font-size: 10.5px; font-weight: 500; opacity: .72; padding: 0 5px; border-radius: 999px; background: color-mix(in srgb, currentColor 8%, transparent); line-height: 16px; font-variant-numeric: tabular-nums; }
.gl-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 16px 18px 26px; }
.gl-body::-webkit-scrollbar { width: 8px; height: 8px; }
.gl-body::-webkit-scrollbar-thumb { background: color-mix(in srgb, currentColor 16%, transparent); border-radius: 999px; }
.gl-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
.gl-kpi { border: 1px solid color-mix(in srgb, currentColor 10%, transparent); border-radius: 10px; padding: 11px 13px; background: color-mix(in srgb, currentColor 2.5%, transparent); min-width: 0; }
.gl-kpi-label { font-size: 11.5px; opacity: .6; }
.gl-kpi-value { font-size: 22px; font-weight: 650; line-height: 1.2; margin-top: 3px; font-variant-numeric: tabular-nums; }
.gl-kpi-sub { font-size: 11px; opacity: .55; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gl-section { margin-bottom: 18px; }
.gl-section-head { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; flex-wrap: wrap; }
.gl-section-title { font-size: 12.5px; font-weight: 650; opacity: .86; margin: 0; letter-spacing: .2px; }
.gl-count { font-size: 11px; opacity: .55; }
.gl-grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; align-items: start; }
.gl-list { display: flex; flex-direction: column; gap: 6px; }
.gl-row { display: flex; align-items: center; gap: 10px; padding: 9px 11px; border: 1px solid color-mix(in srgb, currentColor 10%, transparent); border-radius: 8px; background: color-mix(in srgb, currentColor 2%, transparent); min-width: 0; }
.gl-row-main { flex: 1 1 auto; min-width: 0; }
.gl-row-title { font-size: 12.5px; font-weight: 520; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 6px; }
.gl-row-sub { font-size: 11px; opacity: .56; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gl-row-meta { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; flex-wrap: wrap; justify-content: flex-end; }
.gl-muted { font-size: 11px; opacity: .6; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gl-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace; font-size: 11px; }
.gl-id { flex: 0 0 auto; padding: 1px 6px; border-radius: 5px; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); background: color-mix(in srgb, currentColor 4%, transparent); opacity: .8; }
.gl-badge { --gl-tone: #6b7280; display: inline-flex; align-items: center; gap: 3px; padding: 0 7px; border-radius: 999px; font-size: 10.5px; line-height: 18px; white-space: nowrap; color: var(--gl-tone); border: 1px solid color-mix(in srgb, var(--gl-tone) 32%, transparent); background: color-mix(in srgb, var(--gl-tone) 12%, transparent); font-variant-numeric: tabular-nums; }
.gl-badge[data-tone="green"] { --gl-tone: #15803d; }
.gl-badge[data-tone="blue"] { --gl-tone: #1d4ed8; }
.gl-badge[data-tone="amber"] { --gl-tone: #b45309; }
.gl-badge[data-tone="red"] { --gl-tone: #b91c1c; }
.gl-badge[data-tone="purple"] { --gl-tone: #6d28d9; }
body[data-ds-dark-theme] .gl-badge[data-tone="green"] { --gl-tone: #4ade80; }
body[data-ds-dark-theme] .gl-badge[data-tone="blue"] { --gl-tone: #60a5fa; }
body[data-ds-dark-theme] .gl-badge[data-tone="amber"] { --gl-tone: #fbbf24; }
body[data-ds-dark-theme] .gl-badge[data-tone="red"] { --gl-tone: #f87171; }
body[data-ds-dark-theme] .gl-badge[data-tone="purple"] { --gl-tone: #c084fc; }
body[data-ds-dark-theme] .gl-logo { color: #60a5fa; }
body[data-ds-dark-theme] .gl-danger { color: #f87171; }
body[data-ds-dark-theme] .gl-settings-error { color: #f87171; }
body[data-ds-dark-theme] .gl-dot { background: #4ade80; }
.gl-bar { height: 5px; border-radius: 999px; background: color-mix(in srgb, currentColor 10%, transparent); overflow: hidden; }
.gl-bar-fill { height: 100%; border-radius: 999px; background: #3b82f6; transition: width .25s ease; }
.gl-bar-fill[data-tone="green"] { background: #16a34a; }
.gl-bar-fill[data-tone="amber"] { background: #f59e0b; }
.gl-bar-fill[data-tone="red"] { background: #ef4444; }
.gl-project-card { appearance: none; width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer; display: flex; flex-direction: column; gap: 7px; padding: 11px 13px; border: 1px solid color-mix(in srgb, currentColor 10%, transparent); border-radius: 10px; background: color-mix(in srgb, currentColor 2%, transparent); }
.gl-project-card:hover { border-color: color-mix(in srgb, #3b82f6 45%, transparent); background: color-mix(in srgb, #3b82f6 5%, transparent); }
.gl-project-top { display: flex; align-items: center; gap: 10px; min-width: 0; }
.gl-project-stats { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 11px; opacity: .62; font-variant-numeric: tabular-nums; }
.gl-danger { color: #dc2626; opacity: 1; }
.gl-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.gl-select-wrap { display: inline-flex; align-items: center; gap: 6px; }
.gl-select { padding: 5px 8px; border-radius: 7px; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); background: color-mix(in srgb, currentColor 3%, transparent); color: inherit; font: inherit; font-size: 12px; max-width: 280px; }
.gl-select option { background: Canvas; color: CanvasText; }
.gl-progress-cell { width: 132px; flex: 0 0 auto; }
.gl-progress-text { font-size: 10.5px; opacity: .62; text-align: right; margin-bottom: 3px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gl-empty { border: 1px dashed color-mix(in srgb, currentColor 20%, transparent); border-radius: 10px; padding: 22px; text-align: center; opacity: .6; font-size: 12px; }
.gl-empty-inline { padding: 12px; font-size: 11.5px; }
.gl-loading { display: flex; align-items: center; justify-content: center; flex: 1 1 auto; min-height: 200px; opacity: .62; font-size: 12.5px; }
.gl-offline { max-width: 540px; margin: 36px auto; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 12px; padding: 20px 22px; display: flex; flex-direction: column; gap: 10px; background: color-mix(in srgb, currentColor 2%, transparent); }
.gl-offline-title { font-size: 15px; font-weight: 650; }
.gl-offline-text { font-size: 12px; opacity: .72; line-height: 1.65; }
.gl-offline-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
.gl-code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; padding: 1px 5px; border-radius: 5px; background: color-mix(in srgb, currentColor 7%, transparent); }
.gl-chips { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
.gl-chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border-radius: 6px; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); background: color-mix(in srgb, currentColor 3%, transparent); font-size: 11px; line-height: 20px; max-width: 100%; }
.gl-chip-title { opacity: .72; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px; }
.gl-wave-row { display: flex; align-items: flex-start; gap: 10px; padding: 7px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 7%, transparent); }
.gl-wave-row:last-child { border-bottom: 0; }
.gl-wave-label { flex: 0 0 64px; font-size: 11.5px; opacity: .62; padding-top: 2px; font-variant-numeric: tabular-nums; }
.gl-issue { display: flex; flex-direction: column; gap: 2px; padding: 8px 11px; border-radius: 8px; border: 1px solid color-mix(in srgb, #f59e0b 28%, transparent); background: color-mix(in srgb, #f59e0b 7%, transparent); }
.gl-issue[data-level="error"] { border-color: color-mix(in srgb, #ef4444 32%, transparent); background: color-mix(in srgb, #ef4444 8%, transparent); }
.gl-issue-head { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 550; }
.gl-issue-msg { font-size: 11.5px; opacity: .78; }
.gl-issue-hint { font-size: 11px; opacity: .58; }
.gl-arrow { opacity: .4; }
.gl-compact .gl-header { padding: 10px 12px 8px; }
.gl-compact .gl-tabs { padding: 0 12px; }
.gl-compact .gl-body { padding: 12px 12px 20px; }
.gl-compact .gl-settings { padding: 0 12px 8px; }
.gl-compact .gl-banner { margin: 0 12px 8px; }
.gl-compact .gl-title { font-size: 15px; }
.gl-compact .gl-logo { width: 30px; height: 30px; }
.gl-compact .gl-kpis { gap: 8px; margin-bottom: 12px; }
.gl-compact .gl-kpi { padding: 9px 11px; }
.gl-compact .gl-kpi-value { font-size: 19px; }
.gl-compact .gl-progress-cell { width: 100px; }
`;

    let styleMounted = false;
    function ensureStyles() {
      if (styleMounted || typeof document === 'undefined') return;
      styleMounted = true;
      try {
        const old = document.querySelectorAll('style[data-dsh-gatelane]');
        old.forEach((el) => el.remove());
        const el = document.createElement('style');
        el.setAttribute('data-dsh-gatelane', '1');
        el.textContent = STYLES;
        document.head.appendChild(el);
      } catch (_e) {
        /* style injection is best-effort */
      }
    }

    function GateLaneIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 20;
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('rect', { x: 3, y: 4, width: 6, height: 5, rx: 1.2 }),
        h('rect', { x: 15, y: 4, width: 6, height: 5, rx: 1.2 }),
        h('rect', { x: 9, y: 15, width: 6, height: 5, rx: 1.2 }),
        h('path', { d: 'M6 9v2.5h6V15' }),
        h('path', { d: 'M18 9v2.5h-6' })
      );
    }

    function normalizeBoardUrl(value) {
      const raw = String(value == null ? '' : value).trim();
      if (!raw) return null;
      let url;
      try {
        url = new URL(raw);
      } catch (_e) {
        return null;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      const host = url.hostname.toLowerCase();
      if (LOOPBACK_HOSTS.indexOf(host) === -1) return null;
      if (url.username || url.password || url.search || url.hash) return null;
      if (url.pathname !== '/' && url.pathname !== '') return null;
      return url.protocol + '//' + url.host;
    }

    function readSavedUrl() {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        const normalized = normalizeBoardUrl(saved);
        if (normalized) return normalized;
      } catch (_e) {
        /* localStorage may be unavailable */
      }
      return DEFAULT_BOARD_URL;
    }

    function pad2(n) {
      return n < 10 ? '0' + n : '' + n;
    }

    function fmtClock(date) {
      if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
      return pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds());
    }

    function fmtDateTime(value) {
      if (!value) return '';
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return String(value);
      return (
        d.getFullYear() +
        '-' +
        pad2(d.getMonth() + 1) +
        '-' +
        pad2(d.getDate()) +
        ' ' +
        pad2(d.getHours()) +
        ':' +
        pad2(d.getMinutes())
      );
    }

    function fmtNum(value) {
      return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—';
    }

    function fmtAge(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
      if (ms < 1000) return '刚刚';
      if (ms < 60000) return Math.round(ms / 1000) + ' 秒前';
      return Math.round(ms / 60000) + ' 分钟前';
    }

    function cardTone(status) {
      if (status === 'done' || status === 'merged' || status === 'verified' || status === 'reviewed') return 'green';
      if (status === 'in_progress') return 'blue';
      if (status === 'blocked' || status === 'rejected') return 'red';
      if (status === 'ready' || status === 'planned') return 'amber';
      return 'gray';
    }

    function reqTone(status) {
      if (status === 'completed') return 'green';
      if (status === 'developing') return 'blue';
      if (status === 'confirmed' || status === 'splitting') return 'amber';
      if (status === 'ai_review') return 'purple';
      return 'gray';
    }

    function bugTone(status) {
      if (status === 'closed') return 'green';
      if (status === 'fixing' || status === 'verifying') return 'blue';
      if (status === 'analyzing') return 'purple';
      if (status === 'new' || status === 'confirmed') return 'amber';
      return 'gray';
    }

    function severityTone(severity) {
      if (severity === 'S1') return 'red';
      if (severity === 'S2') return 'amber';
      if (severity === 'S3') return 'blue';
      return 'gray';
    }

    function agentStateTone(state) {
      if (state === 'working' || state === 'testing' || state === 'verifying') return 'blue';
      if (state === 'blocked' || state === 'waiting_approval') return 'red';
      if (state === 'claimed') return 'amber';
      return 'gray';
    }

    function Badge(props) {
      return h('span', { className: 'gl-badge', 'data-tone': props.tone || 'gray' }, props.children);
    }

    function ProgressBar(props) {
      const percent = Math.max(0, Math.min(100, Number(props.percent) || 0));
      return h(
        'div',
        { className: 'gl-bar' + (props.className ? ' ' + props.className : '') },
        h('div', { className: 'gl-bar-fill', 'data-tone': props.tone || 'blue', style: { width: percent + '%' } })
      );
    }

    function EmptyState(props) {
      return h('div', { className: 'gl-empty' + (props.inline ? ' gl-empty-inline' : '') }, props.children || '暂无数据');
    }

    function Kpi(props) {
      return h(
        'div',
        { className: 'gl-kpi' },
        h('div', { className: 'gl-kpi-label' }, props.label),
        h('div', { className: 'gl-kpi-value' }, props.value),
        props.sub ? h('div', { className: 'gl-kpi-sub' }, props.sub) : null
      );
    }

    function ProjectSelector(props) {
      const projects = Array.isArray(props.projects) ? props.projects : [];
      if (!projects.length) return null;
      return h(
        'label',
        { className: 'gl-select-wrap' },
        h('span', { className: 'gl-muted' }, '项目'),
        h(
          'select',
          {
            className: 'gl-select',
            value: props.value || '',
            onChange: (e) => props.onChange && props.onChange(e.target.value),
            'aria-label': '选择项目',
          },
          projects.map((p) =>
            h(
              'option',
              { key: p.id, value: p.id },
              p.name ? p.name + '（' + p.id + '）' : String(p.id)
            )
          )
        )
      );
    }

    function OverviewTab(props) {
      const data = props.data || {};
      const workspace = data.workspace || {};
      const totals = workspace.totals || {};
      const projects = Array.isArray(workspace.projects) ? workspace.projects : [];
      const reqItems =
        data.requirements && Array.isArray(data.requirements.requirements) ? data.requirements.requirements : [];
      const bugItems = data.bugs && Array.isArray(data.bugs.bugs) ? data.bugs.bugs : [];
      const activeReqs = reqItems.filter((r) => r && r.status !== 'completed').slice(0, 6);
      const openBugs = bugItems.filter((b) => b && BUG_OPEN_STATUSES.indexOf(b.status) !== -1).slice(0, 5);
      const agents = [];
      projects.forEach((p) => {
        const list = Array.isArray(p.activeAgents) ? p.activeAgents : [];
        list.forEach((a) => agents.push(Object.assign({}, a, { projectName: p.name || p.id })));
      });
      const issues = Array.isArray(workspace.issues) ? workspace.issues : [];

      const kpis = [
        {
          label: '项目',
          value: fmtNum(totals.projects),
          sub: workspace.name || workspace.rootFolder || '',
        },
        {
          label: '任务卡',
          value: fmtNum(totals.cards),
          sub: '已验收 ' + (totals.finished ?? 0) + ' · 进行中 ' + (totals.inProgress ?? 0),
        },
        {
          label: '工作中 Agent',
          value: fmtNum(totals.workingAgents),
          sub: '槽位 ' + (totals.slotsUsed ?? 0) + '/' + (totals.slotsTotal ?? 0),
        },
        {
          label: '进行中需求',
          value: fmtNum(totals.requirementsActive),
          sub: '需求总数 ' + (totals.requirements ?? 0),
        },
        {
          label: '未关闭缺陷',
          value: fmtNum(totals.bugsOpen ?? 0),
          sub: '缺陷总数 ' + (totals.bugs ?? 0),
        },
      ];

      const projectSection = h(
        'div',
        { className: 'gl-section' },
        h(
          'div',
          { className: 'gl-section-head' },
          h('h2', { className: 'gl-section-title' }, '项目进度'),
          h('span', { className: 'gl-count' }, projects.length + ' 个项目')
        ),
        projects.length === 0
          ? h(EmptyState, null, '工作台暂无项目')
          : h(
              'div',
              { className: 'gl-list' },
              projects.map((p) =>
                h(
                  'button',
                  {
                    key: p.id,
                    type: 'button',
                    className: 'gl-project-card',
                    onClick: () => props.onOpenProject && props.onOpenProject(p.id),
                    title: '查看该项目的任务卡',
                  },
                  h(
                    'div',
                    { className: 'gl-project-top' },
                    h(
                      'div',
                      { className: 'gl-row-main' },
                      h('div', { className: 'gl-row-title' }, p.name || p.id),
                      h('div', { className: 'gl-row-sub' }, p.folder || p.id)
                    ),
                    h(
                      'div',
                      { className: 'gl-row-meta' },
                      h(Badge, { tone: (p.percent ?? 0) >= 100 ? 'green' : 'blue' }, (p.percent ?? 0) + '%'),
                      h('span', { className: 'gl-muted' }, (p.finished ?? 0) + '/' + (p.cardsTotal ?? 0) + ' 卡')
                    )
                  ),
                  h(ProgressBar, { percent: p.percent ?? 0, tone: (p.percent ?? 0) >= 100 ? 'green' : 'blue' }),
                  h(
                    'div',
                    { className: 'gl-project-stats' },
                    h('span', null, '进行中 ' + (p.inProgress ?? 0)),
                    h('span', null, '阻塞 ' + (p.blocked ?? 0)),
                    h('span', null, 'Agent ' + ((p.agents && p.agents.working) ?? 0)),
                    h('span', null, '需求 ' + (p.requirementsActive ?? 0) + '/' + (p.requirementsTotal ?? 0)),
                    h('span', null, '缺陷 ' + (p.bugsOpen ?? 0) + '/' + (p.bugsTotal ?? 0)),
                    (p.dagErrors ?? 0) > 0
                      ? h('span', { className: 'gl-danger' }, 'DAG 问题 ' + p.dagErrors)
                      : null
                  )
                )
              )
            )
      );

      const reqSection = h(
        'div',
        { className: 'gl-section' },
        h(
          'div',
          { className: 'gl-section-head' },
          h('h2', { className: 'gl-section-title' }, '进行中的需求'),
          h('span', { className: 'gl-count' }, reqItems.length + ' 个需求')
        ),
        activeReqs.length === 0
          ? h(EmptyState, { inline: true }, '暂无进行中的需求')
          : h(
              'div',
              { className: 'gl-list' },
              activeReqs.map((r) =>
                h(
                  'div',
                  { key: r.id, className: 'gl-row' },
                  h(
                    'div',
                    { className: 'gl-row-main' },
                    h('div', { className: 'gl-row-title' }, r.title || r.id),
                    h(
                      'div',
                      { className: 'gl-row-sub' },
                      [
                        r.projectName || r.project || '',
                        r.owner || '',
                        r.ddl ? 'DDL ' + r.ddl : '',
                        r.updatedAt ? '更新 ' + fmtDateTime(r.updatedAt) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    )
                  ),
                  h(
                    'div',
                    { className: 'gl-row-meta' },
                    h(Badge, { tone: reqTone(r.status) }, r.statusLabel || REQ_STATUS_LABELS[r.status] || r.status || '未知'),
                    h('span', { className: 'gl-muted' }, (r.progress ? r.progress.percent : 0) + '%')
                  )
                )
              )
            )
      );

      const bugSection = h(
        'div',
        { className: 'gl-section' },
        h(
          'div',
          { className: 'gl-section-head' },
          h('h2', { className: 'gl-section-title' }, '未关闭的缺陷'),
          h('span', { className: 'gl-count' }, bugItems.length + ' 个缺陷')
        ),
        openBugs.length === 0
          ? h(EmptyState, { inline: true }, '暂无未关闭的缺陷')
          : h(
              'div',
              { className: 'gl-list' },
              openBugs.map((b) =>
                h(
                  'div',
                  { key: b.id, className: 'gl-row' },
                  h(
                    'div',
                    { className: 'gl-row-main' },
                    h('div', { className: 'gl-row-title' }, b.title || b.id),
                    h(
                      'div',
                      { className: 'gl-row-sub' },
                      [
                        b.projectName || b.project || '',
                        b.severityLabel || b.severity || '',
                        b.ddl ? 'DDL ' + b.ddl : '',
                        b.updatedAt ? '更新 ' + fmtDateTime(b.updatedAt) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    )
                  ),
                  h(
                    'div',
                    { className: 'gl-row-meta' },
                    h(Badge, { tone: severityTone(b.severity) }, b.severity || 'S?'),
                    h(Badge, { tone: bugTone(b.status) }, b.statusLabel || BUG_STATUS_LABELS[b.status] || b.status || '未知')
                  )
                )
              )
            )
      );

      const agentSection = h(
        'div',
        { className: 'gl-section' },
        h(
          'div',
          { className: 'gl-section-head' },
          h('h2', { className: 'gl-section-title' }, '运行中的 Agent'),
          h('span', { className: 'gl-count' }, agents.length + ' 个')
        ),
        agents.length === 0
          ? h(EmptyState, { inline: true }, '暂无运行中的 Agent')
          : h(
              'div',
              { className: 'gl-list' },
              agents.map((a, idx) =>
                h(
                  'div',
                  { key: (a.projectName || '') + ':' + (a.card || '') + ':' + idx, className: 'gl-row' },
                  h(
                    'div',
                    { className: 'gl-row-main' },
                    h(
                      'div',
                      { className: 'gl-row-title' },
                      h('span', { className: 'gl-id gl-mono' }, a.card || '—'),
                      a.agent || 'Agent'
                    ),
                    h(
                      'div',
                      { className: 'gl-row-sub' },
                      [a.projectName || '', a.step || '', fmtAge(a.heartbeatAgeMs)].filter(Boolean).join(' · ')
                    )
                  ),
                  h(
                    'div',
                    { className: 'gl-row-meta' },
                    h(Badge, { tone: agentStateTone(a.state) }, AGENT_STATE_LABELS[a.state] || a.state || '未知')
                  )
                )
              )
            )
      );

      const issueSection =
        issues.length > 0
          ? h(
              'div',
              { className: 'gl-section' },
              h(
                'div',
                { className: 'gl-section-head' },
                h('h2', { className: 'gl-section-title' }, '工作台问题'),
                h('span', { className: 'gl-count' }, issues.length + ' 条')
              ),
              h(
                'div',
                { className: 'gl-list' },
                issues.map((it, idx) =>
                  h(
                    'div',
                    { key: (it.rule || 'issue') + ':' + idx, className: 'gl-issue', 'data-level': it.level || 'warn' },
                    h(
                      'div',
                      { className: 'gl-issue-head' },
                      it.rule ? h(Badge, { tone: it.level === 'error' ? 'red' : 'amber' }, it.rule) : null,
                      it.target || ''
                    ),
                    h('div', { className: 'gl-issue-msg' }, it.message || ''),
                    it.hint ? h('div', { className: 'gl-issue-hint' }, it.hint) : null
                  )
                )
              )
            )
          : null;

      return h(
        'div',
        null,
        h('div', { className: 'gl-kpis' }, kpis.map((k) => h(Kpi, { key: k.label, label: k.label, value: k.value, sub: k.sub }))),
        projectSection,
        h('div', { className: 'gl-grid-2' }, reqSection, bugSection),
        agentSection,
        issueSection
      );
    }

    function RequirementsTab(props) {
      const data = props.data || {};
      const payload = data.requirements || {};
      const items = Array.isArray(payload.requirements) ? payload.requirements : [];
      const counts = payload.counts || {};
      const countChips = REQ_STATUS_ORDER.filter((s) => Number(counts[s]) > 0).map((s) =>
        h('span', { key: s, className: 'gl-chip' }, (REQ_STATUS_LABELS[s] || s) + ' ' + counts[s])
      );

      if (items.length === 0) return h(EmptyState, null, '暂无需求');
      return h(
        'div',
        null,
        countChips.length > 0
          ? h('div', { className: 'gl-toolbar' }, h('div', { className: 'gl-chips' }, countChips))
          : null,
        h(
          'div',
          { className: 'gl-list' },
          items.map((r) =>
            h(
              'div',
              { key: r.id, className: 'gl-row' },
              h(
                'div',
                { className: 'gl-row-main' },
                h('div', { className: 'gl-row-title' }, r.title || r.id),
                h(
                  'div',
                  { className: 'gl-row-sub' },
                  [
                    r.projectName || r.project || '',
                    r.id,
                    r.owner || '',
                    r.ddl ? 'DDL ' + r.ddl : '',
                    r.updatedAt ? '更新 ' + fmtDateTime(r.updatedAt) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                )
              ),
              h(
                'div',
                { className: 'gl-row-meta' },
                h(Badge, { tone: reqTone(r.status) }, r.statusLabel || REQ_STATUS_LABELS[r.status] || r.status || '未知'),
                h(
                  'div',
                  { className: 'gl-progress-cell' },
                  h(
                    'div',
                    { className: 'gl-progress-text' },
                    (r.progress ? r.progress.done : 0) +
                      '/' +
                      (r.progress ? r.progress.total : 0) +
                      ' · ' +
                      (r.progress ? r.progress.percent : 0) +
                      '%'
                  ),
                  h(ProgressBar, {
                    percent: r.progress ? r.progress.percent : 0,
                    tone: r.status === 'completed' ? 'green' : 'blue',
                  })
                )
              )
            )
          )
        )
      );
    }

    function BugsTab(props) {
      const data = props.data || {};
      const payload = data.bugs || {};
      const items = Array.isArray(payload.bugs) ? payload.bugs : [];
      const counts = payload.counts || {};
      const countChips = BUG_STATUS_ORDER.filter((s) => Number(counts[s]) > 0).map((s) =>
        h('span', { key: s, className: 'gl-chip' }, (BUG_STATUS_LABELS[s] || s) + ' ' + counts[s])
      );

      if (items.length === 0) return h(EmptyState, null, '暂无缺陷');
      return h(
        'div',
        null,
        countChips.length > 0
          ? h('div', { className: 'gl-toolbar' }, h('div', { className: 'gl-chips' }, countChips))
          : null,
        h(
          'div',
          { className: 'gl-list' },
          items.map((b) =>
            h(
              'div',
              { key: b.id, className: 'gl-row' },
              h(
                'div',
                { className: 'gl-row-main' },
                h('div', { className: 'gl-row-title' }, b.title || b.id),
                h(
                  'div',
                  { className: 'gl-row-sub' },
                  [
                    b.projectName || b.project || '',
                    b.id,
                    b.fixModeLabel || '',
                    b.branch ? '分支 ' + b.branch : '',
                    b.ddl ? 'DDL ' + b.ddl : '',
                    b.updatedAt ? '更新 ' + fmtDateTime(b.updatedAt) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                )
              ),
              h(
                'div',
                { className: 'gl-row-meta' },
                h(Badge, { tone: severityTone(b.severity) }, b.severityLabel || b.severity || 'S?'),
                h(Badge, { tone: bugTone(b.status) }, b.statusLabel || BUG_STATUS_LABELS[b.status] || b.status || '未知'),
                h(
                  'div',
                  { className: 'gl-progress-cell' },
                  h(
                    'div',
                    { className: 'gl-progress-text' },
                    (b.progress ? b.progress.done : 0) +
                      '/' +
                      (b.progress ? b.progress.total : 0) +
                      ' · ' +
                      (b.progress ? b.progress.percent : 0) +
                      '%'
                  ),
                  h(ProgressBar, {
                    percent: b.progress ? b.progress.percent : 0,
                    tone: b.status === 'closed' ? 'green' : 'blue',
                  })
                )
              )
            )
          )
        )
      );
    }

    function CardsTab(props) {
      const data = props.data || {};
      const workspace = data.workspace || {};
      const projects = Array.isArray(workspace.projects) ? workspace.projects : [];
      const snapshot = data.snapshot;
      const toolbar = h(
        'div',
        { className: 'gl-toolbar' },
        h(ProjectSelector, { projects, value: props.projectId, onChange: props.onProjectChange }),
        snapshot && snapshot.counts
          ? h(
              'div',
              { className: 'gl-chips' },
              h(
                'span',
                { className: 'gl-chip' },
                'WIP ' +
                  ((snapshot.counts.wip && snapshot.counts.wip.inProgress) ?? 0) +
                  '/' +
                  ((snapshot.counts.wip && snapshot.counts.wip.limitInProgress) ?? 0)
              ),
              h(
                'span',
                { className: 'gl-chip' },
                'Agent ' + (snapshot.counts.workingAgents ?? 0) + '/' + ((snapshot.counts.slots && snapshot.counts.slots.total) ?? 0)
              ),
              h('span', { className: 'gl-chip' }, '阻塞 ' + (snapshot.counts.blocked ?? 0)),
              snapshot.generatedAt
                ? h('span', { className: 'gl-muted' }, '生成 ' + fmtDateTime(snapshot.generatedAt))
                : null
            )
          : null
      );

      if (!snapshot) {
        return h(
          'div',
          null,
          toolbar,
          data.snapshotError
            ? h('div', { className: 'gl-banner' }, '读取项目快照失败：' + data.snapshotError)
            : null,
          h(EmptyState, null, projects.length === 0 ? '工作台暂无项目' : '该项目暂无任务卡快照')
        );
      }

      const cards = Array.isArray(snapshot.cards) ? snapshot.cards : [];
      const issues = snapshot.dag && Array.isArray(snapshot.dag.issues) ? snapshot.dag.issues : [];
      const byStatus = {};
      cards.forEach((c) => {
        const s = c.status || 'backlog';
        if (!byStatus[s]) byStatus[s] = [];
        byStatus[s].push(c);
      });
      const order = CARD_STATUS_ORDER.slice();
      Object.keys(byStatus).forEach((s) => {
        if (order.indexOf(s) === -1 && byStatus[s].length > 0) order.push(s);
      });

      const issueSummary =
        issues.length > 0
          ? h(
              'div',
              { className: 'gl-banner', style: { margin: '0 0 12px' } },
              'DAG 有 ' + issues.length + ' 条规则问题，可在「DAG」页查看详情。'
            )
          : null;

      if (cards.length === 0) {
        return h('div', null, toolbar, issueSummary, h(EmptyState, null, '该项目暂无任务卡'));
      }

      return h(
        'div',
        null,
        toolbar,
        issueSummary,
        order
          .filter((s) => byStatus[s] && byStatus[s].length > 0)
          .map((status) =>
            h(
              'div',
              { key: status, className: 'gl-section' },
              h(
                'div',
                { className: 'gl-section-head' },
                h('h2', { className: 'gl-section-title' }, CARD_STATUS_LABELS[status] || status),
                h('span', { className: 'gl-count' }, byStatus[status].length + ' 张')
              ),
              h(
                'div',
                { className: 'gl-list' },
                byStatus[status].map((c) => {
                  const subParts = [];
                  if (c.requirement) subParts.push('需求 ' + c.requirement);
                  if (c.bug) subParts.push('缺陷 ' + c.bug);
                  if (Array.isArray(c.dependsOn) && c.dependsOn.length > 0) subParts.push('依赖 ' + c.dependsOn.join(', '));
                  return h(
                    'div',
                    { key: c.id, className: 'gl-row' },
                    h('span', { className: 'gl-id gl-mono' }, c.id),
                    h(
                      'div',
                      { className: 'gl-row-main' },
                      h('div', { className: 'gl-row-title' }, c.title || c.id),
                      h('div', { className: 'gl-row-sub' }, subParts.join(' · ') || c.type || '')
                    ),
                    h(
                      'div',
                      { className: 'gl-row-meta' },
                      c.critical ? h(Badge, { tone: 'red' }, '关键') : null,
                      c.risk && c.risk !== 'low'
                        ? h(
                            Badge,
                            { tone: c.risk === 'high' ? 'red' : 'amber' },
                            c.risk === 'high' ? '高风险' : c.risk === 'medium' ? '中风险' : String(c.risk)
                          )
                        : null,
                      c.wave != null ? h(Badge, { tone: 'gray' }, 'W' + c.wave) : null,
                      h(Badge, { tone: cardTone(c.status) }, CARD_STATUS_LABELS[c.status] || c.status || '未知')
                    )
                  );
                })
              )
            )
          )
      );
    }

    function DagTab(props) {
      const data = props.data || {};
      const workspace = data.workspace || {};
      const projects = Array.isArray(workspace.projects) ? workspace.projects : [];
      const snapshot = data.snapshot;
      const toolbar = h(
        'div',
        { className: 'gl-toolbar' },
        h(ProjectSelector, { projects, value: props.projectId, onChange: props.onProjectChange })
      );
      if (!snapshot) {
        return h('div', null, toolbar, h(EmptyState, null, '暂无 DAG 数据'));
      }
      const dag = snapshot.dag || {};
      const cards = Array.isArray(snapshot.cards) ? snapshot.cards : [];
      const titles = {};
      cards.forEach((c) => {
        titles[c.id] = c.title || c.id;
      });
      const waves = Array.isArray(dag.waves) ? dag.waves : [];
      const critical = Array.isArray(dag.criticalPath) ? dag.criticalPath : [];
      const issues = Array.isArray(dag.issues) ? dag.issues : [];

      const cardChip = (id, idx) =>
        h(
          'span',
          { key: String(id) + ':' + idx, className: 'gl-chip', title: titles[id] || String(id) },
          h('span', { className: 'gl-mono' }, id),
          titles[id] && titles[id] !== id ? h('span', { className: 'gl-chip-title' }, titles[id]) : null
        );

      return h(
        'div',
        null,
        toolbar,
        h('div', { className: 'gl-kpis' },
          h(Kpi, { label: '波次', value: fmtNum(waves.length), sub: '任务卡 ' + cards.length + ' 张' }),
          h(Kpi, { label: '关键路径', value: fmtNum(critical.length), sub: critical.length > 0 ? critical.join(' → ') : '暂无' }),
          h(Kpi, { label: 'DAG 问题', value: fmtNum(issues.length), sub: issues.length > 0 ? '需要处理' : '检查通过' })
        ),
        h(
          'div',
          { className: 'gl-section' },
          h('div', { className: 'gl-section-head' }, h('h2', { className: 'gl-section-title' }, '波次分层')),
          waves.length === 0
            ? h(EmptyState, { inline: true }, '暂无波次数据')
            : h(
                'div',
                null,
                waves.map((w) =>
                  h(
                    'div',
                    { key: w.level, className: 'gl-wave-row' },
                    h('div', { className: 'gl-wave-label' }, '第 ' + w.level + ' 波'),
                    h(
                      'div',
                      { className: 'gl-chips' },
                      (Array.isArray(w.cards) ? w.cards : []).map((cid, idx) => cardChip(cid, idx))
                    )
                  )
                )
              )
        ),
        h(
          'div',
          { className: 'gl-section' },
          h('div', { className: 'gl-section-head' }, h('h2', { className: 'gl-section-title' }, '关键路径')),
          critical.length === 0
            ? h(EmptyState, { inline: true }, '暂无关键路径')
            : h(
                'div',
                { className: 'gl-chips' },
                critical.reduce((acc, cid, idx) => {
                  if (idx > 0) acc.push(h('span', { key: 'arrow-' + idx, className: 'gl-arrow' }, '→'));
                  acc.push(cardChip(cid, idx));
                  return acc;
                }, [])
              )
        ),
        h(
          'div',
          { className: 'gl-section' },
          h(
            'div',
            { className: 'gl-section-head' },
            h('h2', { className: 'gl-section-title' }, '规则问题'),
            h('span', { className: 'gl-count' }, issues.length + ' 条')
          ),
          issues.length === 0
            ? h(EmptyState, { inline: true }, 'DAG 检查通过，没有问题')
            : h(
                'div',
                { className: 'gl-list' },
                issues.map((it, idx) =>
                  h(
                    'div',
                    { key: (it.rule || 'issue') + ':' + idx, className: 'gl-issue', 'data-level': it.level || 'warn' },
                    h(
                      'div',
                      { className: 'gl-issue-head' },
                      it.rule ? h(Badge, { tone: it.level === 'error' ? 'red' : 'amber' }, it.rule) : null,
                      it.target || ''
                    ),
                    h('div', { className: 'gl-issue-msg' }, it.message || ''),
                    it.hint ? h('div', { className: 'gl-issue-hint' }, it.hint) : null
                  )
                )
              )
        )
      );
    }

    function buildPanelUrl(base, projectId) {
      const qs = new URLSearchParams();
      qs.set('base', base);
      if (projectId) qs.set('project', projectId);
      return PANEL_API + '?' + qs.toString();
    }

    function GateLanePanel(props) {
      const compact = !!(props && props.compact);
      const [base, setBase] = useState(readSavedUrl);
      const [draft, setDraft] = useState(readSavedUrl);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [settingsError, setSettingsError] = useState('');
      const [tab, setTab] = useState('overview');
      const [projectId, setProjectId] = useState('');
      const [data, setData] = useState(null);
      const [status, setStatus] = useState('loading');
      const [error, setError] = useState('');
      const [updatedAt, setUpdatedAt] = useState(null);
      const [nonce, setNonce] = useState(0);
      const seqRef = useRef(0);
      const abortRef = useRef(null);
      const hasDataRef = useRef(false);

      useEffect(() => {
        ensureStyles();
      }, []);

      const load = useCallback(async () => {
        if (abortRef.current) {
          try {
            abortRef.current.abort();
          } catch (_e) {
            /* ignore */
          }
        }
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        abortRef.current = controller;
        const seq = ++seqRef.current;
        try {
          const res = await fetch(buildPanelUrl(base, projectId), {
            cache: 'no-store',
            ...(controller ? { signal: controller.signal } : {}),
          });
          let body = null;
          try {
            body = await res.json();
          } catch (_e) {
            body = null;
          }
          if (seq !== seqRef.current) return;
          if (!res.ok || !body || body.ok === false) {
            throw new Error((body && body.error) || '看板服务返回 HTTP ' + res.status);
          }
          hasDataRef.current = true;
          setData(body);
          setStatus('ok');
          setError('');
          setUpdatedAt(new Date());
        } catch (err) {
          if (seq !== seqRef.current) return;
          if (controller && controller.signal.aborted) return;
          setStatus('error');
          setError(err && err.message ? String(err.message) : String(err));
        }
      }, [base, projectId]);

      useEffect(() => {
        void load();
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return;
          void load();
        }, POLL_MS);
        return () => {
          clearInterval(timer);
          seqRef.current++;
          if (abortRef.current) {
            try {
              abortRef.current.abort();
            } catch (_e) {
              /* ignore */
            }
            abortRef.current = null;
          }
        };
      }, [load, nonce]);

      const saveSettings = () => {
        const next = normalizeBoardUrl(draft);
        if (!next) {
          setSettingsError('请输入本机回环地址，例如 http://127.0.0.1:4173');
          return;
        }
        try {
          localStorage.setItem(STORAGE_KEY, next);
        } catch (_e) {
          /* ignore persistence errors */
        }
        setSettingsError('');
        setSettingsOpen(false);
        if (next !== base) {
          hasDataRef.current = false;
          setData(null);
          setStatus('loading');
          setError('');
          setUpdatedAt(null);
          setProjectId('');
          setBase(next);
          setDraft(next);
        } else {
          setNonce((n) => n + 1);
        }
      };

      const workspace = data && data.workspace ? data.workspace : null;
      const totals = workspace && workspace.totals ? workspace.totals : null;
      const projects = workspace && Array.isArray(workspace.projects) ? workspace.projects : [];
      const activeProjectId =
        projectId || (data && data.projectId ? String(data.projectId) : '') || (projects[0] ? String(projects[0].id) : '');

      let statusText = '加载中…';
      let statusOff = true;
      if (status === 'ok') {
        statusText = updatedAt ? '已连接 · ' + fmtClock(updatedAt) : '已连接';
        statusOff = false;
      } else if (status === 'error') {
        statusText = data ? '连接中断 · 显示上次数据' : '未连接';
      }

      const header = h(
        'div',
        { className: 'gl-header' },
        h('span', { className: 'gl-logo' }, h(GateLaneIcon, { size: compact ? 18 : 22 })),
        h(
          'div',
          { className: 'gl-heading' },
          h(
            'div',
            { className: 'gl-title-row' },
            h('h1', { className: 'gl-title' }, TITLE),
            h('span', { className: 'gl-status' + (statusOff ? ' gl-status-off' : '') }, h('span', { className: 'gl-dot' }), statusText)
          ),
          h('div', { className: 'gl-sub' }, workspace ? [workspace.name || 'GateLane', workspace.rootFolder || ''].filter(Boolean).join(' · ') : base)
        ),
        h('span', { className: 'gl-spacer' }),
        h(
          'button',
          { type: 'button', className: 'gl-btn', onClick: () => setNonce((n) => n + 1), title: '立即刷新' },
          '刷新'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'gl-btn' + (settingsOpen ? ' gl-btn-active' : ''),
            onClick: () => {
              setDraft(base);
              setSettingsError('');
              setSettingsOpen((v) => !v);
            },
            title: '设置本机看板地址',
          },
          '地址'
        ),
        h(
          'a',
          { className: 'gl-btn', href: base, target: '_blank', rel: 'noreferrer', title: '在浏览器打开完整 GateLane 看板' },
          '浏览器打开'
        )
      );

      const settingsRow = settingsOpen
        ? h(
            'div',
            { className: 'gl-settings' },
            h('span', { className: 'gl-settings-label' }, '看板地址'),
            h('input', {
              className: 'gl-input',
              value: draft,
              onChange: (e) => setDraft(e.target.value),
              onKeyDown: (e) => {
                if (e.key === 'Enter') saveSettings();
              },
              spellCheck: false,
              'aria-label': 'GateLane 看板地址',
              placeholder: DEFAULT_BOARD_URL,
            }),
            h('button', { type: 'button', className: 'gl-btn gl-btn-primary', onClick: saveSettings }, '连接'),
            settingsError
              ? h('span', { className: 'gl-settings-error' }, settingsError)
              : h('span', { className: 'gl-settings-hint' }, '本机回环地址，例如 http://127.0.0.1:4173')
          )
        : null;

      const staleBanner =
        data && status === 'error'
          ? h(
              'div',
              { className: 'gl-banner' },
              '暂时无法连接看板服务，显示的是上次数据' + (updatedAt ? '（' + fmtClock(updatedAt) + '）' : '') + '：' + error
            )
          : null;

      if (!data) {
        const body =
          status === 'loading'
            ? h('div', { className: 'gl-loading' }, '正在加载 GateLane 数据…')
            : h(
                'div',
                { className: 'gl-offline' },
                h('div', { className: 'gl-offline-title' }, '无法连接 GateLane 看板服务'),
                h('div', { className: 'gl-offline-text' }, error || '未检测到本机看板服务。'),
                h(
                  'div',
                  { className: 'gl-offline-text' },
                  '在包含 .gatelane 的项目根目录运行 ',
                  h('code', { className: 'gl-code' }, 'gatelane board'),
                  '，然后点击重试。当前地址：',
                  h('code', { className: 'gl-code' }, base),
                  '。'
                ),
                h(
                  'div',
                  { className: 'gl-offline-actions' },
                  h(
                    'button',
                    { type: 'button', className: 'gl-btn gl-btn-primary', onClick: () => setNonce((n) => n + 1) },
                    '重试'
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'gl-btn',
                      onClick: () => {
                        setDraft(base);
                        setSettingsError('');
                        setSettingsOpen(true);
                      },
                    },
                    '修改地址'
                  )
                )
              );
        return h(
          'div',
          { className: 'gl-root' + (compact ? ' gl-compact' : ''), style: { minHeight: compact ? 260 : 420 } },
          header,
          settingsRow,
          body
        );
      }

      const reqPayload = data.requirements || {};
      const reqTotal = typeof reqPayload.total === 'number' ? reqPayload.total : Array.isArray(reqPayload.requirements) ? reqPayload.requirements.length : undefined;
      const bugPayload = data.bugs || {};
      const bugTotal = typeof bugPayload.total === 'number' ? bugPayload.total : Array.isArray(bugPayload.bugs) ? bugPayload.bugs.length : undefined;
      const snapshot = data.snapshot;
      const cardCount = snapshot && Array.isArray(snapshot.cards) ? snapshot.cards.length : totals ? totals.cards : undefined;
      const dagWaveCount =
        snapshot && snapshot.dag && Array.isArray(snapshot.dag.waves) ? snapshot.dag.waves.length : undefined;

      const tabs = [
        { id: 'overview', label: '总览' },
        { id: 'cards', label: '任务卡', count: cardCount },
        { id: 'requirements', label: '需求', count: reqTotal },
        { id: 'bugs', label: '缺陷', count: bugTotal },
        { id: 'dag', label: 'DAG', count: dagWaveCount },
      ];

      let tabBody = null;
      if (tab === 'overview') {
        tabBody = h(OverviewTab, {
          data,
          onOpenProject: (pid) => {
            setProjectId(String(pid));
            setTab('cards');
          },
        });
      } else if (tab === 'cards') {
        tabBody = h(CardsTab, { data, projectId: activeProjectId, onProjectChange: setProjectId });
      } else if (tab === 'requirements') {
        tabBody = h(RequirementsTab, { data });
      } else if (tab === 'bugs') {
        tabBody = h(BugsTab, { data });
      } else if (tab === 'dag') {
        tabBody = h(DagTab, { data, projectId: activeProjectId, onProjectChange: setProjectId });
      }

      return h(
        'div',
        { className: 'gl-root' + (compact ? ' gl-compact' : ''), style: { minHeight: compact ? 260 : 420 } },
        header,
        settingsRow,
        staleBanner,
        h(
          'div',
          { className: 'gl-tabs', role: 'tablist' },
          tabs.map((t) =>
            h(
              'button',
              {
                key: t.id,
                type: 'button',
                role: 'tab',
                'aria-selected': tab === t.id ? 'true' : 'false',
                className: 'gl-tab' + (tab === t.id ? ' gl-tab-active' : ''),
                onClick: () => setTab(t.id),
              },
              t.label,
              t.count != null ? h('span', { className: 'gl-tab-count' }, t.count) : null
            )
          )
        ),
        h('div', { className: 'gl-body' }, tabBody)
      );
    }

    function FullPanel() {
      return h(GateLanePanel, { compact: false });
    }

    function RightPanel() {
      return h(GateLanePanel, { compact: true });
    }

    function SidebarIcon(props) {
      return h(GateLaneIcon, { size: props && typeof props.size === 'number' ? props.size : 20 });
    }

    function apply(ctx) {
      const slots = ctx.slots;
      if (!slots || typeof slots.register !== 'function') return;

      // Top-level sidebar entry next to the built-in panels (same place as dsh-context).
      slots.inject('main', () =>
        slots.register({ name: 'main', key: ID }, FullPanel)
      );
      slots.inject('sidebar.panellist', () =>
        slots.register(
          { name: 'sidebar.panellist', id: ID, order: 21, label: TITLE },
          SidebarIcon
        )
      );

      // Optional right-sidebar tab next to the conversation.
      ctx.inject(['sidebarRightTabs'], (scope) => {
        const tabs =
          scope.sidebarRightTabs ||
          (typeof scope.get === 'function' ? scope.get('sidebarRightTabs') : undefined);
        if (!tabs || typeof tabs.register !== 'function') return;
        const list = [];
        list.push(
          tabs.register({
            id: ID,
            kind: ID,
            title: () => TITLE,
            guide: [
              {
                id: ID,
                order: 21,
                title: () => TITLE,
                description: () => '在聊天旁查看 GateLane 任务卡与 DAG',
              },
            ],
          })
        );
        list.push(
          scope.slots.inject('sidebar.right.pane.tab', () =>
            scope.slots.register({ name: 'sidebar.right.pane.tab', key: ID }, RightPanel)
          )
        );
        list.push(
          scope.slots.inject('sidebar.right.pane.tab.title', () =>
            scope.slots.register(
              { name: 'sidebar.right.pane.tab.title', key: ID },
              () =>
                h(
                  'span',
                  { style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
                  h(GateLaneIcon, { size: 14 }),
                  'GateLane'
                )
            )
          )
        );
        return () => {
          for (const disposer of list) {
            try {
              if (typeof disposer === 'function') disposer();
            } catch (_e) {
              /* ignore teardown errors */
            }
          }
        };
      });
    }

    exports.name = 'dsh-gatelane';
    exports.inject = ['slots'];
    exports.apply = apply;
    return module.exports;
  },
});
