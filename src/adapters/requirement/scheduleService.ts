import * as store from './store';
import { parseRequirementDag } from '../../core/requirement/dag';
import { nextScheduleRunAt, parseDagSchedule } from '../../core/requirement/schedule';
import { REQUIREMENT_STATUS_LABELS } from '../../core/requirement/model';
import { readDagScheduleState, writeDagScheduleState } from './scheduleStore';
import { svcStartRequirement } from './service';
import { isoNow } from '../../shared/time';

export interface RunDueSchedulesResult {
  /** Due scheduled DAGs processed in this tick. */
  checked: number;
  started: string[];
  failed: string[];
  skipped: string[];
}

function trimError(msg: string): string {
  return String(msg ?? '').slice(0, 500);
}

/**
 * Scan every requirement's DAG for due scheduled starts and trigger the same
 * start path as the UI (`svcStartRequirement`). Called by the board server timer
 * (or directly in tests). Never throws for a single requirement's failure.
 */
export async function svcRunDueSchedules(root: string, now: Date = new Date()): Promise<RunDueSchedulesResult> {
  const out: RunDueSchedulesResult = { checked: 0, started: [], failed: [], skipped: [] };
  const reqs = await store.listRequirements(root);
  for (const req of reqs) {
    const raw = await store.readRequirementDagYaml(root, req.id).catch(() => null);
    if (!raw) continue;
    const parsed = parseRequirementDag(raw);
    if (!parsed.ok || parsed.dag.startMode !== 'scheduled') continue;
    const sched = parseDagSchedule(parsed.dag.schedule);
    if (!sched.ok) continue;
    const state = await readDagScheduleState(root, req.id).catch(() => null);
    if (!state || !state.nextRunAt) continue;
    const due = new Date(state.nextRunAt);
    if (Number.isNaN(due.getTime()) || due.getTime() > now.getTime()) continue;

    out.checked++;
    const nowIso = isoNow(now);
    const nextRunAt = sched.schedule.kind === 'once' ? null : nextScheduleRunAt(sched.schedule, now);
    const advance = nextRunAt ? isoNow(nextRunAt) : null;

    if (req.status !== 'splitting') {
      out.skipped.push(req.id);
      await writeDagScheduleState(root, req.id, {
        requirementId: req.id,
        anchorAt: state.anchorAt,
        nextRunAt: advance,
        lastRunAt: nowIso,
        lastStatus: 'skipped',
        lastError: trimError(`需求当前状态为「${REQUIREMENT_STATUS_LABELS[req.status] ?? req.status}」，未处于「任务拆分」阶段，跳过本次定时启动`),
        updatedAt: nowIso,
      });
      continue;
    }

    try {
      const res = await svcStartRequirement(root, req.id);
      if (res.ok) {
        out.started.push(req.id);
        await writeDagScheduleState(root, req.id, {
          requirementId: req.id,
          anchorAt: state.anchorAt,
          nextRunAt: null,
          lastRunAt: nowIso,
          lastStatus: 'started',
          lastError: null,
          updatedAt: nowIso,
        });
      } else {
        out.failed.push(req.id);
        const errMsg = trimError(res.issues.map((i) => i.message).join('；') || '开始执行校验未通过');
        await writeDagScheduleState(root, req.id, {
          requirementId: req.id,
          anchorAt: state.anchorAt,
          nextRunAt: advance,
          lastRunAt: nowIso,
          lastStatus: 'failed',
          lastError: errMsg,
          updatedAt: nowIso,
        });
      }
    } catch (e: any) {
      out.failed.push(req.id);
      await writeDagScheduleState(root, req.id, {
        requirementId: req.id,
        anchorAt: state.anchorAt,
        nextRunAt: advance,
        lastRunAt: nowIso,
        lastStatus: 'failed',
        lastError: trimError(e?.message ?? String(e)),
        updatedAt: nowIso,
      }).catch(() => {});
    }
  }
  return out;
}
