// PDF files, scans and photos. Text in a PDF is really removed (MuPDF's redaction) and the
// replacement is written at the same place. Pictures are read with OCR; the words are painted
// over in the picture itself and written anew.

import * as mupdf from "mupdf";
import { collectKeys, collectProse, collectTable, type CollectContext } from "../collect";
import { type DocHandler, type DocResult, outputName, type PagePreview } from "../documents";
import type { OcrEngine, OcrLine } from "../ocr";
import type { Hit, Registry } from "../registry";

type Rect = [number, number, number, number];
type RGB = [number, number, number];

interface Char { c: string; rect: Rect; baseline: number; size: number; color: RGB; bold: boolean; ink?: number; conf?: number }
interface Line { chars: Char[]; text: string; rect: Rect; /** Text without the words OCR was unsure of; used for finding, not for replacing. */ sure?: string }
interface PageModel { lines: Line[]; more?: Line[][]; scanned: boolean; width: number; height: number; background?: Uint8ClampedArray; bgScale: number; bgWidth: number; bgHeight: number; bgComponents: number }

const OCR_SCALE = 2.5;
const PREVIEW_WIDTH = 1600;

export class PdfDocument implements DocHandler {
  private pages: PageModel[] = [];
  private warnings: string[] = [];
  private isImage: boolean;

  constructor(private name: string, private bytes: Uint8Array, private ext: string, private ocr: OcrEngine | null) {
    this.isImage = ext !== "pdf";
  }

  allText() { return this.pages.flatMap(p => [p.lines, ...(p.more ?? [])].flat().map(l => l.text)).join("\n"); }

  /** A fresh document to work on: the PDF itself, or a picture placed on a page of its size. */
  private open(): mupdf.PDFDocument {
    if (!this.isImage) return new mupdf.PDFDocument(this.bytes);
    const image = new mupdf.Image(this.bytes);
    const w = image.getWidth(), h = image.getHeight();
    const doc = new mupdf.PDFDocument();
    const ref = doc.addImage(image);
    const page = doc.addPage([0, 0, w, h], 0, { XObject: { Im0: ref } }, `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`);
    doc.insertPage(-1, page);
    return doc;
  }

  private metadata: string[] = [];

