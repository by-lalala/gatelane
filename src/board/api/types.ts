export type {
  BoardSnapshot,
  BoardCard,
  BoardAgent,
  DagEditRequest,
  DagEditResult,
  BoardLayout,
} from '../../core/model/board';

export interface SnapshotResponse {
  ok: true;
  snapshot: unknown;
}
