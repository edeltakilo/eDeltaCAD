type Attrs = Record<string, string | number | boolean | EventListener | undefined>;

/** Small element builder: h('div', { class: 'x', onclick: fn }, child, 'text'). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

/** Render a label with its mnemonic letter underlined. */
export function mnemonicLabel(text: string, index: number): DocumentFragment {
  const f = document.createDocumentFragment();
  if (index < 0) {
    f.append(text);
    return f;
  }
  f.append(text.slice(0, index), h('u', {}, text[index]), text.slice(index + 1));
  return f;
}