  async load() {
    const doc = this.open();
    const count = doc.countPages();
    for (let i = 0; i < count; i++) {
      const page = doc.loadPage(i);
      const [x0, y0, x1, y1] = page.getBounds();
      const model: PageModel = { lines: textLines(page), scanned: false, width: x1 - x0, height: y1 - y0, bgScale: 1, bgWidth: 0, bgHeight: 0, bgComponents: 3 };
      const chars = model.lines.reduce((n, l) => n + l.text.trim().length, 0);
      if (chars < 20 && hasImage(page)) {
        model.scanned = true;
        if (!this.ocr) { this.warnings.push("ocr-missing"); }
        else {
          const scale = this.isImage ? 1 : OCR_SCALE;
          const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, false);
          model.background = pix.getPixels().slice();
          model.bgScale = scale; model.bgWidth = pix.getWidth(); model.bgHeight = pix.getHeight();
          model.bgComponents = pix.getNumberOfComponents();
          // OCR reads a cleaned, enlarged copy; the background keeps the original pixels.
          const ocrScale = Math.min(4, Math.max(scale, 1800 / Math.max(1, model.width)));
          // Several readings: on a poor scan each finds words the others miss. A crooked scan is
          // also read straightened.
          const grey = greyOf(pix);
          const factor = ocrScale / scale;
          const readings: OcrImage[] = [ocrImage(grey, factor, "full"), ocrImage(grey, 1, "none")];
          const skew = skewOf(grey);
          if (Math.abs(skew) >= (0.75 * Math.PI) / 180) readings.push(ocrImage(grey, factor, "denoise", skew));
          const sets: Line[][] = [];
          for (const [i, img] of readings.entries()) {
            const words = plausible(wordsBack(await this.ocr.recognize(img.png), img));
            if (i === 0) {
              // Barely legible: say so, because names in it may well be missed.
              const all = words.flatMap(l => l.words).filter(w => w.text.length > 1);
              const sure = all.filter(w => w.confidence >= 70).length;
              if (all.length === 0 || sure / all.length < 0.6) { if (!this.warnings.includes("poor-scan")) this.warnings.push("poor-scan"); }
            }
            const lines = words.map(l => lineFromWords(l.words, i === 1 ? scale : ocrScale, model));
            markBold(lines);
            sets.push(lines);
          }
          model.lines = sets[0];
          model.more = sets.slice(1);
        }
      }
      this.pages.push(model);
    }
    if (!this.isImage) for (const key of ["info:Title", "info:Subject", "info:Keywords", "info:Author"]) {
      const v = doc.getMetaData(key);
      if (v) this.metadata.push(v);
    }
  }

  collect(ctx: CollectContext) {
    this.pages.forEach((p, page) => [p.lines, ...(p.more ?? [])].forEach((set, pass) => {
      if (set.length === 0) return;
      const pageCtx = { ...ctx, fromScan: p.scanned ? `${ctx.file}:${page}:${pass}` : undefined };
      const lines = set.map(l => l.sure === undefined ? l : { ...l, text: l.sure });
      collectTable(rowsOf(set.filter(l => l.sure === undefined || l.sure.length > 0).map(l => l.sure === undefined ? l : sureLine(l))), pageCtx);
      const text = lines.map(l => l.text).join("\n");
      collectProse(text, pageCtx);
      if (ctx.schoolish) collectKeys(text, pageCtx);
    }));
    for (const v of this.metadata) collectProse(v, ctx);
  }

  async render(registry: Registry, withPreview: boolean): Promise<DocResult> {
    const doc = this.open();
    const fonts = { regular: new mupdf.Font("Helvetica"), bold: new mupdf.Font("Helvetica-Bold") };
    const fontRefs = { regular: doc.addSimpleFont(fonts.regular, "Latin"), bold: doc.addSimpleFont(fonts.bold, "Latin") };
    const hits: Hit[] = [];
    const previews: PagePreview[] = [];
    const original = withPreview ? this.open() : null;

    this.pages.forEach((model, i) => {
      const page = doc.loadPage(i);
      const work: { rect: Rect; text: string; char: Char; width: number; scanned: boolean }[] = [];
      for (const line of [model.lines, ...(model.more ?? [])].flat()) {
        for (const h of model.scanned ? registry.findInScan(line.text) : registry.find(line.text)) {
          const chars = line.chars.slice(h.start, h.end).filter(c => c.c.trim());
          if (chars.length === 0) continue;
          // A near miss is only trusted where the OCR was reasonably sure it saw letters.
          if (h.fuzzy && Math.min(...chars.map(c => c.conf ?? 100)) < 40) continue;
          const rect = union(chars.map(c => c.rect));
          // The second reading often finds the same word again: cover it once.
          if (work.some(w => overlapShare(w.rect, rect) > 0.4)) continue;
          const next = line.chars.slice(h.end).find(c => c.c.trim());
          const room = next ? next.rect[0] - rect[0] - chars[0].size * 0.35 : model.width - rect[0] - 4;
          work.push({ rect, text: h.replacement, char: chars[0], width: Math.max(rect[2] - rect[0], room), scanned: model.scanned });
          hits.push(h);
        }
      }
      if (work.length) {
        for (const w of work) {
          const annot = page.createAnnotation("Redact");
          annot.setRect(coverOf(w));
        }
        page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_PIXELS, mupdf.PDFPage.REDACT_LINE_ART_NONE, mupdf.PDFPage.REDACT_TEXT_REMOVE);
        addOverlay(doc, page, fontRefs, fonts, work.map(w => ({
          ...w, background: w.scanned ? sampleBackground(model, w.rect) : null, cover: coverOf(w),
        })));
      }
      if (withPreview && previews.length < 12) previews.push({
        original: renderPage(original!.loadPage(i), model.width),
        copy: renderPage(doc.loadPage(i), model.width),
        width: model.width, height: model.height,
      });
    });

    let bytes: Uint8Array;
    let mime: string;
    if (this.isImage) {
      const pix = doc.loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, false);
      const jpeg = /^(jpe?g)$/.test(this.ext);
      bytes = jpeg ? pix.asJPEG(92).slice() : pix.asPNG().slice();
      mime = jpeg ? "image/jpeg" : "image/png";
    } else {
      cleanMetadata(doc, registry);
      bytes = doc.saveToBuffer("garbage=compact,compress,clean").asUint8Array().slice();
      mime = "application/pdf";
    }
    const name = this.isImage && !/^(jpe?g|png)$/.test(this.ext) ? this.name.replace(/\.[^.]+$/, ".png") : this.name;
    return { name: this.name, outputName: outputName(name, registry), bytes, mime, hits, preview: { kind: "pages", pages: previews }, warnings: [...this.warnings] };
  }
}

