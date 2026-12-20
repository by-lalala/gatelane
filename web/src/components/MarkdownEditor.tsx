import { useRef, useState } from 'react';
import { MarkdownView } from './MarkdownView';

interface Props {
  value: string;
  onChange: (v: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  onFile?: (name: string, text: string) => void;
  onFileError?: (message: string) => void;
  minHeight?: number;
  uploadLabel?: string;
}

export function MarkdownEditor({ value, onChange, readOnly = false, placeholder, onFile, onFileError, minHeight, uploadLabel }: Props) {
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <div className="md-editor">
      <div className="md-toolbar">
        <div className="md-modes">
          <button type="button" className={`md-tab ${mode === 'edit' ? 'md-tab-active' : ''}`} onClick={() => setMode('edit')}>
            Markdown 编辑
          </button>
          <button type="button" className={`md-tab ${mode === 'preview' ? 'md-tab-active' : ''}`} onClick={() => setMode('preview')}>
            预览
          </button>
        </div>
        <div className="md-tools">
          {onFile ? (
            <>
              <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={readOnly}>
                {uploadLabel ?? '上传 .md 文件'}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  try {
                    const text = await f.text();
                    onFile(f.name, text);
                  } catch (err: any) {
                    onFileError?.(`读取文件失败：${err?.message ?? err}`);
                  }
                }}
              />
            </>
          ) : null}
          <span className="md-count">{value.length} 字符</span>
        </div>
      </div>
      {mode === 'edit' ? (
        <textarea
          className="md-textarea"
          style={minHeight ? { minHeight } : undefined}
          value={value}
          placeholder={placeholder}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
      ) : (
        <div className="md-preview" style={minHeight ? { minHeight } : undefined}>
          {value.trim() ? <MarkdownView content={value} /> : <div className="md-empty">（空）</div>}
        </div>
      )}
    </div>
  );
}
