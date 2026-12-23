import type { ReactNode } from 'react';

/** The little Markdown an assistant uses: paragraphs, lists, headings, bold, italics, code. Everything else stays plain text. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g).map((part, i) => {
    if (part.length > 4 && part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.length > 2 && part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>;
    return part;
  });
}

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push(<p key={blocks.length}>{para.flatMap((l, i) => (i ? [<br key={`b${i}`} />, <span key={i}>{inline(l)}</span>] : [<span key={i}>{inline(l)}</span>]))}</p>);
    if (list) {
      const items = list.items.map((t, i) => <li key={i}>{inline(t)}</li>);
      blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    }
    para = [];
    list = null;
  };
  for (const raw of text.split('\n')) {
    const ordered = NUMBER.test(raw);
    if (ordered || BULLET.test(raw)) {
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push(raw.replace(ordered ? NUMBER : BULLET, ''));
    } else if (!raw.trim()) flush();
    else if (/^#{1,6}\s/.test(raw)) { flush(); blocks.push(<p key={blocks.length}><strong>{inline(raw.replace(/^#+\s/, ''))}</strong></p>); }
    else { if (list) flush(); para.push(raw); }
  }
  flush();
  return <>{blocks}</>;
}
