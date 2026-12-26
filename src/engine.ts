/**
 * A hidden web view that holds the print page. Electron makes the PDF from it and prints it.
 * It loads one of Obsidian's own pages first, so pictures and fonts of the vault can be shown.
 */

import { LINE_NO_CLASS } from "./page";

interface WebviewTag extends HTMLElement {
  executeJavaScript(code: string): Promise<unknown>;
  printToPDF(options: object): Promise<Uint8Array>;
  print(options?: object): Promise<void>;
}

const START_PAGE = "app://obsidian.md/help.html";

export interface PageContent {
  title: string;
  css: string;
  html: string;
  bodyStyle: string;
}

const SET_CONTENT = `
(async (d) => {
  document.head.innerHTML = '<meta charset="utf-8">';
  document.title = d.title;
  const app = document.createElement("style");
  app.textContent = d.css;
  document.head.appendChild(app);
  const page = document.createElement("style");
  page.id = "pdf-preview-print-page";
  document.head.appendChild(page);
  document.documentElement.className = "";
  if (d.bodyStyle) document.body.setAttribute("style", d.bodyStyle);
  else document.body.removeAttribute("style");
  document.body.innerHTML = d.html;
  const wait = Array.from(document.images).map((img) =>
    img.complete ? null : new Promise((r) => { img.addEventListener("load", r); img.addEventListener("error", r); }));
  await Promise.race([Promise.all(wait), new Promise((r) => setTimeout(r, 10000))]);
  if (document.fonts) await document.fonts.ready;
  return true;
})`;

/**
 * Black and white: the theme, a snippet or the note itself can set any colour, so every colour that is shown is
 * replaced by the grey of the same brightness. Text stays text; only emoji and pictures go through a filter.
 * undoGray puts everything back, so the page can be laid out again with other options.
 */
