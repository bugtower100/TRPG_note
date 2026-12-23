import { useContext, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ListTree, Minus, Plus, Scan, Search, X } from 'lucide-react';
import { AnnotationEditorType, AnnotationMode, getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/legacy/web/pdf_viewer.mjs';
import 'pdfjs-dist/web/pdf_viewer.css';
import type { AttachmentService } from '../../services/campaignAttachmentService';
import DocumentSelection from './DocumentSelection';
import DocumentBacklinks from './DocumentBacklinks';
import { ExcerptContext } from './excerptContext';
import { restoreScroll, type ReadingMemory } from './readingMemory';
import { sourceRange } from './documentSources';
import './pdfReader.css';

GlobalWorkerOptions.workerSrc = workerUrl;
const assets = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdfjs/';

type Outline = Awaited<ReturnType<PDFDocumentProxy['getOutline']>>;
type Panel = 'outline' | 'find' | null;

function Contents({ items, go }: { items: Outline; go: (dest: Outline[number]['dest']) => void }) {
  return <ul>
    {items.map(({ title, dest, items }, index) => (
      <li key={index}>
        <button type="button" disabled={!dest} onClick={() => go(dest)}>{title}</button>
        {!!items?.length && <Contents items={items} go={go} />}
      </li>
    ))}
  </ul>;
}

export default function PdfReader({ api, id, name, active, memory, onError }: {
  api: AttachmentService;
  memory: ReadingMemory;
  id: string;
  name: string;
  active: boolean;
  onError: (message: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<PDFViewer | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [panel, setPanel] = useState<Panel>(null);
  const [outline, setOutline] = useState<Outline>();
  const [outlineError, setOutlineError] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState('');
  const { source } = useContext(ExcerptContext);
  const citation = active && source?.id === id ? source : null;

  useEffect(() => {
    const host = container.current!;
    const controller = new AbortController();
    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus, ignoreDestinationZoom: true });
    const options = {
      container: host, eventBus, linkService, abortSignal: controller.signal,
      findController: new PDFFindController({ eventBus, linkService }),
      annotationEditorMode: AnnotationEditorType.DISABLE, annotationMode: AnnotationMode.DISABLE,
      enableAutoLinking: false, maxCanvasPixels: 8 * 1024 * 1024,
    };
    const reader = new PDFViewer(options);
    linkService.setViewer(reader);
    let ready = false;
    function fitWidth() {
      if (!host.clientWidth || !reader.pagesCount) return;
      if (!ready) {
        const saved = memory.position(id);
        if (saved?.scale) reader.currentScale = saved.scale;
        else reader.currentScaleValue = 'page-width';
        if (saved) {
          const page = Math.min(saved.page, reader.pagesCount);
          reader.currentPageNumber = page;
          restoreScroll(host, reader.getPageView(page - 1).div, saved);
        }
        ready = true;
        setViewer(reader);
      } else if (reader.currentScaleValue === 'page-width') {
        reader.currentScaleValue = 'page-width';
      }
      reader.update();
    }
    const resize = new ResizeObserver(fitWidth);
    eventBus.on('pagesinit', () => {
      fitWidth();
      resize.observe(host);
    });
    eventBus.on('updateviewarea', () => {
      if (!ready || controller.signal.aborted) return;
      const page = reader.currentPageNumber;
      memory.remember(id, page, host, reader.getPageView(page - 1).div,
        reader.currentScaleValue === 'page-width' ? undefined : reader.currentScale);
    });
    eventBus.on('pagechanging', ({ pageNumber }) => setPage(pageNumber));
    eventBus.on('scalechanging', ({ scale }) => setZoom(Math.round(scale * 100)));
    function updateMatches({ state, matchesCount: { current, total } }) {
      if (state === FindState.PENDING) setMatches('查找中…');
      else setMatches(total ? `${current} / ${total}` : '未找到');
    }
    eventBus.on('updatefindcontrolstate', updateMatches);
    eventBus.on('updatefindmatchescount', updateMatches);
    const task = getDocument({
      ...api.pdfSource(id),
      disableStream: true, disableAutoFetch: true, rangeChunkSize: 256 * 1024,
      cMapUrl: assets + 'cmaps/', cMapPacked: true, standardFontDataUrl: assets + 'standard_fonts/',
      wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/',
    });
    task.promise.then(pdf => {
      if (controller.signal.aborted) return;
      linkService.setDocument(pdf);
      reader.setDocument(pdf);
      return reader.pagesPromise;
    }).catch(error => {
      if (!controller.signal.aborted) onError(error.name === 'PasswordException'
        ? '此 PDF 已加密，请下载后使用本地阅读器打开。'
        : '无法加载 PDF，请检查网络或重新打开文档。');
    });
    return () => {
      controller.abort();
      resize.disconnect();
      reader.setDocument(null);
      void task.destroy();
    };
  }, [api, id, onError, memory]);

  useEffect(() => {
    if (!viewer || panel !== 'outline' || outline) return;
    let cancelled = false;
    viewer.pdfDocument.getOutline().then(items => {
      if (!cancelled) setOutline(items || []);
    }).catch(() => { if (!cancelled) setOutline([]); });
    return () => { cancelled = true; };
  }, [panel, viewer, outline]);

  useEffect(() => {
    if (!citation || !viewer) return;
    const first = citation.page ?? citation.spans[0].page;
    if (first > viewer.pagesCount) {
      window.alert('指定页码超出原文范围，文档共 ' + viewer.pagesCount + ' 页。');
      return;
    }
    setPanel(null);
    viewer.eventBus.dispatch('findbarclose', { source: viewer });
    setQuery('');
    setMatches('');
    viewer.currentPageNumber = first;
    if (citation.page) return;
    let centered = false;
    function highlight() {
      const ranges: Range[] = [];
      for (const span of citation.spans) {
        const layer = viewer.getPageView(span.page - 1)?.div.querySelector('.textLayer');
        const range = layer && sourceRange(layer, span);
        if (!range) continue;
        ranges.push(range);
        const rect = range.getClientRects()[0];
        if (!centered && span.page === first && rect) {
          const host = viewer.container;
          const bounds = host.getBoundingClientRect();
          const pageBounds = layer.getBoundingClientRect();
          // Keep this page current even if the excerpt is right at its bottom.
          const top = Math.max(pageBounds.top, Math.min(rect.top - host.clientHeight * 0.3, pageBounds.bottom - host.clientHeight));
          host.scrollTop += top - bounds.top;
          if (rect.left < bounds.left || rect.right > bounds.right) {
            host.scrollLeft += rect.left - bounds.left - 16;
          }
          centered = true;
        }
      }
      if (CSS.highlights) CSS.highlights.set('prep-source', new Highlight(...ranges));
    }
    viewer.eventBus.on('textlayerrendered', highlight);
    const frame = requestAnimationFrame(highlight);
    return () => {
      cancelAnimationFrame(frame);
      viewer.eventBus.off('textlayerrendered', highlight);
      CSS.highlights?.delete('prep-source');
    };
  }, [citation, viewer]);

  function toggle(next: Panel) {
    setOutlineError(false);
    if (panel === 'find') {
      viewer?.eventBus.dispatch('findbarclose', { source: viewer });
      setQuery('');
      setMatches('');
    }
    setPanel(panel === next ? null : next);
  }

  async function goToSection(dest: Outline[number]['dest']) {
    // PDFLinkService.goToDestination can refocus an already-rendered page
    // on its next redraw, long after the reader has navigated elsewhere.
    const pdf = viewer.pdfDocument;
    try {
      const location = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
      const ref = location?.[0];
      const index = Number.isInteger(ref) ? ref : await pdf.getPageIndex(ref);
      if (viewer.pdfDocument !== pdf) return;
      if (index < 0 || index >= pdf.numPages) throw new Error();
      viewer.scrollPageIntoView({ pageNumber: index + 1, destArray: location, ignoreDestinationZoom: true });
      viewer.container.focus({ preventScroll: true });
      toggle(null);
    } catch {
      setOutlineError(true);
    }
  }

  function find(text: string, previous?: boolean) {
    setQuery(text);
    if (!text.trim()) {
      viewer.eventBus.dispatch('findbarclose', { source: viewer });
      setMatches('');
      return;
    }
    viewer.eventBus.dispatch('find', {
      source: viewer, type: previous === undefined ? '' : 'again',
      query: text.trim(), highlightAll: true, findPrevious: Boolean(previous),
    });
  }

  return (
    <div className="prep-pdf" onKeyDown={event => {
      if (event.key === 'Escape') toggle(null);
      if (viewer && event.key.toLowerCase() === 'f' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        setPanel('find');
      }
    }}>
      {viewer && <div role="group" aria-label="PDF 阅读工具" className="pdf-tools">
        <div>
          <button type="button" title="目录" aria-label="目录" aria-expanded={panel === 'outline'} onClick={() => toggle('outline')}>
            <ListTree size={16} /><span>目录</span>
          </button>
          <button type="button" title="查找原文" aria-label="查找原文" aria-expanded={panel === 'find'} onClick={() => toggle('find')}><Search size={16} /></button>
        </div>
        <div>
          <button type="button" title="上一页" disabled={page === 1} onClick={() => viewer.previousPage()}><ChevronLeft size={16} /></button>
          <input key={page} aria-label="页码" defaultValue={page} inputMode="numeric" onFocus={e => e.target.select()}
            onKeyDown={e => {
              if (e.key === 'Escape') e.currentTarget.value = String(page);
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
            }}
            onBlur={e => {
              const next = Number(e.target.value);
              if (Number.isInteger(next) && next > 0 && next <= viewer.pagesCount) viewer.currentPageNumber = next;
              e.target.value = String(viewer.currentPageNumber);
            }} />
          <span>/ {viewer.pagesCount}</span>
          <button type="button" title="下一页" disabled={page === viewer.pagesCount} onClick={() => viewer.nextPage()}><ChevronRight size={16} /></button>
        </div>
        <div>
          <button type="button" title="缩小" disabled={zoom <= 10} onClick={() => viewer.decreaseScale()}><Minus size={16} /></button>
          <span>{zoom}%</span>
          <button type="button" title="放大" disabled={zoom >= 1000} onClick={() => viewer.increaseScale()}><Plus size={16} /></button>
          <button type="button" title="适应宽度" onClick={() => { viewer.currentScaleValue = 'page-width'; }}><Scan size={16} /></button>
        </div>
      </div>}
      {panel === 'find' && <div className="pdf-search">
        <input autoFocus aria-label="查找内容" placeholder="在 PDF 中查找" value={query} onChange={e => find(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) find(query, e.shiftKey); }} />
        <span aria-live="polite">{query.trim() && matches}</span>
        <button type="button" title="上一处" onClick={() => find(query, true)}><ChevronUp size={16} /></button>
        <button type="button" title="下一处" onClick={() => find(query, false)}><ChevronDown size={16} /></button>
        <button type="button" title="关闭查找" onClick={() => toggle(null)}><X size={16} /></button>
      </div>}
      <div className="pdf-stage">
        <div className="pdf-scroll" ref={container} tabIndex={0} onPointerDown={() => { if (panel === 'outline') toggle(null); }}>
          <div className="pdfViewer" />
        </div>
        {!viewer && <span role="status" className="absolute inset-0 grid place-items-center text-sm">正在加载原文…</span>}
        {panel === 'outline' && <nav className="pdf-outline prep-file-menu" aria-label="PDF 目录">
          {outlineError && <p role="alert" className="p-2 text-xs">找不到该目录对应的页面。</p>}
          {outline?.length ? <Contents items={outline} go={goToSection} />
            : <p className="p-3 theme-text-secondary">{outline ? '此 PDF 没有目录' : '正在读取目录…'}</p>}
        </nav>}
        {viewer && <DocumentSelection container={container} id={id} name={name} format="pdf" />}
      </div>
      {viewer && active && <DocumentBacklinks id={id} page={page} />}
    </div>
  );
}
