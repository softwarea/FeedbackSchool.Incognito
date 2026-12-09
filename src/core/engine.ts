// One run: documents in, copies out. The same registry serves every document, so a person is
// called the same in all copies.

import { finishCollecting, looksSchoolish } from "./collect";
import type { DocHandler, DocResult } from "./documents";
import { HtmlDocument } from "./formats/html";
import { OfficeDocument } from "./formats/office";
import { PdfDocument } from "./formats/pdf";
import { TextDocument } from "./formats/text";
import type { OcrEngine } from "./ocr";
import { Registry } from "./registry";

export const SUPPORTED = ["pdf", "docx", "docm", "xlsx", "xlsm", "pptx", "odt", "ods", "odp", "csv", "tsv", "txt", "text", "eml",
  "html", "htm", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp"];

export interface InputFile { name: string; bytes: Uint8Array }
export interface Entry { file: InputFile; handler: DocHandler | null; error?: string; result?: DocResult }

export function handlerFor(file: InputFile, ocr: OcrEngine | null): DocHandler | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "pdf": case "png": case "jpg": case "jpeg": case "gif": case "bmp": case "tif": case "tiff": case "webp":
      return new PdfDocument(file.name, file.bytes, ext, ocr);
    case "docx": case "docm": case "xlsx": case "xlsm": case "pptx": case "odt": case "ods": case "odp":
      return new OfficeDocument(file.name, file.bytes, ext);
    case "html": case "htm": return new HtmlDocument(file.name, file.bytes);
    case "csv": case "tsv": return new TextDocument(file.name, file.bytes, "text/csv");
    case "txt": case "text": case "eml": return new TextDocument(file.name, file.bytes);
    default: return null;
  }
}

export class Incognito {
  registry = new Registry();
  entries: Entry[] = [];

  constructor(private ocr: OcrEngine | null) {}

  add(file: InputFile) {
    const handler = handlerFor(file, this.ocr);
    this.entries.push({ file, handler, error: handler ? undefined : "unsupported" });
  }

  /** Reads all documents, then collects from all of them. */
  async analyze(progress?: (done: number, total: number, name: string) => void) {
    const live = this.entries.filter(e => e.handler);
    let done = 0;
    for (const e of live) {
      progress?.(done, live.length, e.file.name);
      try { await e.handler!.load(); }
      catch (err) { e.error = String((err as Error)?.message ?? err); e.handler = null; }
      progress?.(++done, live.length, e.file.name);
    }
    for (const e of this.entries) {
      if (!e.handler) continue;
      const schoolish = looksSchoolish(e.handler.allText());
      try { e.handler.collect({ registry: this.registry, file: e.file.name, schoolish }); }
      catch (err) { e.error = String((err as Error)?.message ?? err); e.handler = null; }
    }
    finishCollecting(this.registry);
  }

  /** Writes all copies with the registry as it stands; again after every change by the user. */
  async render(withPreview = true): Promise<Entry[]> {
    for (const e of this.entries) {
      if (!e.handler) continue;
      try { e.result = await e.handler.render(this.registry, withPreview); }
      catch (err) { e.error = String((err as Error)?.message ?? err); e.result = undefined; }
    }
    return this.entries;
  }
}