export const GRAY_SCRIPT = `
const EMOJI = "pdf-preview-print-emoji";
const undoGray = () => {
  for (const [el, style] of window.pdfPreviewPrintGray || []) {
    if (style === null) el.removeAttribute("style");
    else el.setAttribute("style", style);
    el.removeAttribute("data-pdf-preview-print-gray");
  }
  window.pdfPreviewPrintGray = [];
  document.getElementById("pdf-preview-print-gray-parts")?.remove();
  for (const e of Array.from(document.querySelectorAll("." + EMOJI))) {
    const parent = e.parentNode;
    e.replaceWith(...e.childNodes);
    parent.normalize();
  }
};
const makeGray = () => {
  const root = document.querySelector(".print");
  if (!root) return;
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const known = new Map();
  const grayOf = (c) => {
    let out = known.get(c);
    if (out !== undefined) return out;
    const m = /^rgba?\\(([\\d.]+), ([\\d.]+), ([\\d.]+)(?:, ([\\d.]+))?\\)$/.exec(c);
    let v;
    if (m) v = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
    else {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      v = [d[0], d[1], d[2], d[3] / 255];
    }
    const g = Math.round(0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]);
    out = v[0] === v[1] && v[1] === v[2] ? c : "rgba(" + g + ", " + g + ", " + g + ", " + v[3] + ")";
    known.set(c, out);
    return out;
  };
  // Pictures in url("...") are left as they are.
  const COLORS = /url\\("(?:[^"\\\\]|\\\\.)*"\\)|\\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\([^()]*\\)/g;
  const convert = (value) => value.replace(COLORS, (c) => (c.startsWith("url(") ? c : grayOf(c)));
  const PROPS = ["color", "background-color", "background-image", "border-top-color", "border-right-color", "border-bottom-color",
    "border-left-color", "outline-color", "text-decoration-color", "column-rule-color", "-webkit-text-fill-color",
    "-webkit-text-stroke-color", "box-shadow", "text-shadow", "fill", "stroke", "stop-color"];
  const changes = (style, props) => {
    const list = [];
    for (const p of props) {
      const now = style.getPropertyValue(p);
      if (!now || now === "none") continue;
      const next = convert(now);
      if (next !== now) list.push([p, next]);
    }
    return list;
  };

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest("svg, style, script, mjx-container") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const ONE = "(?:\\\\p{Regional_Indicator}{2}|(?:\\\\p{Emoji_Presentation}|\\\\p{Emoji}\\\\uFE0F)\\\\p{Emoji_Modifier}?\\\\u20E3?|\\\\p{Extended_Pictographic}\\\\p{Emoji_Modifier})";
  const emoji = new RegExp(ONE + "(?:\\\\u200D(?:" + ONE + "|\\\\p{Extended_Pictographic}))*", "gu");
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const n of texts) {
    const found = Array.from(n.nodeValue.matchAll(emoji));
    if (found.length === 0) continue;
    const parts = [];
    let last = 0;
    for (const m of found) {
      if (m.index > last) parts.push(n.nodeValue.slice(last, m.index));
      const span = document.createElement("span");
      span.className = EMOJI;
      span.textContent = m[0];
      parts.push(span);
      last = m.index + m[0].length;
    }
    if (last < n.nodeValue.length) parts.push(n.nodeValue.slice(last));
    n.replaceWith(...parts);
  }

  // The PDF uses the styles for print, so the colours are read with those styles on.
  const media = [];
  const usePrint = (rules) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule && /\\b(print|screen)\\b/.test(rule.media.mediaText)) {
        media.push([rule, rule.media.mediaText]);
        rule.media.mediaText = rule.media.mediaText.replace(/\\b(?:only )?(print|screen)\\b/g, (_, m) => (m === "print" ? "all" : "speech"));
      }
      if (rule.cssRules) usePrint(rule.cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) usePrint(sheet.cssRules);

  const work = [];
  const rules = [];
  for (const el of Array.from(root.querySelectorAll("*"))) {
    // These are grey already, through the filter in the page's CSS.
    if (el.closest("img, video, canvas, svg:not(.svg-icon), ." + EMOJI)) continue;
    const style = getComputedStyle(el);
    const list = changes(style, PROPS);
    if (style.backgroundImage.includes("url(") && el.textContent.trim() === "") list.push(["filter", "grayscale(1)"]);
    const parts = [];
    for (const part of ["::before", "::after", "::marker"]) {
      const ps = getComputedStyle(el, part);
      if (part === "::marker" ? style.display !== "list-item" : ps.content === "none" || ps.content === "normal") continue;
      const found = changes(ps, part === "::marker" ? ["color"] : PROPS);
      if (found.length) parts.push([part, found]);
    }
    if (list.length || parts.length) work.push([el, list, parts]);
  }
  for (const [rule, text] of media) rule.media.mediaText = text;

  work.forEach(([el, list, parts], i) => {
    window.pdfPreviewPrintGray.push([el, el.getAttribute("style")]);
    for (const [p, v] of list) el.style.setProperty(p, v, "important");
    if (parts.length === 0) return;
    el.setAttribute("data-pdf-preview-print-gray", String(i));
    for (const [part, found] of parts) {
      const body = found.map(([p, v]) => p + ": " + v + " !important;").join(" ");
      rules.push('[data-pdf-preview-print-gray="' + i + '"]:not(#a#b#c)' + part + " { " + body + " }");
    }
  });
  const sheet = document.createElement("style");
  sheet.id = "pdf-preview-print-gray-parts";
  sheet.textContent = rules.join("\\n");
  document.head.appendChild(sheet);
};
`;

/**
 * Lay out the page with new options. With line numbers, a marker is put at the start of every line of text;
 * the number is drawn at the left edge of the text (see lineNumberCss) and moves with its line when pages break.
 */
