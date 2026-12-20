import { useState } from 'react';
import type { RequirementDetail, SplitCandidate } from '../api/types';
import { submitSplitResult } from '../api/client';
import { MarkdownEditor } from './MarkdownEditor';

interface Props {
  candidate: SplitCandidate;
  candidates: SplitCandidate[];
  requirementId: string;
  onSaved: (detail: RequirementDetail) => void;
  onClose: () => void;
}

/** Edit one candidate card from split-result.md; saving rewrites split-result.md and re-runs validation. */
export function CandidateEditor({ candidate, candidates, requirementId, onSaved, onClose }: Props) {
  const [markdown, setMarkdown] = useState(candidate.markdown);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const blocks = candidates.map((c) => (c.index === candidate.index ? markdown.replace(/\r\n/g, '\n').trimEnd() + '\n' : c.markdown));
      const res = await submitSplitResult(requirementId, blocks.join('\n'));
      setBusy(false);
      if (res.status === 200 && res.body?.ok && res.body.detail) {
        onSaved(res.body.detail as RequirementDetail);
        return;
      }
      setError(res.body?.error ?? `保存失败（HTTP ${res.status}）`);
    } catch (e: any) {
      setBusy(false);
      setError(`保存失败：${e?.message ?? e}`);
    }
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <b>编辑候选任务卡 {candidate.id || '（无 ID）'}</b>
            <span className="muted"> · 拆卡结果中的第 {candidate.index + 1} 张卡</span>
          </div>
          <button className="btn-ghost" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="modal-sub">
          直接修改卡片 Markdown（frontmatter + 正文）并保存回 <code>split-result.md</code>；保存后会在候选列表里重新校验（C001–C014 与 ID 冲突检查），通过后自动勾选，再点「导入所选任务卡」写入项目卡片目录。
        </div>
        {error ? <div className="modal-error">✗ {error}</div> : null}
        <MarkdownEditor value={markdown} onChange={setMarkdown} minHeight={360} />
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? '校验并保存中…' : '保存并重新校验'}
          </button>
        </div>
      </div>
    </div>
  );
}
