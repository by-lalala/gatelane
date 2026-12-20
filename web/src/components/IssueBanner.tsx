import type { BoardIssue } from '../api/types';

interface Props {
  issues: BoardIssue[];
  onPick?: (issue: BoardIssue) => void;
}

export function IssueBanner({ issues, onPick }: Props) {
  if (!issues.length) return null;
  const errors = issues.filter((i) => i.level === 'error');
  const warns = issues.filter((i) => i.level !== 'error');
  const cls = errors.length ? 'banner banner-error' : 'banner banner-warn';
  return (
    <div className={cls}>
      <div className="banner-title">
        {errors.length ? `✗ 校验未通过（${errors.length} 个阻断 / ${warns.length} 个警告）` : `⚠ 校验通过但有 ${warns.length} 个警告`}
      </div>
      <ul>
        {issues.map((i, idx) => (
          <li key={idx} className={onPick ? 'clickable' : ''} onClick={() => onPick?.(i)}>
            <b>[{i.rule}]</b> {i.message}
            {i.hint ? <span className="issue-hint"> — {i.hint}</span> : null}
            {i.target ? <span className="issue-target"> ({i.target})</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