// ---- reading -----------------------------------------------------------------------------------

function textLines(page: mupdf.Page): Line[] {
  const lines: Line[] = [];
  let current: Char[] = [];
  page.toStructuredText("preserve-whitespace").walk({
    beginLine() { current = []; },
    onChar(c, origin, font, size, quad, color) {
      const xs = [quad[0], quad[2], quad[4], quad[6]], ys = [quad[1], quad[3], quad[5], quad[7]];
      current.push({
        c, rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], baseline: origin[1], size,
        color: toRgb(color), bold: font.isBold(),
      });
    },
    endLine() {
      if (current.length) lines.push({ chars: current, text: current.map(c => c.c).join(""), rect: union(current.map(c => c.rect)) });
    },
  });
  return lines;
}

function hasImage(page: mupdf.Page): boolean {
  let found = false;
  page.toStructuredText("preserve-images").walk({ onImageBlock() { found = true; } });
  return found;
}

/** Characters of an OCR line, spread evenly over each word's box. Size and baseline come from
 *  the letters' shapes: capitals reach 0.72 em, descenders go 0.21 em below the line. */
function lineFromWords(words: { text: string; x0: number; y0: number; x1: number; y1: number; confidence: number }[], scale: number, model: PageModel): Line {
  const metrics = words.map(w => {
    const h = (w.y1 - w.y0) / scale;
    const desc = /[gjpqyµ,;]/.test(w.text), tall = /[\p{Lu}\p{N}bdfhklt]/u.test(w.text);
    const size = desc ? h / (tall ? 0.93 : 0.74) : tall ? h / 0.72 : h / 0.53;
    const baseline = w.y1 / scale - (desc ? size * 0.21 : 0);
    return { size, baseline };
  });
  const sizes = metrics.map(m => m.size).sort((a, b) => a - b);
  const lineSize = sizes[Math.floor(sizes.length / 2)];
  const baselines = metrics.map(m => m.baseline).sort((a, b) => a - b);
  const lineBase = baselines[Math.floor(baselines.length / 2)];
  const chars: Char[] = [];
  words.forEach((w, i) => {
    const x0 = w.x0 / scale, x1 = w.x1 / scale, y0 = w.y0 / scale, y1 = w.y1 / scale;
    const step = (x1 - x0) / Math.max(1, w.text.length);
    const ink = inkOf(model, [x0, y0, x1, y1], model.bgScale);
    [...w.text].forEach((c, k) => chars.push({ c, rect: [x0 + k * step, y0, x0 + (k + 1) * step, y1], baseline: lineBase, size: lineSize, color: ink.color, bold: false, ink: ink.ratio, conf: w.confidence }));
    const next = words[i + 1];
    if (next) chars.push({ c: " ", rect: [x1, y0, next.x0 / scale, y1], baseline: lineBase, size: lineSize, color: ink.color, bold: false });
  });
  return { chars, text: chars.map(c => c.c).join(""), rect: union(chars.map(c => c.rect)), sure: words.filter(w => w.confidence >= 55).map(w => w.text).join(" ") };
}

/** The same line with the unsure words left out, for collecting. */
function sureLine(l: Line): Line {
  const keep = new Set(l.sure!.split(" "));
  const chars: Char[] = [];
  let word: Char[] = [];
  const flush = () => { if (word.length && keep.has(word.map(c => c.c).join(""))) { if (chars.length) chars.push({ ...word[0], c: " " }); chars.push(...word); } word = []; };
  for (const c of l.chars) { if (c.c === " ") flush(); else word.push(c); }
  flush();
  return { chars, text: chars.map(c => c.c).join(""), rect: l.rect };
}

