import { useContext, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Minus, Plus, Scan, Search, X } from 'lucide-react';
import { renderAsync } from 'docx-preview';
import type { AttachmentService } from '../../services/campaignAttachmentService';
import { ExcerptContext } from './excerptContext';
import { restoreScroll, type ReadingMemory } from './readingMemory';
import { sourceRange, wordPageSpans, type PageSpan } from './documentSources';
import DocumentSelection from './DocumentSelection';
import DocumentBacklinks from './DocumentBacklinks';
import './pdfReader.css';

// Keep Word styles, embedded media and text selection separate from the editor.
const frameHtml = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
html,body,#scroll { height:100%; margin:0; }
#scroll { overflow:auto; overscroll-behavior:contain; }
#scroll .docx-wrapper { width:max-content; min-width:100%; padding:10px 0; background:transparent; }
#scroll section.docx { margin-bottom:12px; box-shadow:0 1px 4px #0002; }
#scroll article { position:relative; }
::highlight(prep-source) { background:rgb(255 195 49 / 48%); }
</style><div id="scroll"></div>`;

// Word can omit cached breaks for several consecutive pages. Only split long runs,
// at paragraph boundaries and before scaling, without duplicating document text.
function layoutPages(host: HTMLElement) {
  // Text boxes use the original Word dimensions even when the fallback font is taller.
  for (const box of host.querySelectorAll('svg foreignObject')) {
    if (box.clientWidth && box.scrollHeight > box.clientHeight) {
      box.closest('svg').setAttribute('viewBox', '0 0 ' + box.clientWidth + ' ' + box.scrollHeight);
    }
  }
  for (const sheet of host.querySelectorAll<HTMLElement>('.docx-wrapper > section')) {
    const article = sheet.querySelector('article');
    if (!article) continue;
    const style = getComputedStyle(sheet);
    const height = parseFloat(style.minHeight) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (height <= 0 || article.offsetHeight <= height * 1.1) continue;
    const blocks = Array.from(article.children, node => ({ node, rect: node.getBoundingClientRect() }));
    let top = article.getBoundingClientRect().top;
    let previous = sheet;
    let body = article;
    let blanks = 0;
    for (const { node, rect } of blocks) {
      const empty = !node.textContent.trim() && !node.querySelector('img,svg');
      const afterGap = blanks >= 3 && !empty && rect.top > top + height / 2;
      if (afterGap || (rect.bottom > top + height + 12 && rect.top > top + 1)) {
        const next = sheet.cloneNode(false) as HTMLElement;
        body = article.cloneNode(false) as HTMLElement;
        next.append(body);
        previous.after(next);
        previous = next;
        top = rect.top;
      }
      if (body !== article) body.append(node);
      blanks = empty ? blanks + 1 : 0;
    }
  }
  const sheets = Array.from(host.querySelectorAll<HTMLElement>('.docx-wrapper > section'));
  let offset = 0;
  const pages = sheets.map((sheet, i) => {
    const from = offset;
    sheet.dataset.wordPage = String(i + 1);
    sheet.dataset.wordStart = String(from);
    offset += sheet.textContent.length;
    return { page: i + 1, from, to: offset };
  });
  return { sheets, pages, width: Math.max(...sheets.map(s => s.offsetWidth)) };
}

export default function DocxReader({ api, id, name, active, memory, onError }: {
  api: AttachmentService;
  memory: ReadingMemory;
  id: string;
  name: string;
  active: boolean;
  onError: (message: string) => void;
}) {
  const { source } = useContext(ExcerptContext);
  const citation = active && source?.id === id && source.format === 'docx' ? source : null;
  const container = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<Document | null>(null);
  const [book, setBook] = useState<ReturnType<typeof layoutPages>>();
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(() => memory.position(id)?.scale ?? 1);
  const [fit, setFit] = useState(() => !memory.position(id)?.scale);
  const restored = useRef(false);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<PageSpan[]>([]);
  const [match, setMatch] = useState(0);
  const [downloadError, setDownloadError] = useState(false);

  useEffect(() => {
    if (!frame) return;
    const controller = new AbortController();
    const host = frame.querySelector<HTMLDivElement>('#scroll');
    container.current = host;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setSearch(true);
      }
      if (event.key === 'Escape') setSearch(false);
    };
    frame.addEventListener('keydown', onKey);
    async function load() {
      const blob = await api.read(id, controller.signal);
      if (controller.signal.aborted) return;
      await renderAsync(blob, host, undefined, {
        ignoreLastRenderedPageBreak: false, ignoreFonts: true, renderAltChunks: false, useBase64URL: true,
      });
      host.querySelectorAll('a').forEach(link => link.removeAttribute('href'));
      await Promise.allSettled(Array.from(host.querySelectorAll('img'), img => img.decode()));
      if (controller.signal.aborted) return;
      const layout = layoutPages(host);
      if (!layout.pages.length) throw new Error();
      restored.current = false;
      setBook(layout);
    }
    void load().catch(() => {
      if (!controller.signal.aborted) onError('无法读取 Word 原文，请检查文件是否加密或损坏。');
    });
    return () => {
      controller.abort();
      frame.removeEventListener('keydown', onKey);
    };
  }, [api, frame, id, onError]);

  useEffect(() => {
    if (!book || !active) return;
    const host = container.current;
    const wrapper = host.querySelector<HTMLElement>('.docx-wrapper');
    const update = () => {
      if (!restored.current || !host.clientWidth) return;
      const index = book.sheets.findIndex(sheet => sheet.getBoundingClientRect().bottom > host.clientHeight * 0.35);
      const number = index < 0 ? book.pages.length : index + 1;
      setPage(number);
      memory.remember(id, number, host, book.sheets[number - 1], fit ? undefined : scale);
    };
    const resize = () => {
      if (!host.clientWidth) return;
      const next = fit && book.width ? (host.clientWidth - 20) / book.width : scale;
      const scroll = host.scrollTop * next / (Number(wrapper.style.zoom) || 1);
      wrapper.style.zoom = String(next);
      if (next !== scale) setScale(next);
      const saved = !restored.current && memory.position(id);
      if (saved) restoreScroll(host, book.sheets[Math.min(saved.page, book.pages.length) - 1], saved);
      else host.scrollTop = scroll;
      restored.current = true;
      update();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    host.addEventListener('scroll', update);
    return () => { observer.disconnect(); host.removeEventListener('scroll', update); };
  }, [active, book, fit, scale, memory, id]);

  useEffect(() => {
    if (!book || !citation) return;
    setSearch(false);
    if (citation.page) {
      const sheet = book.sheets[citation.page - 1];
      if (sheet) container.current.scrollTop += sheet.getBoundingClientRect().top - 8;
      else window.alert('指定页码超出原文范围，文档共 ' + book.sheets.length + ' 页。');
    }
  }, [book, citation]);

  useEffect(() => {
    if (!book || !active) return;
    const host = container.current;
    const win = host.ownerDocument.defaultView;
    const spans = search ? matches.slice(match, match + 1) : citation?.spans.length ? wordPageSpans(citation.spans, book.pages) : [];
    const ranges = spans.map(span => sourceRange(book.sheets[span.page - 1], span)).filter(Boolean);
    if (!ranges.length) return;
    if (win.CSS.highlights) win.CSS.highlights.set('prep-source', new win.Highlight(...ranges));
    const rect = ranges[0].getClientRects()[0];
    if (rect) {
      const sheet = book.sheets[spans[0].page - 1].getBoundingClientRect();
      host.scrollTop += Math.max(sheet.top, Math.min(rect.top - host.clientHeight * 0.3, sheet.bottom - host.clientHeight));
      if (rect.left < 0 || rect.right > host.clientWidth) host.scrollLeft += rect.left - 16;
    }
    return () => { win.CSS.highlights?.delete('prep-source'); };
  }, [active, book, citation, search, matches, match]);

  function go(number: number) {
    const sheet = book.sheets[number - 1];
    if (sheet) container.current.scrollTop += sheet.getBoundingClientRect().top - 8;
  }

  function zoom(delta: number) {
    setFit(false);
    setScale(Math.min(4, Math.max(0.2, scale + delta)));
  }

  function find(value: string) {
    setQuery(value);
    setMatch(0);
    const key = value.trim().toLowerCase();
    const results: PageSpan[] = [];
    if (key) book.sheets.forEach((sheet, i) => {
      const text = sheet.textContent.toLowerCase();
      for (let from = text.indexOf(key); from !== -1; from = text.indexOf(key, from + key.length)) {
        results.push({ page: i + 1, from, to: from + key.length });
      }
    });
    setMatches(results);
  }

  function step(delta: number) {
    if (matches.length) setMatch((match + delta + matches.length) % matches.length);
  }

  return (
    <div className="prep-pdf" onKeyDown={e => { if (e.key === 'Escape') setSearch(false); }}>
      {book && <div className="pdf-tools" role="group" aria-label="Word 阅读工具">
        <div>
          <button type="button" title="查找原文" aria-expanded={search} onClick={() => setSearch(!search)}><Search size={16} /></button>
          <button type="button" title="下载原文件" onClick={async () => {
            setDownloadError(false);
            try { await api.download({ id, name }); } catch { setDownloadError(true); }
          }}><Download size={16} /></button>
        </div>
        <div title="文档预览页码，可能与本机 Word 略有差异">
          <button type="button" title="上一页" disabled={page === 1} onClick={() => go(page - 1)}><ChevronLeft size={16} /></button>
          <input key={page} aria-label="页码" defaultValue={page} inputMode="numeric" onFocus={e => e.target.select()}
            onKeyDown={e => {
              if (e.key === 'Escape') e.currentTarget.value = String(page);
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
            }}
            onBlur={e => { go(Number(e.target.value)); e.target.value = String(page); }} />
          <span>/ {book.pages.length}</span>
          <button type="button" title="下一页" disabled={page === book.pages.length} onClick={() => go(page + 1)}><ChevronRight size={16} /></button>
        </div>
        <div>
          <button type="button" title="缩小" onClick={() => zoom(-0.1)}><Minus size={16} /></button>
          <span>{Math.round(scale * 100)}%</span>
          <button type="button" title="放大" onClick={() => zoom(0.1)}><Plus size={16} /></button>
          <button type="button" title="适应宽度" onClick={() => setFit(true)}><Scan size={16} /></button>
        </div>
      </div>}
      {downloadError && <div role="alert" className="text-center text-sm">下载失败，请稍后重试。</div>}
      {search && book && <div className="pdf-search">
        <input autoFocus aria-label="查找内容" placeholder="在 Word 中查找" value={query} onChange={e => find(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) step(e.shiftKey ? -1 : 1); }} />
        <span aria-live="polite">{query.trim() && (matches.length ? (match + 1) + ' / ' + matches.length : '未找到')}</span>
        <button type="button" title="上一处" onClick={() => step(-1)}><ChevronUp size={16} /></button>
        <button type="button" title="下一处" onClick={() => step(1)}><ChevronDown size={16} /></button>
        <button type="button" title="关闭查找" onClick={() => setSearch(false)}><X size={16} /></button>
      </div>}
      <div className="pdf-stage">
        <iframe className="absolute inset-0 h-full w-full border-0" title="Word 原文" sandbox="allow-same-origin"
          srcDoc={frameHtml} onLoad={e => setFrame(e.currentTarget.contentDocument)} />
        {!book && <span role="status" className="absolute inset-0 grid place-items-center text-sm">正在加载 Word 原文…</span>}
        {book && <DocumentSelection container={container} id={id} name={name} format="docx" />}
      </div>
      {book && active && <DocumentBacklinks id={id} page={page} wordPages={book.pages} />}
    </div>
  );
}
