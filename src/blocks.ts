/**
 * Where code blocks, math blocks and comments start and end.
 * Something that starts and ends inside one line ("$$x$$ text", "```code``` text") does not start a block.
 */

/** Spaces and list markers in front of the text of a line: a block can start right after them ("- ```js"). */
const BEFORE_TEXT = /^(?:\s*(?:[-*+]|\d+[.)])\s+)*\s*/;

export interface Fence {
  mark: string;
  /** Column at which the block starts. */
  column: number;
}

const countOf = (s: string, part: string) => s.split(part).length - 1;
const withoutCode = (s: string) => s.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, "");

function columnsOf(s: string): number {
  let col = 0;
  for (const c of s) col = c === "\t" ? col + 4 - (col % 4) : col + 1;
  return col;
}

/** The code block that starts on this line, or null. */
export function openFence(line: string): Fence | null {
  const before = BEFORE_TEXT.exec(line)?.[0] ?? "";
  const m = /^(?:`{3,}(?!.*`)|~{3,})/.exec(line.slice(before.length));
  if (!m) return null;
  return { mark: /^(?:`+|~+)/.exec(m[0])?.[0] ?? m[0], column: columnsOf(before) };
}

/** Follows code blocks inside quotes and callouts: whether this line belongs to one. Call it for every line. */
export function quotedCode(): (line: string) => boolean {
  let fence: Fence | null = null;
  return (line) => {
    const quote = /^(?:\s{0,3}>)+ ?/.exec(line)?.[0];
    if (quote === undefined) {
      fence = null; // the code block ends with the quote
      return false;
    }
    const text = line.slice(quote.length);
    if (fence !== null) {
      if (closesFence(text, fence)) fence = null;
      return true;
    }
    fence = openFence(text);
    return fence !== null;
  };
}

/** Whether this line ends the code block: only the same mark, at least as long, not indented by four or more. */
export function closesFence(line: string, fence: Fence): boolean {
  const m = /^(\s*)(`{3,}|~{3,})\s*$/.exec(line);
  return m !== null && m[2][0] === fence.mark[0] && m[2].length >= fence.mark.length && columnsOf(m[1]) <= fence.column + 3;
}

/** Whether a math block starts on this line and goes on below it. */
export function opensMath(line: string): boolean {
  const t = line.replace(BEFORE_TEXT, "");
  return t.startsWith("$$") && countOf(withoutCode(t), "$$") % 2 === 1;
}

/** Whether a math block that is open ends on this line (text may follow it). */
export function closesMath(line: string): boolean {
  const i = line.indexOf("$$");
  return i >= 0 && countOf(withoutCode(line.slice(i + 2)), "$$") % 2 === 0;
}

/** Whether a comment starts on this line and goes on below it; "%%" in inline code does not count. */
export const opensComment = (line: string): boolean => countOf(withoutCode(line), "%%") % 2 === 1;

/** Whether a comment that is open ends on this line and no other one starts after it. */
export function closesComment(line: string): boolean {
  const i = line.indexOf("%%");
  return i >= 0 && !opensComment(line.slice(i + 2));
}
