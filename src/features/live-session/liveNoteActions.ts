import { closeHistory } from '@milkdown/prose/history';
import { TextSelection, type EditorState } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';

export function questionFromSelection({ selection, doc }: EditorState) {
  if (!selection.empty) return doc.textBetween(selection.from, selection.to, ' ', ' ').trim();
  const block = selection.$from.parent;
  const text = block.textBetween(0, block.content.size, ' ', ' ');
  return text.replace(/^\d\d:\d\d(?:\s+|$)/, '').trim();
}

export function insertTime(view: EditorView, now = new Date()) {
  if (view.isDestroyed || view.composing) return;
  const { selection, schema, tr } = view.state;
  const { $from } = selection;
  if (!$from.parent.inlineContent) return;
  const time = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  if (selection.empty && $from.depth === 1 && $from.parent.type === schema.nodes.paragraph && $from.parentOffset && $from.pos === $from.end()) {
    tr.split($from.pos);
  }
  const pos = tr.selection.from;
  const stamp = schema.text(time, $from.parent.type.spec.code ? [] : [schema.marks.inlineCode.create()]);
  tr.insert(pos, [stamp, schema.text('\u00a0')]);
  tr.setSelection(TextSelection.create(tr.doc, pos + time.length + 1)).setStoredMarks([]);
  view.dispatch(closeHistory(tr).scrollIntoView());
  view.focus();
}
