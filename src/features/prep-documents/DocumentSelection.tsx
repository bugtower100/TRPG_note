import { useContext, useEffect, useState, type RefObject } from 'react';
import { Copy, TextCursorInput } from 'lucide-react';
import { useCampaignSession } from '../../context/CampaignContext';
import AttributeOffer from '../smart-paste/AttributeOffer';
import { mayHaveAttributes } from '../rule-library/extractAttributes';
import { ExcerptContext } from './excerptContext';
import { selectionSpans, sourceLink, type SourceFormat, type SourceLink } from './documentSources';

function selectedText(host: HTMLDivElement) {
  const selection = host.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed ||
      !host.contains(selection.anchorNode) || !host.contains(selection.focusNode)) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const bounds = host.parentElement!.getBoundingClientRect();
  if (rect.bottom < bounds.top || rect.top > bounds.bottom || !bounds.width) return null;
  const above = rect.top - bounds.top >= 54;
  return {
    text, above, range: selection.getRangeAt(0).cloneRange(),
    x: rect.right - bounds.left,
    y: above ? rect.top - bounds.top - 8 : Math.min(rect.bottom - bounds.top + 8, bounds.height - 54),
  };
}

export default function DocumentSelection({ container, id, name, format }: {
  container: RefObject<HTMLDivElement>; id: string; name: string; format: SourceFormat;
}) {
  const excerpt = useContext(ExcerptContext);
  const { currentCampaignId } = useCampaignSession();
  const [request, setRequest] = useState<{ text: string; sourceText: string; source?: SourceLink }>();
  const [selection, setSelection] = useState<ReturnType<typeof selectedText>>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const host = container.current!;
    const doc = host.ownerDocument;
    const refresh = () => {
      setSelection(selectedText(host));
      setNotice('');
    };
    doc.addEventListener('selectionchange', refresh);
    host.addEventListener('scroll', refresh);
    const observer = new ResizeObserver(refresh);
    observer.observe(host);
    return () => {
      doc.removeEventListener('selectionchange', refresh);
      host.removeEventListener('scroll', refresh);
      observer.disconnect();
    };
  }, [container]);

  // Focusing the modal clears the browser selection. Keep its text and original offsets together.
  if (request) return (
    <div className="absolute inset-x-2 top-2 z-10 text-sm [&:has(>span)]:bg-theme-card [&:has(>span)]:p-2">
      <AttributeOffer direct campaignId={currentCampaignId} {...request}
        dismiss={() => setRequest(undefined)} />
    </div>
  );
  if (!selection) return null;
  const canCreate = mayHaveAttributes(selection.text);
  const width = canCreate ? 306 : 210;
  function getSource() {
    return sourceLink(id, name, selectionSpans(container.current, selection.range), format);
  }
  async function copy() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(selection.text);
      else if (!container.current.ownerDocument.execCommand('copy')) throw new Error();
      setNotice('已复制');
    } catch {
      setNotice('请使用系统复制快捷键');
    }
  }

  function insert() {
    if (!excerpt?.target?.insert(selection.text, getSource())) {
      setNotice('请先在笔记正文中点选摘录位置');
      return;
    }
    container.current.ownerDocument.getSelection()?.removeAllRanges();
    setSelection(null);
    excerpt.showNote();
  }

  return (
    <div role="group" aria-label="原文选区" className="pdf-selection" onMouseDown={event => event.preventDefault()}
      style={{ top: selection.y, width, right: `clamp(6px, 100% - ${selection.x}px, 100% - ${width + 8}px)`,
        transform: selection.above ? 'translateY(-100%)' : undefined }}>
      <button type="button" className="prep-action" onClick={copy}><Copy size={15} />复制</button>
      {canCreate && <button type="button" className="prep-action text-primary" title="识别属性，创建 NPC、怪物或角色卡"
        onClick={() => setRequest({ text: selection.text, sourceText: selection.range.toString(), source: getSource() })}>创建 NPC/怪物</button>}
      <button type="button" className="prep-action bg-primary text-white" onClick={insert}><TextCursorInput size={16} />摘录至笔记</button>
      {notice && <span role="status" className="basis-full px-1 py-1 text-center text-xs">{notice}</span>}
    </div>
  );
}