/** A word is bold when it carries clearly more ink than the page's usual word of its size. */
function markBold(lines: Line[]) {
  const ratios = lines.flatMap(l => l.chars.filter(c => c.ink !== undefined && c.c.trim()).map(c => c.ink! / Math.max(1, c.size) * 10));
  const sorted = [...ratios].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  for (const l of lines) for (const c of l.chars) if (c.ink !== undefined) c.bold = c.ink / Math.max(1, c.size) * 10 > median * 1.45;
}

/** Lines that share a height form a row; each line is a cell. Good enough for timetables. */
function rowsOf(lines: Line[]): string[][] {
  const sorted = [...lines].sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
  const rows: Line[][] = [];
  for (const l of sorted) {
    const mid = (l.rect[1] + l.rect[3]) / 2;
    const row = rows.find(r => r.some(x => mid > x.rect[1] && mid < x.rect[3]));
    if (row) row.push(l); else rows.push([l]);
  }
  return rows.map(r => r.sort((a, b) => a.rect[0] - b.rect[0]).flatMap(l => splitCells(l)));
}

function splitCells(l: Line): string[] {
  const cells: string[] = [];
  let cur = "";
  const avg = (l.rect[2] - l.rect[0]) / Math.max(1, l.chars.length);
  l.chars.forEach((c, i) => {
    const prev = l.chars[i - 1];
    if (prev && c.rect[0] - prev.rect[2] > avg * 2.5 && cur.trim()) { cells.push(cur.trim()); cur = ""; }
    cur += c.c;
  });
  if (cur.trim()) cells.push(cur.trim());
  return cells;
}

// ---- writing -----------------------------------------------------------------------------------

interface Overlay { rect: Rect; text: string; char: Char; width: number; background: RGB | null; cover: Rect }

/**
 * The area to clear. OCR boxes are tighter than the letters (accents, the first stroke of an M),
 * so on a scan it reaches a little further, most of all upwards where umlaut dots sit.
 */
function coverOf(w: { rect: Rect; char: Char; scanned: boolean }): Rect {
  if (!w.scanned) return [w.rect[0] - 0.2, w.rect[1] - 0.2, w.rect[2] + 0.2, w.rect[3] + 0.2];
  const size = Math.max(4, w.char.size);
  return [w.rect[0] - size * 0.12, w.rect[1] - size * 0.3, w.rect[2] + size * 0.12, w.rect[3] + size * 0.12];
}

function addOverlay(doc: mupdf.PDFDocument, page: mupdf.PDFPage, fontRefs: { regular: mupdf.PDFObject; bold: mupdf.PDFObject }, fonts: { regular: mupdf.Font; bold: mupdf.Font }, items: Overlay[]) {
  const inv = mupdf.Matrix.invert(page.getTransform());
  const pt = (x: number, y: number) => [inv[0] * x + inv[2] * y + inv[4], inv[1] * x + inv[3] * y + inv[5]];
  let ops = "";
  for (const it of items) {
    if (it.background) {
      const [ax, ay] = pt(it.cover[0], it.cover[3]), [bx, by] = pt(it.cover[2], it.cover[1]);
      ops += `q ${rgb(it.background)} rg ${n(Math.min(ax, bx))} ${n(Math.min(ay, by))} ${n(Math.abs(bx - ax))} ${n(Math.abs(by - ay))} re f Q\n`;
    }
    const size = Math.max(3, it.char.size);
    const font = it.char.bold ? fonts.bold : fonts.regular;
    const textWidth = measure(font, it.text) * size;
    const room = Math.max(it.width, size * 0.6);
    const tz = textWidth > room * 1.02 ? Math.max(50, (room / textWidth) * 100) : 100;
    const [x, y] = pt(it.rect[0], it.char.baseline);
    ops += `q BT /${it.char.bold ? "FIncB" : "FInc"} ${n(size)} Tf ${rgb(it.char.color)} rg ${tz < 100 ? `${n(tz)} Tz ` : ""}1 0 0 1 ${n(x)} ${n(y)} Tm (${pdfString(it.text)}) Tj ET Q\n`;
  }
  const pageObj = page.getObject();
  let res = pageObj.get("Resources");
  if (res.isNull()) { res = pageObj.getInheritable("Resources"); if (res.isNull()) res = doc.newDictionary(); pageObj.put("Resources", res); }
  let fontDict = res.get("Font");
  if (fontDict.isNull()) { fontDict = doc.newDictionary(); res.put("Font", fontDict); }
  fontDict.put("FInc", fontRefs.regular);
  fontDict.put("FIncB", fontRefs.bold);
  const contents = pageObj.get("Contents");
  const arr = doc.newArray();
  arr.push(doc.addStream("q\n", {}));
  if (contents.isArray()) contents.forEach(v => arr.push(v)); else if (!contents.isNull()) arr.push(contents);
  arr.push(doc.addStream("\nQ\n", {}));
  arr.push(doc.addStream(ops, {}));
  pageObj.put("Contents", arr);
}