export const SET_PAGE = `
(async (d) => {
  for (const m of Array.from(document.querySelectorAll("." + d.lineClass))) {
    const parent = m.parentNode;
    m.remove();
    if (parent) parent.normalize();
  }
  ${GRAY_SCRIPT}
  undoGray();
  document.getElementById("pdf-preview-print-page").textContent = d.css;
  document.body.className = d.bodyClass;
  if (d.gray) makeGray();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (document.fonts) await document.fonts.ready;
  if (!d.lineNumbers) return 0;

  const root = document.querySelector(".print .markdown-preview-view");
  if (!root) return 0;
  const skip = ".pdf-preview-print-title, mjx-container, .math, svg, style, script, ." + d.lineClass;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.nodeValue.trim() === "" || (n.parentElement && n.parentElement.closest(skip)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const range = document.createRange();
  const charRect = (node, i) => {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const rs = range.getClientRects();
    return rs.length ? rs[rs.length - 1] : range.getBoundingClientRect();
  };
  const starts = [];
  let bottom = -Infinity;
  let node;
  while ((node = walker.nextNode())) {
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (r.height === 0) continue;
      if (r.top >= bottom - 2) {
        // A new line starts in this node: find the first character on it.
        let lo = 0;
        let hi = node.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          const c = charRect(node, mid);
          if (c.top >= r.top - 1 && c.height > 0) hi = mid;
          else lo = mid + 1;
        }
        while (lo < node.length - 1 && /\\s/.test(node.nodeValue[lo])) lo++;
        starts.push({ node, offset: lo });
        bottom = r.bottom;
      } else {
        bottom = Math.max(bottom, r.bottom);
      }
    }
  }
  starts.forEach((s, i) => (s.n = i + 1));
  const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (let i = starts.length - 1; i >= 0; i--) {
    const s = starts[i];
    const mark = document.createElement("span");
    mark.className = d.lineClass;
    mark.dataset.n = String(s.n);
    // After the first character: a marker right at a line break would belong to the line before.
    // An emoji or a letter with accents is several units long and must stay in one piece.
    const first = letters.segment(s.node.nodeValue).containing(s.offset);
    const at = first ? first.index + first.segment.length : s.node.length;
    const rest = at < s.node.length ? s.node.splitText(at) : null;
    s.node.parentNode.insertBefore(mark, rest ? rest : s.node.nextSibling);
  }
  // Move each number to the left edge of the text, whatever box it sits in.
  const left = root.getBoundingClientRect().left;
  for (const mark of Array.from(document.querySelectorAll("." + d.lineClass))) {
    const box = mark.offsetParent || root;
    mark.style.setProperty("--x", (left - box.getBoundingClientRect().left).toFixed(1) + "px");
  }
  return starts.length;
})`;

export class PrintEngine {
  private view: WebviewTag;
  private ready: Promise<void>;

  constructor(parent: HTMLElement) {
    const wrap = parent.createDiv({ cls: "pdf-preview-print-engine" });
    // "webview" is Electron's own element; createEl only knows the standard tag names.
    this.view = wrap.createEl("webview" as "div", { cls: "pdf-preview-print-webview", attr: { src: START_PAGE } }) as unknown as WebviewTag;
    this.ready = new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("The print page did not load.")), 20000);
      this.view.addEventListener(
        "dom-ready",
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }

  private async run(script: string, data: unknown): Promise<void> {
    await this.ready;
    await this.view.executeJavaScript(`${script}(${JSON.stringify(data)})`);
  }

  setContent(c: PageContent): Promise<void> {
    return this.run(SET_CONTENT, c);
  }

  setPage(css: string, bodyClass: string, lineNumbers: boolean, gray: boolean): Promise<void> {
    return this.run(SET_PAGE, { css, bodyClass, lineNumbers, gray, lineClass: LINE_NO_CLASS });
  }

  async pdf(options: object): Promise<Uint8Array> {
    await this.ready;
    return this.view.printToPDF(options);
  }

  async print(options: object): Promise<void> {
    await this.ready;
    await this.view.print(options);
  }

  destroy(): void {
    this.view.parentElement?.remove();
  }
}
