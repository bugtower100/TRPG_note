import { closeHistory } from '@milkdown/prose/history';
import { Fragment, Slice, type Schema } from '@milkdown/prose/model';
import { AllSelection, Plugin, TextSelection } from '@milkdown/prose/state';
import type { Step } from '@milkdown/prose/transform';
import type { EditorView } from '@milkdown/prose/view';
import { cleanPasteText } from './cleanPasteText';
import type { SourceLink } from '../prep-documents/documentSources';

export type PasteMode = 'smart' | 'original' | 'plain' | 'merge';

export interface PasteOptions {
  mode: PasteMode;
  apply: (mode: PasteMode | 'restore') => void;
}

function textSlice(schema: Schema, text: string) {
  const blocks = text.split('\n').map(line => schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
  return new Slice(Fragment.fromArray(blocks), 1, 1);
}

export function insertExcerpt(view: EditorView, raw: string, source?: SourceLink) {
  const { selection, schema } = view.state;
  if (view.isDestroyed || view.composing || !view.editable || selection.$from.parent.type.spec.code) return false;
  const text = cleanPasteText(raw);
  if (!text) return false;
  const tr = view.state.tr.replaceSelection(textSlice(schema, text));
  if (!tr.docChanged) return false;
  if (source) {
    const link = schema.marks.link.create({ href: source.href });
    tr.replaceSelectionWith(schema.text(source.label, [link]), false).setStoredMarks([]);
  }
  view.dispatch(closeHistory(tr).scrollIntoView());
  return true;
}

export function createSmartPastePlugin(
  show: (options: PasteOptions | null) => void,
  onInsertedText?: (text: string) => void,
) {
  let forcePlain = false;
  let pending = '';
  return new Plugin({
    props: {
      transformPastedText(text, plain) {
        // ProseMirror passes true for explicit plain-text paste and code blocks.
        forcePlain = plain;
        return text;
      },
      handlePaste(view, event, original) {
        const skip = forcePlain;
        forcePlain = false;
        const data = event.clipboardData;
        const { selection, schema } = view.state;
        if (skip || !data || data.files.length || !original.size || !(selection instanceof TextSelection || selection instanceof AllSelection)
          || selection.$from.parent.type.spec.code || view.composing) return false;

        const html = data.getData('text/html');
        const raw = data.getData('text/plain').replace(/\r\n?/g, '\n');
        if (!raw.trim() || /<(?:img|pre|code)\b/i.test(html)
          || /^(?:[ \t]*```|[ \t]*~~~)/m.test(raw)) return false;
        // Native table and single-line paste also dispatch synchronously after handlePaste.
        pending = raw;
        queueMicrotask(() => { pending = ''; });
        if (/data-pm-slice=|<table\b/i.test(html)) return false;

        const smart = cleanPasteText(raw);
        if (!smart) return false;
        // Preserve semantic formatting already understood by the editor. Never
        // inject clipboard HTML; the original slice was parsed by ProseMirror.
        let rich = false;
        original.content.descendants(node => {
          if (node.marks.length || (!node.isText && node.type.name !== 'paragraph')) rich = true;
        });
        const changed = smart !== raw.trim() || /[\u200b\ufeff\u00ad]/.test(raw);
        if (!changed && !(html && rich) && !raw.includes('\n')) return false;

        const bookmark = selection.getBookmark();
        const started = Date.now();
        const apply = (mode: PasteMode | 'restore', inverse: Step[]) => {
          const tr = view.state.tr;
          // Only reverse the last insertion, including any paragraph splits it made.
          for (const step of inverse) tr.step(step);
          tr.setSelection(bookmark.resolve(tr.doc));
          if (mode === 'restore') {
            view.dispatch(closeHistory(tr).scrollIntoView());
            view.focus();
            return;
          }

          const start = tr.steps.length;
          const slice = mode === 'original' ? original : textSlice(schema,
            mode === 'plain' ? raw : mode === 'smart' ? smart : cleanPasteText(raw, true));
          tr.replaceSelection(slice);
          if (start === 0) closeHistory(tr);
          // Reformatting the same paste stays in one undo group.
          tr.setTime(started).setMeta('paste', true).setMeta('uiEvent', 'paste');
          const reverse = tr.steps.slice(start).map((step, i) => step.invert(tr.docs[start + i])).reverse();
          pending = raw;
          view.dispatch(tr.scrollIntoView());
          if (start) view.focus();
          if (!reverse.length || view.state.doc !== tr.doc) return;
          show({
            mode,
            apply(next) {
              if (!view.isDestroyed && view.state.doc === tr.doc && view.state.selection.eq(tr.selection)) {
                apply(next, reverse);
              }
            },
          });
        };
        apply(changed && !rich ? 'smart' : 'original', []);
        return true;
      },
    },
    view: () => ({
      update(view, previous) {
        if (previous.doc !== view.state.doc) {
          onInsertedText?.(pending);
          pending = '';
        }
        if (previous.doc !== view.state.doc || !previous.selection.eq(view.state.selection)) show(null);
      },
    }),
  });
}
