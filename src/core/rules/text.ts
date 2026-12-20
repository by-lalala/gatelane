export const DEFAULT_VAGUE_WORDS = [
  '良好',
  '较好',
  '快速',
  '较快',
  '合理',
  '友好',
  '流畅',
  '稳定',
  '可靠',
  '完善',
  '方便',
  '差不多',
  '尽量',
  '高效',
  '清晰',
  '灵活',
  '美观',
];

export function findVagueWord(text: string, vagueWords: string[]): string | null {
  for (const w of vagueWords) {
    if (w && text.includes(w)) return w;
  }
  return null;
}

/** Number of non-whitespace characters. */
export function charCount(text: string): number {
  return text.replace(/\s+/g, '').length;
}

/** True when the text is empty or only placeholder markers like （...）, 待补充, TODO. */
export function isPlaceholder(text: string): boolean {
  const t = text.replace(/\s+/g, '');
  if (!t) return true;
  if (/^[（(][^）)]*[）)]$/.test(t)) return true;
  if (/^(\.\.\.|…+|待补充|待填写|todo|tbd|占位)+$/i.test(t)) return true;
  if (/^[（(](当前痛点是什么[^）)]*|受影响模块[^）)]*)[）)]$/.test(t)) return true;
  if (/^(\.\.\.|…)$/.test(t)) return true;
  return false;
}
