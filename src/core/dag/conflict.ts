import { scopesConflict, matchAnyScope, entryTouchesPattern, normalizePosix } from '../../adapters/fs/glob';
import type { DagConflict } from '../model/dag';

export { scopesConflict, matchAnyScope, entryTouchesPattern, normalizePosix };

/** Find the first conflicting pair of write_scope entries between two cards, if any. */
export function findScopeConflict(
  cardA: { id: string; writeScope: string[] },
  cardB: { id: string; writeScope: string[] },
): DagConflict | null {
  for (const ea of cardA.writeScope) {
    for (const eb of cardB.writeScope) {
      if (scopesConflict(ea, eb)) {
        return {
          a: cardA.id,
          b: cardB.id,
          reason: `write_scope 冲突：${ea} ↔ ${eb}`,
          entries: [ea, eb],
        };
      }
    }
  }
  return null;
}
