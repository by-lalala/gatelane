import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import type { CockpitDailyPoint } from '../../api/types';

/** Measure an element's rendered width so SVG charts stay pixel-crisp at any viewport. */
export function useElementWidth<T extends HTMLElement>(initial = 640): [MutableRefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color: string;
}

interface DonutChartProps {
  segments: DonutSegment[];
  size?: number;
  thickness?: number;
  /** Denominator override (e.g. 100 for a percentage ring). */
  max?: number;
  centerValue?: string;
  centerLabel?: string;
  emptyLabel?: string;
}

/** SVG ring / donut chart with hover-highlight segments and a centered readout. */
export function DonutChart({
  segments,
  size = 168,
  thickness = 18,
  max,
  centerValue,
  centerLabel,
  emptyLabel = '暂无数据',
}: DonutChartProps) {
  const [active, setActive] = useState<string | null>(null);
  const positive = segments.filter((s) => s.value > 0);
  const sum = positive.reduce((n, s) => n + s.value, 0);
  const total = max !== undefined ? Math.max(max, sum) : sum;
  const r = (size - thickness) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const arcs = positive.map((s) => {
    const frac = total > 0 ? s.value / total : 0;
    const len = frac * circ;
    const visible = Math.max(0, len - (len > 2 ? 1.5 : 0));
    const arc = { ...s, dash: `${visible} ${Math.max(0, circ - visible)}`, offset: -offset };
    offset += len;
    return arc;
  });
  const activeSeg = active ? segments.find((s) => s.key === active) : null;
  return (
    <div className="ck-donut" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={centerLabel ?? '占比分布'}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="var(--ck-track)" strokeWidth={thickness} />
        {arcs.map((a) => (
          <circle
            key={a.key}
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={a.color}
            strokeWidth={thickness}
            strokeDasharray={a.dash}
            strokeDashoffset={a.offset}
            transform={`rotate(-90 ${cx} ${cy})`}
            className={`ck-donut-seg ${active && active !== a.key ? 'is-dim' : ''}`}
            onMouseEnter={() => setActive(a.key)}
            onMouseLeave={() => setActive(null)}
          >
            <title>{`${a.label}：${a.value}`}</title>
          </circle>
        ))}
      </svg>
      <div className="ck-donut-center">
        {activeSeg ? (
          <>
            <b className="ck-donut-val">{activeSeg.value}</b>
            <span className="ck-donut-lab">{activeSeg.label}</span>
          </>
        ) : positive.length === 0 && max === undefined ? (
          <>
            <b className="ck-donut-val ck-donut-val-empty">0</b>
            <span className="ck-donut-lab">{emptyLabel}</span>
          </>
        ) : (
          <>
            <b className={`ck-donut-val ${sum === 0 && max === undefined ? 'ck-donut-val-empty' : ''}`}>
              {centerValue ?? String(sum)}
            </b>
            {centerLabel ? <span className="ck-donut-lab">{centerLabel}</span> : null}
          </>
        )}
      </div>
    </div>
  );
}

