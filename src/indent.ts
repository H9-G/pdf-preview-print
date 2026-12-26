/**
 * Indentation. Markdown drops the spaces and tabs at the start of a line (and four of them make a code block);
 * here they are kept as non-breaking spaces, so the line is indented as in the editor.
 * Lists, code blocks, math blocks, comments and lines whose start has a meaning (headings, quotes, tables, HTML)
 * are left alone.
 */

import { Fence, closesComment, closesFence, closesMath, openFence, opensComment, opensMath, quotedCode } from "./blocks";

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
/** Text that keeps its meaning only at the start of a line; "$$x$$" alone on a line is a formula of its own. */
const KEEP_AT_START = /^(?:#{1,6}(?:\s|$)|>|\||<|\$\$(?:(?!\$\$).)*\$\$$|[-*_](?:\s*[-*_]){2,}\s*$)/;

/** Width of leading spaces and tabs in columns; a tab goes to the next multiple of `tab`. */
export function indentWidth(ws: string, tab = 4): number {
  let col = 0;
  for (const c of ws) col = c === "\t" ? col + tab - (col % tab) : col + 1;
  return col;
}

export function keepIndent(md: string, tab = 4): string {
  let fence: Fence | null = null;
  let math = false;
  let comment = false;
  let inList = false;
  const inQuotedCode = quotedCode();
  return md
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      const quoted = inQuotedCode(line);
      if (fence !== null) {
        if (closesFence(line, fence)) fence = null;
        return line;
      }
      if (math) {
        if (closesMath(line)) math = false;
        return line;
      }
      if (comment) {
        if (closesComment(line)) comment = false;
        return line;
      }
      if (t === "") return line; // an empty line does not end a list
      const ws = /^[ \t]+/.exec(line);
      const item = LIST_ITEM.test(line);
      if (item) inList = true;
      else if (!ws) inList = false;
      fence = openFence(line);
      if (fence) return line;
      if (opensMath(line)) {
        math = true;
        return line;
      }
      if (!quoted && opensComment(line)) {
        comment = true;
        return line;
      }
      // Indented lines under a list item belong to the item.
      if (item || !ws || inList || KEEP_AT_START.test(t)) return line;
      return "&nbsp;".repeat(indentWidth(ws[0], tab)) + line.slice(ws[0].length);
    })
    .join("\n");
}
