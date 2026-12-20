import { parse as parseYaml } from 'yaml';
import type { Card } from '../model/card';
import type { FlowTemplate } from '../model/flow';
import { sha256Hex } from '../card/parse';

export interface LoadedTemplate {
  template: FlowTemplate;
  raw: string;
  fileName: string;
  filePath?: string;
  hash: string;
}

export interface ParsedFlowTemplate {
  template: FlowTemplate | null;
  data: unknown;
  yamlError?: string;
}

export function parseFlowTemplateRaw(raw: string, fileName: string): ParsedFlowTemplate {
  try {
    const data = parseYaml(raw);
    return { template: data as FlowTemplate, data };
  } catch (e: any) {
    return { template: null, data: null, yamlError: `YAML 解析失败：${e?.message ?? String(e)}` };
  }
}

export function flowHash(raw: string): string {
  return sha256Hex(raw);
}

export function templateFileNameId(fileName: string): string {
  return fileName.replace(/\.(ya?ml)$/i, '');
}

/** Templates that match a card automatically by `when` (templates without `when` are manual-only). */
export function matchTemplates(card: Pick<Card, 'type' | 'risk'>, templates: LoadedTemplate[]): LoadedTemplate[] {
  return templates.filter(({ template }) => {
    const when = template?.when;
    if (!when) return false;
    const typeOk = when.cardType === undefined || when.cardType.includes(card.type);
    const riskOk = when.risk === undefined || when.risk.includes(card.risk);
    return typeOk && riskOk;
  });
}