/** Build a smooth cubic Bézier path through the given points. */
function smoothPath(points: { x: number; y: number }[]): string {
  if (!points.length) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/** Compact area sparkline for KPI tiles / trend hints. */
export function Sparkline({
  values,
  color = 'var(--ck-cyan)',
  height = 30,
  fill = true,
}: {
  values: number[];
  color?: string;
  height?: number;
  fill?: boolean;
}) {
  const rawId = useId();
  const gid = `ck-sp-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const w = 120;
  const h = height;
  const data = values.length ? values : [0, 0];
  const max = Math.max(1, ...data);
  const pts = data.map((v, i) => ({
    x: data.length === 1 ? w / 2 : (i / (data.length - 1)) * (w - 4) + 2,
    y: h - 3 - (Math.max(0, v) / max) * (h - 8),
  }));
  const line = smoothPath(pts);
  const area = `${line} L ${pts[pts.length - 1].x.toFixed(2)} ${h} L ${pts[0].x.toFixed(2)} ${h} Z`;
  return (
    <svg className="ck-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width="100%" height={height} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill ? <path d={area} fill={`url(#${gid})`} /> : null}
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export interface DailyBarSeries {
  key: string;
  label: string;
  color: string;
  valueOf: (point: CockpitDailyPoint) => number;
}

export interface DailyLineSeries {
  key: string;
  label: string;
  color: string;
  valueOf: (point: CockpitDailyPoint) => number;
}

interface DailyExecutionChartProps {
  items: CockpitDailyPoint[];
  bars: DailyBarSeries[];
  line?: DailyLineSeries;
  height?: number;
}

function niceMax(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 4;
  // Keep at least 4 units so the 4-interval grid yields clean integer tick labels.
  if (v <= 4) return 4;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return Math.round(step * pow);
}

/**
 * Daily execution combo chart: stacked bars per activity category with an optional
 * smooth line (total events) on a secondary axis, cursor highlight and hover readout.
 */
export function DailyExecutionChart({ items, bars, line, height = 300 }: DailyExecutionChartProps) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>(560);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const rawId = useId();
  const gid = `ck-line-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const W = Math.max(340, width);
  const H = height;
  const m = { top: 26, right: 46, bottom: 34, left: 44 };
  const pw = W - m.left - m.right;
  const ph = H - m.top - m.bottom;
  const n = items.length;
  const band = pw / Math.max(1, n);
  const barW = Math.max(4, Math.min(20, band * 0.54));
  const baseY = m.top + ph;

  const barTotals = items.map((p) => bars.reduce((sum, b) => sum + Math.max(0, Number(b.valueOf(p)) || 0), 0));
  const lineVals = line ? items.map((p) => Math.max(0, Number(line.valueOf(p)) || 0)) : [];
  const rawMaxBar = Math.max(0, ...barTotals);
  const rawMaxLine = line ? Math.max(0, ...lineVals) : 0;
  const maxBar = niceMax(rawMaxBar);
  const maxLine = line ? niceMax(rawMaxLine) : 1;
  const isEmpty = rawMaxBar === 0 && rawMaxLine === 0 && items.every((p) => p.events === 0);

  const cxOf = (i: number) => m.left + band * (i + 0.5);
  const yBar = (v: number) => baseY - (Math.max(0, v) / maxBar) * ph;
  const yLine = (v: number) => baseY - (Math.max(0, v) / maxLine) * ph;

  const linePoints = items.map((p, i) => ({ x: cxOf(i), y: yLine(lineVals[i] ?? 0) }));
  const linePath = line ? smoothPath(linePoints) : '';
  const lineArea =
    line && linePoints.length
      ? `${linePath} L ${linePoints[linePoints.length - 1].x.toFixed(2)} ${baseY} L ${linePoints[0].x.toFixed(2)} ${baseY} Z`
      : '';

  const tickFracs = [0, 0.25, 0.5, 0.75, 1];
  const labelStep = n <= 7 ? 1 : n <= 14 ? 2 : 5;
  const active = activeIdx !== null ? items[activeIdx] : null;
  const activeX = activeIdx !== null ? cxOf(activeIdx) : 0;
  const tipLeft = Math.max(13, Math.min(87, (activeX / W) * 100));

  return (
    <div className="ck-chart-wrap" ref={wrapRef}>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="过往每天执行情况图表"
        onMouseLeave={() => setActiveIdx(null)}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={line?.color ?? 'var(--ck-amber)'} stopOpacity="0.18" />
            <stop offset="100%" stopColor={line?.color ?? 'var(--ck-amber)'} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* horizontal grid + left/right ticks */}
        {tickFracs.map((f) => {
          const y = m.top + ph * (1 - f);
          return (
            <g key={f}>
              <line
                x1={m.left}
                x2={m.left + pw}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeOpacity={f === 0 ? 0.9 : 0.55}
                strokeDasharray={f === 0 ? undefined : '3 4'}
              />
              <text x={m.left - 8} y={y + 3} textAnchor="end" className="ck-axis-text">
                {Math.round(maxBar * f)}
              </text>
              {line ? (
                <text x={m.left + pw + 8} y={y + 3} textAnchor="start" className="ck-axis-text ck-axis-right">
                  {Math.round(maxLine * f)}
                </text>
              ) : null}
            </g>
          );
        })}

        {/* x axis labels */}
        {items.map((p, i) =>
          i % labelStep === 0 || i === n - 1 ? (
            <text key={p.date} x={cxOf(i)} y={H - 11} textAnchor="middle" className="ck-axis-text">
              {p.date.slice(5)}
            </text>
          ) : null,
        )}

        {/* hover / active band */}
        {activeIdx !== null ? (
          <>
            <rect
              x={m.left + band * activeIdx + 1}
              y={m.top}
              width={Math.max(1, band - 2)}
              height={ph}
              rx={4}
              fill="var(--ck-glow)"
            />
            <line
              x1={activeX}
              x2={activeX}
              y1={m.top}
              y2={baseY}
              stroke="var(--ck-cyan)"
              strokeOpacity={0.55}
              strokeDasharray="3 3"
            />
          </>
        ) : null}

        {/* stacked bars */}
        {items.map((p, i) => {
          const cx = cxOf(i);
          let cursorY = baseY;
          return (
            <g key={p.date}>
              {bars.map((b) => {
                const val = Math.max(0, Number(b.valueOf(p)) || 0);
                if (val <= 0) return null;
                const h = (val / maxBar) * ph;
                const y = cursorY - h;
                cursorY = y;
                return (
                  <rect
                    key={b.key}
                    x={cx - barW / 2}
                    y={y}
                    width={barW}
                    height={Math.max(0.6, h)}
                    rx={Math.min(2.5, barW / 2)}
                    fill={b.color}
                    className="ck-bar"
                    style={
                      {
                        transformBox: 'fill-box',
                        transformOrigin: 'bottom',
                        animationDelay: `${Math.min(i * 12, 260)}ms`,
                      } as CSSProperties
                    }
                  />
                );
              })}
            </g>
          );
        })}

        {/* line series */}
        {line ? (
          <>
            {lineArea ? <path d={lineArea} fill={`url(#${gid})`} /> : null}
            <path
              d={linePath}
              fill="none"
              stroke={line.color}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="ck-line-path"
            />
            {linePoints.map((pt, i) =>
              n <= 14 || activeIdx === i || i === n - 1 ? (
                <circle
                  key={items[i].date}
                  cx={pt.x}
                  cy={pt.y}
                  r={activeIdx === i ? 4 : 2.4}
                  fill="var(--panel)"
                  stroke={line.color}
                  strokeWidth="2"
                />
              ) : null,
            )}
          </>
        ) : null}

        {/* interaction hit areas */}
        {items.map((p, i) => (
          <rect
            key={`hit-${p.date}`}
            x={m.left + band * i}
            y={m.top}
            width={band}
            height={ph + 18}
            fill="transparent"
            onMouseEnter={() => setActiveIdx(i)}
          />
        ))}
      </svg>

      {isEmpty ? <div className="ck-chart-empty-note">该时间范围内暂无执行事件记录</div> : null}

      {active ? (
        <div className="ck-tip" style={{ left: `${tipLeft}%` }}>
          <div className="ck-tip-date">{active.date}</div>
          {bars.map((b) => (
            <div key={b.key} className="ck-tip-row">
              <i style={{ background: b.color }} />
              <span>{b.label}</span>
              <b>{Math.max(0, Number(b.valueOf(active)) || 0)}</b>
            </div>
          ))}
          {line ? (
            <div className="ck-tip-row">
              <i style={{ background: line.color }} />
              <span>{line.label}</span>
              <b>{Math.max(0, Number(line.valueOf(active)) || 0)}</b>
            </div>
          ) : null}
          <div className="ck-tip-row ck-tip-sub">
            <span>Token</span>
            <b>{active.tokens.toLocaleString()}</b>
          </div>
          <div className="ck-tip-row ck-tip-sub">
            <span>门禁通过</span>
            <b>
              {active.gatesPassed}/{active.gates}
            </b>
          </div>
        </div>
      ) : null}
    </div>
  );
}