function measure(font: mupdf.Font, text: string): number {
  let w = 0;
  for (const ch of text) w += font.advanceGlyph(font.encodeCharacter(ch.codePointAt(0)!));
  return w;
}

const CP1252_HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
function pdfString(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    let b = c < 0x80 || (c >= 0xa0 && c < 0x100) ? c : 0x80 + CP1252_HIGH.indexOf(ch);
    if (b < 0x80 && b >= 0 && CP1252_HIGH.indexOf(ch) < 0 && c >= 0x80) b = 0x3f;
    if (b < 0) b = 0x3f;
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += "\\" + String.fromCharCode(b);
    else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b);
    else out += "\\" + b.toString(8).padStart(3, "0");
  }
  return out;
}

const n = (x: number) => (Math.round(x * 100) / 100).toString();
const rgb = (c: RGB) => c.map(v => n(v)).join(" ");

function toRgb(color: number[]): RGB {
  if (color.length === 1) return [color[0], color[0], color[0]];
  if (color.length === 4) { const [c, m, y, k] = color; return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]; }
  if (color.length >= 3) return [color[0], color[1], color[2]];
  return [0, 0, 0];
}

function union(rects: Rect[]): Rect {
  return [Math.min(...rects.map(r => r[0])), Math.min(...rects.map(r => r[1])), Math.max(...rects.map(r => r[2])), Math.max(...rects.map(r => r[3]))];
}

/** The paper colour around a word: the median of a thin ring outside its box. */
function sampleBackground(model: PageModel, rect: Rect): RGB {
  const px = model.background;
  if (!px) return [1, 1, 1];
  const s = model.bgScale, samples: number[][] = [];
  const x0 = Math.floor((rect[0] - 3) * s), x1 = Math.ceil((rect[2] + 3) * s), y0 = Math.floor((rect[1] - 3) * s), y1 = Math.ceil((rect[3] + 3) * s);
  for (let x = x0; x <= x1; x += 2) { samples.push(pixel(model, x, y0)); samples.push(pixel(model, x, y1)); }
  for (let y = y0; y <= y1; y += 2) { samples.push(pixel(model, x0, y)); samples.push(pixel(model, x1, y)); }
  const valid = samples.filter(Boolean);
  const med = (k: number) => valid.map(v => v[k]).sort((a, b) => a - b)[Math.floor(valid.length / 2)] ?? 255;
  return [med(0) / 255, med(1) / 255, med(2) / 255];
}

/** The ink of a word: colour of its darkest tenth, and bold when much of its box is ink. */
function inkOf(model: PageModel, rect: Rect, scale: number): { color: RGB; ratio: number } {
  if (!model.background) return { color: [0, 0, 0], ratio: 0 };
  const values: number[][] = [];
  for (let y = Math.floor(rect[1] * scale); y < rect[3] * scale; y++)
    for (let x = Math.floor(rect[0] * scale); x < rect[2] * scale; x++) { const p = pixel(model, x, y); if (p) values.push(p); }
  if (values.length === 0) return { color: [0, 0, 0], ratio: 0 };
  const lum = (v: number[]) => v[0] + v[1] + v[2];
  values.sort((a, b) => lum(a) - lum(b));
  const dark = values.slice(0, Math.max(1, Math.floor(values.length / 10)));
  const avg = (k: number) => dark.reduce((s, v) => s + v[k], 0) / dark.length / 255;
  const light = lum(values[Math.floor(values.length * 0.9)]), deep = lum(dark[0]);
  const ratio = values.filter(v => lum(v) < (light + deep) / 2).length / values.length;
  return { color: [avg(0), avg(1), avg(2)], ratio };
}

