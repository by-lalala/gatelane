export interface ContractRegistryEntry {
  kind: string;
  symbol: string;
  owners: string[];
  source?: string;
}

/**
 * Parse contract registry entries from a spec markdown document.
 * Looks for a section whose heading contains "契约注册表" and reads markdown table rows
 * with a header containing 符号/名称 and 归属/卡 columns, or bullet lines like:
 *   - Route: GET /orders/export — T2
 */
export function parseContractRegistry(markdown: string, source?: string): ContractRegistryEntry[] {
  const out: ContractRegistryEntry[] = [];
  const lines = markdown.split(/\r?\n/);
  let inSection = false;
  let header: string[] | null = null;
  for (const line of lines) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      inSection = h[1].includes('契约注册表');
      header = null;
      continue;
    }
    if (!inSection) continue;
    const t = line.trim();
    if (t.startsWith('|')) {
      const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (!header) {
        header = cells;
        continue;
      }
      const symIdx = header.findIndex((c) => c.includes('符号') || c.includes('名称') || c.includes('symbol'));
      const ownerIdx = header.findIndex((c) => c.includes('归属') || c.includes('卡') || c.includes('owner'));
      const kindIdx = header.findIndex((c) => c.includes('类型') || c.includes('kind'));
      if (symIdx === -1 || ownerIdx === -1) continue;
      const owners = cells[ownerIdx].split(/[,，、\s]+/).filter(Boolean);
      out.push({
        kind: kindIdx >= 0 ? cells[kindIdx] : 'symbol',
        symbol: cells[symIdx],
        owners,
        source,
      });
      continue;
    }
    const b = t.match(/^[-*]\s+(?:(Route|Export|ErrorCode|Event|Type|错误码|路由|导出|事件)\s*[:：]\s*)?(.+?)\s*(?:—|--|->|→)\s*(.+)$/);
    if (b) {
      out.push({
        kind: b[1] ?? 'symbol',
        symbol: b[2].trim().replace(/`/g, ''),
        owners: b[3].split(/[,，、\s]+/).map((s) => s.replace(/`/g, '')).filter(Boolean),
        source,
      });
    }
  }
  return out;
}
