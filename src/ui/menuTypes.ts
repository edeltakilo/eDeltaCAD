export type MenuNode =
  | { separator: true }
  | { label: string; id: number; key?: string }
  | { label: string; items: MenuNode[]; key?: string };

export function isSeparator(n: MenuNode): n is { separator: true } {
  return 'separator' in n;
}

export function isSubmenu(n: MenuNode): n is { label: string; items: MenuNode[]; key?: string } {
  return 'items' in n;
}

/** "&File" -> { text: "File", mnemonic: "f", index: 0 } */
export function parseLabel(label: string): { text: string; mnemonic: string | null; index: number } {
  const i = label.indexOf('&');
  if (i < 0 || i === label.length - 1) return { text: label, mnemonic: null, index: -1 };
  return { text: label.slice(0, i) + label.slice(i + 1), mnemonic: label[i + 1].toLowerCase(), index: i };
}

/** "CTRL+SHIFT+Y" -> "Ctrl+Shift+Y" as Windows shows it. */
export function prettyKey(key: string): string {
  return key
    .split('+')
    .map((k) => (k.length <= 1 ? k : k[0] + k.slice(1).toLowerCase()))
    .join('+')
    .replace('Pageup', 'PgUp')
    .replace('Pagedown', 'PgDn');
}
