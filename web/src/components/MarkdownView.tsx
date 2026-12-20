import React from 'react';

/** Minimal, safe Markdown renderer (no HTML injection): headings, quotes, lists, code fences, inline code/bold. */
export function MarkdownView({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const out: React.ReactNode[] = [];
  let key = 0;
  let inCode = false;
  let codeLines: string[] = [];
  let listItems: string[] = [];
  let listOrdered = false;

  const inline = (text: string): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
    let last = 0;
    let k = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m.index > last) nodes.push(text.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith('`')) nodes.push(<code key={k++}>{tok.slice(1, -1)}</code>);
      else nodes.push(<strong key={k++}>{tok.slice(2, -2)}</strong>);
      last = m.index + tok.length;
    }
    if (last < text.length) nodes.push(text.slice(last));
    return nodes;
  };

  const flushList = () => {
    if (!listItems.length) return;
    const items = listItems.map((t, idx) => <li key={idx}>{inline(t)}</li>);
    out.push(listOrdered ? <ol key={`l${key++}`}>{items}</ol> : <ul key={`l${key++}`}>{items}</ul>);
    listItems = [];
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      flushList();
      if (inCode) {
        out.push(<pre key={`c${key++}`} className="md-code">{codeLines.join('\n')}</pre>);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flushList();
      const level = Math.min(4, h[1].length);
      const Tag = `h${level + 1}` as any;
      out.push(<Tag key={`h${key++}`} className="md-heading">{inline(h[2])}</Tag>);
      continue;
    }
    const bq = line.match(/^>\s?(.*)$/);
    if (bq) {
      flushList();
      out.push(<blockquote key={`q${key++}`} className="md-quote">{inline(bq[1])}</blockquote>);
      continue;
    }
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const ordered = !!ol && !ul;
      if (listItems.length && listOrdered !== ordered) flushList();
      if (!listItems.length) listOrdered = ordered;
      listItems.push(ul ? ul[1] : ol![1]);
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    if (/^\|.*\|$/.test(line.trim())) {
      out.push(<div key={`t${key++}`} className="md-table-row">{inline(line)}</div>);
      continue;
    }
    out.push(<p key={`p${key++}`}>{inline(line)}</p>);
  }
  flushList();
  if (inCode && codeLines.length) out.push(<pre key={`c${key++}`} className="md-code">{codeLines.join('\n')}</pre>);
  return <div className="md-view">{out}</div>;
}
