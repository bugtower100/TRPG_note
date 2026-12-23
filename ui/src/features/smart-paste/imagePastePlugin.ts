import { closeHistory } from '@milkdown/prose/history';
import { Fragment, Slice, type Node } from '@milkdown/prose/model';
import { Plugin, PluginKey } from '@milkdown/prose/state';
import { resourceService, type UploadedResource } from '../../services/resourceService';

export interface ImagePasteResult {
  images: UploadedResource[];
  message?: string;
}

function clipboardImages(data: DataTransfer, slice: Slice) {
  const files = Array.from(data.files).filter(file => file.type.startsWith('image/'));
  if (!files.length) {
    for (const item of Array.from(data.items || [])) {
      const file = item.kind === 'file' && item.type.startsWith('image/') && item.getAsFile();
      if (file) files.push(file);
    }
  }
  const nodes: Node[] = [];
  slice.content.descendants(node => {
    if (node.type.name === 'image') nodes.push(node);
  });
  // Some sources offer the same image as both a file and an HTML element.
  if (files.length && files.length === nodes.length) return { files, nodes };
  const embedded = nodes.filter(node => /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(node.attrs.src));
  if (!embedded.length) return { files, nodes: nodes.slice(0, files.length) };
  return {
    nodes: embedded,
    files: embedded.map(node => {
      const [header, payload] = node.attrs.src.split(',');
      const type = header.slice(5, -7).toLowerCase();
      const bytes = Uint8Array.from(atob(payload), char => char.charCodeAt(0));
      return new File([bytes], 'image.' + type.slice(6), { type });
    }),
  };
}

function imageSlice(original: Slice, nodes: Node[], images: Node[]) {
  if (!nodes.length) {
    const content = Fragment.fromArray(images);
    if (!original.size) return new Slice(content, 0, 0);
    // A clipboard can offer a text selection and separate image files.
    if (original.content.firstChild?.isInline) return new Slice(original.content.append(content), 0, 0);
    const paragraph = images[0].type.schema.nodes.paragraph.create(null, content);
    return new Slice(original.content.addToEnd(paragraph), original.openStart, 1);
  }
  const replace = (content: Fragment): Fragment => {
    const children: Node[] = [];
    content.forEach(node => {
      const index = nodes.indexOf(node);
      if (index >= 0) {
        if (images[index]) children.push(images[index].mark(node.marks));
        if (index === nodes.length - 1) children.push(...images.slice(nodes.length));
      } else children.push(node.isLeaf ? node : node.copy(replace(node.content)));
    });
    return Fragment.fromArray(children);
  };
  return new Slice(replace(original.content), original.openStart, original.openEnd);
}

type Range = { from: number; to: number };

export function createImagePastePlugin(prefix: () => string, show: (result: ImagePasteResult) => void) {
  const key = new PluginKey<Map<symbol, Range>>('imagePaste');
  let queue = Promise.resolve();
  return new Plugin({
    key,
    state: {
      init: () => new Map<symbol, Range>(),
      apply(tr, pending) {
        const meta = tr.getMeta(key);
        if (!meta && (!tr.docChanged || !pending.size)) return pending;
        const next = new Map<symbol, Range>();
        for (const [id, range] of pending) {
          if (meta?.done === id) continue;
          // Keep typed text after the image, but consecutive pastes in order.
          const empty = range.from === range.to;
          const start = tr.mapping.mapResult(range.from, empty && !meta?.done ? -1 : 1);
          const to = empty ? start.pos : tr.mapping.map(range.to, -1);
          if (!start.deletedAcross && start.pos <= to) next.set(id, { from: start.pos, to });
        }
        if (meta?.id) next.set(meta.id, meta.range);
        return next;
      },
    },
    props: {
      handlePaste(view, event, original) {
        const data = event.clipboardData;
        if (!data || view.state.selection.$from.parent.type.spec.code
          || /data-pm-slice=/i.test(data.getData('text/html'))) return false;
        let clipboard;
        try {
          clipboard = clipboardImages(data, original);
        } catch {
          show({ images: [], message: '无法读取剪贴板图片，请重新复制。' });
          return true;
        }
        const { files, nodes } = clipboard;
        if (!files.length) return false;
        const { from, to } = view.state.selection;
        const selected = view.state.doc.slice(from, to);
        const id = Symbol();
        const name = prefix().trim() || '笔记';
        view.dispatch(view.state.tr.setMeta(key, { id, range: { from, to } }));
        queue = queue.then(async () => {
          if (view.isDestroyed) return;
          show({ images: [], message: '正在添加图片…' });
          const images: UploadedResource[] = [];
          try {
            for (const file of files) {
              images.push(await resourceService.upload(file, undefined, name));
              if (view.isDestroyed) return;
            }
          } catch {
            if (view.isDestroyed) return;
            view.dispatch(view.state.tr.setMeta(key, { done: id }));
            show({ images, message: '图片上传失败，本次未插入，请重新粘贴。' });
            return;
          }
          const range = key.getState(view.state)?.get(id);
          const tr = view.state.tr.setMeta(key, { done: id });
          if (!range || !tr.doc.slice(range.from, range.to).eq(selected)) {
            view.dispatch(tr);
            show({ images, message: '原选区已变化，图片已入库，未插入笔记。' });
            return;
          }
          const uploaded = images.map(image => view.state.schema.nodes.image.create({
            src: image.url, alt: image.displayName, title: image.displayName,
          }));
          const slice = imageSlice(original, nodes, uploaded);
          const atCursor = tr.selection.from === range.from && tr.selection.to === range.to;
          if (atCursor) tr.replaceSelection(slice).scrollIntoView();
          else tr.replaceRange(range.from, range.to, slice);
          view.dispatch(closeHistory(tr).setMeta('paste', true).setMeta('uiEvent', 'paste'));
          show({ images });
        });
        return true;
      },
    },
  });
}
