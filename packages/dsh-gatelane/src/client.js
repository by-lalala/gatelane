/*
 * GateLane DSH web client half.
 *
 * Loaded by the DSH web shell via window.__ModuleLoader__.load; the factory
 * only requires platform-provided modules (react), so this file is a
 * self-contained CJS bundle and is copied verbatim to lib/client.js.
 */
window.__ModuleLoader__.load({
  id: 'dsh-gatelane',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const React = require('react');
    const h = React.createElement;

    const ID = 'dsh-gatelane';
    const TITLE = 'GateLane 看板';
    const DEFAULT_BOARD_URL = 'http://127.0.0.1:4173';
    const STORAGE_KEY = 'dsh-gatelane.board.url';

    function readSavedUrl() {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved && /^https?:\/\//i.test(saved)) return saved;
      } catch (_e) {
        /* localStorage may be unavailable */
      }
      return DEFAULT_BOARD_URL;
    }

    function normalizeUrl(value) {
      const s = String(value || '').trim();
      if (!/^https?:\/\//i.test(s)) return null;
      return s.replace(/\/+$/, '');
    }

    function GateLaneIcon(props) {
      const size = typeof props.size === 'number' ? props.size : 20;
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

    const buttonStyle = {
      padding: '4px 10px',
      borderRadius: '6px',
      border: '1px solid color-mix(in srgb, currentColor 22%, transparent)',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
      fontSize: '12px',
      lineHeight: 1.4,
      whiteSpace: 'nowrap',
    };

    function GateLaneBoard(props) {
      const compact = !!(props && props.compact);
      const [url, setUrl] = React.useState(readSavedUrl);
      const [draft, setDraft] = React.useState(readSavedUrl);
      const [status, setStatus] = React.useState('checking');
      const [nonce, setNonce] = React.useState(0);
      const [error, setError] = React.useState('');

      React.useEffect(() => {
        let cancelled = false;
        setStatus('checking');
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = setTimeout(() => {
          if (controller) controller.abort();
        }, 2500);
        fetch(url, {
          mode: 'no-cors',
          cache: 'no-store',
          signal: controller ? controller.signal : undefined,
        })
          .then(() => {
            if (!cancelled) {
              setStatus('ok');
              setError('');
            }
          })
          .catch((e) => {
            if (!cancelled) {
              setStatus('offline');
              setError(e && e.message ? String(e.message) : '');
            }
          })
          .finally(() => clearTimeout(timer));
        return () => {
          cancelled = true;
          clearTimeout(timer);
          if (controller) controller.abort();
        };
      }, [url, nonce]);

      const save = () => {
        const next = normalizeUrl(draft);
        if (!next) {
          setError('请输入以 http:// 或 https:// 开头的看板地址');
          return;
        }
        try {
          localStorage.setItem(STORAGE_KEY, next);
        } catch (_e) {
          /* ignore persistence errors */
        }
        setUrl(next);
        setNonce((n) => n + 1);
      };

      const header = h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
        h('strong', { style: { fontSize: '14px' } }, TITLE),
        h('input', {
          value: draft,
          onChange: (e) => setDraft(e.target.value),
          onKeyDown: (e) => {
            if (e.key === 'Enter') save();
          },
          spellCheck: false,
          'aria-label': 'GateLane 看板地址',
          placeholder: DEFAULT_BOARD_URL,
          style: {
            flex: '1 1 180px',
            minWidth: 0,
            padding: '4px 8px',
            borderRadius: '6px',
            border: '1px solid color-mix(in srgb, currentColor 22%, transparent)',
            background: 'transparent',
            color: 'inherit',
            fontSize: '12px',
          },
        }),
        h('button', { type: 'button', onClick: save, style: buttonStyle }, '连接'),
        h(
          'button',
          { type: 'button', onClick: () => setNonce((n) => n + 1), style: buttonStyle },
          '刷新'
        ),
        h(
          'a',
          {
            href: url,
            target: '_blank',
            rel: 'noreferrer',
            style: Object.assign({}, buttonStyle, { textDecoration: 'none' }),
          },
          '新窗口'
        )
      );

      let body;
      if (status === 'ok') {
        body = h('iframe', {
          key: nonce,
          title: 'GateLane 看板',
          src: url,
          style: {
            flex: '1 1 auto',
            width: '100%',
            minHeight: 0,
            border: '0',
            borderRadius: '8px',
            background: 'transparent',
          },
        });
      } else {
        body = h(
          'div',
          {
            style: {
              flex: '1 1 auto',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              textAlign: 'center',
              padding: '16px',
              borderRadius: '8px',
              border: '1px dashed color-mix(in srgb, currentColor 22%, transparent)',
              fontSize: '12px',
              lineHeight: 1.6,
            },
          },
          status === 'checking'
            ? h('span', null, '正在检查 GateLane 看板…')
            : h('span', null, '无法连接 GateLane 看板：', url),
          status === 'offline'
            ? h(
                'span',
                { style: { opacity: 0.75 } },
                '在包含 .gatelane 的项目里运行 `gatelane board` 启动看板，然后点击“刷新”，或在上方修改地址。',
                error ? '（' + error + '）' : ''
              )
            : null
        );
      }

      return h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            minHeight: compact ? 260 : 420,
            gap: '8px',
            padding: compact ? '8px' : '12px',
            boxSizing: 'border-box',
            color: 'inherit',
          },
        },
        header,
        body
      );
    }

    function FullPanel() {
      return h(GateLaneBoard, { compact: false });
    }

    function RightPanel() {
      return h(GateLaneBoard, { compact: true });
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