function pixel(model: PageModel, x: number, y: number): number[] {
  if (x < 0 || y < 0 || x >= model.bgWidth || y >= model.bgHeight) return null as any;
  const i = (y * model.bgWidth + x) * model.bgComponents;
  const p = model.background!;
  return [p[i], p[i + 1], p[i + 2]];
}

function renderPage(page: mupdf.Page, width: number): Uint8Array {
  const scale = Math.min(3, PREVIEW_WIDTH / Math.max(1, width));
  return page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, false).asPNG().slice();
}

function cleanMetadata(doc: mupdf.PDFDocument, registry: Registry) {
  for (const key of ["info:Title", "info:Subject", "info:Keywords"]) {
    const v = doc.getMetaData(key);
    if (v) doc.setMetaData(key, registry.replace(v).text);
  }
  doc.setMetaData("info:Author", "");
  const root = doc.getTrailer().get("Root");
  if (!root.isNull()) root.delete("Metadata");
  const info = doc.getTrailer().get("Info");
  if (!info.isNull()) info.delete("Author");
  for (let i = 0; i < doc.countPages(); i++) {
    for (const a of doc.loadPage(i).getAnnotations() as any[]) {
      try {
        if (a.hasAuthor?.()) a.setAuthor("");
        const c = a.getContents?.();
        if (c) a.setContents(registry.replace(c).text);
      } catch { /* annotation without these fields */ }
    }
  }
}

/** A reading of a page for OCR, and the way back from its pixels to the enlarged page. */
interface OcrImage { png: Uint8Array; back: (x: number, y: number) => [number, number] }

function greyOf(pix: mupdf.Pixmap): { grey: Uint8Array; w: number; h: number } {
  const w = pix.getWidth(), h = pix.getHeight(), n = pix.getNumberOfComponents();
  const src = pix.getPixels();
  const grey = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < grey.length; i++, j += n)
    grey[i] = n >= 3 ? (src[j] * 299 + src[j + 1] * 587 + src[j + 2] * 114) / 1000 : src[j];
  return { grey, w, h };
}

/**
 * A grey copy for OCR. "clean" removes speckles at the original size (3x3 median) and lifts pale
 * print; the copy is enlarged so small print reaches the size OCR expects, and turned by "angle"
 * (radians) when the scan lies askew. Noisy or crooked scans are unreadable without these steps.
 */
function ocrImage(page: { grey: Uint8Array; w: number; h: number }, factor: number, clean: "none" | "denoise" | "full", angle = 0): OcrImage {
  const { grey, w, h } = page;
  const denoised = clean !== "none" && isNoisy(grey, w, h) ? median3(grey, w, h) : grey;
  const prepared = clean === "full" ? stretch(denoised) : denoised;
  const W = w * factor, H = h * factor;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const OW = Math.round(Math.abs(W * cos) + Math.abs(H * sin)), OH = Math.round(Math.abs(W * sin) + Math.abs(H * cos));
  // From a pixel of the copy to the enlarged, unturned page.
  const back = (X: number, Y: number): [number, number] => {
    const dx = X - OW / 2, dy = Y - OH / 2;
    return [dx * cos + dy * sin + W / 2, -dx * sin + dy * cos + H / 2];
  };
  const out = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, OW, OH], false);
  const dst = out.getPixels();
  for (let Y = 0; Y < OH; Y++) for (let X = 0; X < OW; X++) {
    const [ux, uy] = back(X + 0.5, Y + 0.5);
    const fx = ux / factor - 0.5, fy = uy / factor - 0.5;
    if (fx < -1 || fy < -1 || fx > w || fy > h) { dst[Y * OW + X] = 255; continue; }
    const x0 = Math.max(0, Math.min(w - 1, Math.floor(fx))), y0 = Math.max(0, Math.min(h - 1, Math.floor(fy)));
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
    const top = prepared[y0 * w + x0] * (1 - tx) + prepared[y0 * w + x1] * tx;
    const bottom = prepared[y1 * w + x0] * (1 - tx) + prepared[y1 * w + x1] * tx;
    dst[Y * OW + X] = top * (1 - ty) + bottom * ty;
  }
  return { png: out.asPNG().slice(), back };
}

