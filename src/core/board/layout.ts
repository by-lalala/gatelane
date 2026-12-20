import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { BoardLayout } from '../model/board';

export function emptyLayout(): BoardLayout {
  return { version: 1, viewport: { x: 0, y: 0, zoom: 1 }, positions: {} };
}

export function parseLayout(raw: string | null | undefined): BoardLayout {
  if (!raw) return emptyLayout();
  try {
    const obj = parseYaml(raw) as any;
    if (!obj || typeof obj !== 'object') return emptyLayout();
    const positions: Record<string, { x: number; y: number }> = {};
    for (const [k, v] of Object.entries(obj.positions ?? {})) {
      if (v && typeof (v as any).x === 'number' && typeof (v as any).y === 'number') {
        positions[k] = { x: (v as any).x, y: (v as any).y };
      }
    }
    const vp = obj.viewport ?? {};
    return {
      version: 1,
      viewport: {
        x: typeof vp.x === 'number' ? vp.x : 0,
        y: typeof vp.y === 'number' ? vp.y : 0,
        zoom: typeof vp.zoom === 'number' ? vp.zoom : 1,
      },
      positions,
    };
  } catch {
    return emptyLayout();
  }
}

export function serializeLayout(layout: BoardLayout): string {
  return stringifyYaml({
    version: 1,
    viewport: layout.viewport,
    positions: Object.fromEntries(Object.entries(layout.positions).sort((a, b) => a[0].localeCompare(b[0]))),
  });
}

export function isValidLayoutPayload(body: any): body is { positions: Record<string, { x: number; y: number }>; viewport?: { x: number; y: number; zoom: number } } {
  if (!body || typeof body !== 'object') return false;
  const pos = body.positions;
  if (!pos || typeof pos !== 'object' || Array.isArray(pos)) return false;
  for (const v of Object.values(pos)) {
    if (!v || typeof v !== 'object') return false;
    const p = v as any;
    if (typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
  }
  if (body.viewport !== undefined) {
    const vp = body.viewport;
    if (!vp || typeof vp !== 'object') return false;
    if (typeof vp.x !== 'number' || typeof vp.y !== 'number' || typeof vp.zoom !== 'number') return false;
  }
  return true;
}
