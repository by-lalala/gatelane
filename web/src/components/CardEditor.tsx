import { useState } from 'react';
import type { BoardIssue } from '../api/types';
import { updateProjectCard } from '../api/client';
import { MarkdownEditor } from './MarkdownEditor';

export interface EditableCardInfo {
  id: string;
  raw: string;
  filePath: string;
  fileName: string;
  folderPath: string;
}

interface Props {
  card: EditableCardInfo;
  projectBase: string;
  onSaved: () => void;
  onClose: () => void;
}

export function CardEditor({ card, projectBase, onSaved, onClose }: Props) {
  const [markdown, setMarkdown] = useState(card.raw);
  const [issues, setIssues] = useState<BoardIssue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await updateProjectCard(projectBase, card.id, markdown);
      setBusy(false);
      if (res.status === 200) {
        onSaved();
        return;
      }
      setIssues(res.body?.issues ?? []);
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
            <b>编辑任务卡 {card.id}</b>
            <span className="muted"> · {card.filePath}</span>
          </div>
          <button className="btn-ghost" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="modal-sub">
          直接编辑卡片 Markdown（frontmatter + 正文）；保存前执行 C001–C014 校验，有 error 时不会写入。 卡片文件：
          <code>
            {card.folderPath}/{card.fileName}
          </code>
        </div>
        {error ? (
          <div className="modal-error">
            ✗ {error}
            {issues.length ? (
              <ul>
                {issues.map((i, idx) => (
                  <li key={idx}>
                    [{i.rule}] {i.message}
                    {i.hint ? ` — ${i.hint}` : ''}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <MarkdownEditor value={markdown} onChange={setMarkdown} minHeight={360} />
        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? '校验并保存中…' : '校验并保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
