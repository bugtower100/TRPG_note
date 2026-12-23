import { recognize, type CompiledRules, type Recognition } from './recognition';

// Join inline formatting for matching, keeping offsets in the original text nodes.
// Links (including source labels and entity references) always take precedence.
export function markChecks(root: HTMLElement, rules: CompiledRules, highlight: boolean): Recognition[] {
  const hits: Recognition[] = [];
  if (!rules.length) return hits;
  root.querySelectorAll('[data-rule-index]').forEach(el => el.removeAttribute('data-rule-index'));
  let nodes: Text[] = [];
  function flush() {
    if (!nodes.length) return;
    const matches = recognize(nodes.map(node => node.data).join(''), rules);
    const base = hits.length;
    let offset = 0;
    let first = 0;
    for (const node of nodes) {
      const end = offset + node.length;
      while (first < matches.length && matches[first].end <= offset) first++;
      if (first < matches.length && matches[first].start < end) {
        const fragment = document.createDocumentFragment();
        let cursor = 0;
        for (let i = first; i < matches.length && matches[i].start < end; i++) {
          const hit = matches[i];
          const start = Math.max(0, hit.start - offset);
          if (start > cursor) fragment.append(node.data.slice(cursor, start));
          const span = document.createElement('span');
          span.dataset.ruleIndex = String(base + i);
          span.className = 'note-check';
          if (highlight) span.style.setProperty('--check-color', hit.color);
          if (hit.dice) span.setAttribute('role', 'button');
          span.tabIndex = hit.start >= offset ? 0 : -1;
          span.setAttribute('aria-label', [hit.label, hit.hint, hit.dice && '悬停掷骰，点击重掷'].filter(Boolean).join('，'));
          cursor = Math.min(node.length, hit.end - offset);
          span.textContent = node.data.slice(start, cursor);
          fragment.append(span);
        }
        fragment.append(node.data.slice(cursor));
        node.replaceWith(fragment);
      }
      offset = end;
    }
    for (const hit of matches) hits.push(hit);
    nodes = [];
  }

  function visit(element: Element) {
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        if ((child as Text).length) nodes.push(child as Text);
      } else if (child instanceof Element) {
        if (child.matches('a,code,pre,script,style,textarea,button,img,svg,.entity-link,.section-link,[data-rte-bg]')) {
          flush();
        } else if (child.matches('span,strong,b,em,i,u,s,del,small,br')) {
          visit(child);
        } else {
          flush();
          visit(child);
          flush();
        }
      }
    }
  }
  visit(root);
  flush();
  return hits;
}