/** Words read from a turned copy, put back where they sit on the page (as upright boxes). */
function wordsBack(lines: OcrLine[], img: OcrImage): OcrLine[] {
  return lines.map(l => ({
    words: l.words.map(w => {
      const pts = [img.back(w.x0, w.y0), img.back(w.x1, w.y0), img.back(w.x0, w.y1), img.back(w.x1, w.y1)];
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      return { ...w, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    }),
  }));
}

/** How far the lines of a page are turned (radians), found where the rows of ink line up best. */
function skewOf(page: { grey: Uint8Array; w: number; h: number }): number {
  const { grey, w, h } = page;
  const step = Math.max(1, Math.round(w / 700));
  const dark: [number, number][] = [];
  let sum = 0;
  for (const v of grey) sum += v;
  const threshold = sum / grey.length - 50;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (grey[y * w + x] < threshold) dark.push([x, y]);
  if (dark.length < 200) return 0;
  let best = 0, bestScore = -1;
  for (let deg = -8; deg <= 8.001; deg += 0.25) {
    const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
    const bins = new Map<number, number>();
    for (const [x, y] of dark) { const b = Math.round((x * sin + y * cos) / step); bins.set(b, (bins.get(b) ?? 0) + 1); }
    let score = 0;
    for (const c of bins.values()) score += c * c;
    if (score > bestScore) { bestScore = score; best = a; }
  }
  return best;
}

/** Pale print on grey paper becomes black on white: darkest 1 % to black, the paper to white. */
function stretch(grey: Uint8Array): Uint8Array {
  const hist = new Uint32Array(256);
  for (const v of grey) hist[v]++;
  const at = (q: number) => { let sum = 0; for (let v = 0; v < 256; v++) { sum += hist[v]; if (sum >= q * grey.length) return v; } return 255; };
  const black = at(0.01), white = at(0.5);
  if (white - black < 30) return grey;
  const out = new Uint8Array(grey.length);
  for (let i = 0; i < grey.length; i++) out[i] = Math.max(0, Math.min(255, ((grey[i] - black) * 255) / (white - black)));
  return out;
}

/** Speckled scans: many single dark or light pixels that differ sharply from all their neighbours. */
function isNoisy(grey: Uint8Array, w: number, h: number): boolean {
  let lone = 0, seen = 0;
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
    const v = grey[y * w + x];
    const around = [grey[(y - 1) * w + x], grey[(y + 1) * w + x], grey[y * w + x - 1], grey[y * w + x + 1]];
    if (around.every(a => Math.abs(a - v) > 60)) lone++;
    seen++;
  }
  return lone / seen > 0.003;
}

function median3(grey: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(grey.length);
  const win = new Uint8Array(9);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let k = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      win[k++] = grey[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
    win.sort();
    out[y * w + x] = win[4];
  }
  return out;
}

/** How much of the smaller rectangle lies inside the other. */
function overlapShare(a: Rect, b: Rect): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const small = Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
  return small > 0 ? (w * h) / small : 0;
}

/**
 * Drops what OCR makes of noise on a poor scan: words far taller than the print of the page
 * (a smear read as one huge "SEI") and words it was hardly sure of at all.
 */
function plausible(lines: OcrLine[]): OcrLine[] {
  const heights = lines.flatMap(l => l.words).filter(w => w.confidence >= 50).map(w => w.y1 - w.y0).sort((a, b) => a - b);
  const typical = heights.length ? heights[Math.floor(heights.length / 2)] : Infinity;
  return lines
    .map(l => ({ words: l.words.filter(w => w.confidence >= 20 && w.y1 - w.y0 <= typical * 2.5) }))
    .filter(l => l.words.length > 0);
}
