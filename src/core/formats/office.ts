// Word, Excel and PowerPoint (Office Open XML) and their OpenDocument cousins. All of them
// are ZIP archives of XML; text is replaced inside the XML, everything else stays byte for byte.

import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { collectProse, collectTable, type CollectContext } from "../collect";
import { type DocHandler, type DocResult, outputName, replaceInSegments } from "../documents";
import { decodeXmlEntities, encodeXml, encodeXmlAttr } from "../encoding";
import type { Hit, Registry } from "../registry";

type Kind = "docx" | "xlsx" | "pptx" | "odf";

interface ParagraphRule { para: RegExp; text: RegExp }

const RULES: Record<Kind, ParagraphRule> = {
  docx: { para: /<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/g, text: /(<w:(?:t|delText|instrText)\b[^>]*>)([\s\S]*?)(<\/w:(?:t|delText|instrText)>)/g },
  xlsx: { para: /<(?:si|is)\b[^>]*>[\s\S]*?<\/(?:si|is)>/g, text: /(<t\b[^>]*>)([\s\S]*?)(<\/t>)/g },
  pptx: { para: /<a:p\b[^>]*?(?:\/>|>[\s\S]*?<\/a:p>)/g, text: /(<a:t\b[^>]*>)([\s\S]*?)(<\/a:t>)/g },
  odf: { para: /<text:(?:p|h)\b[^>]*?(?:\/>|>[\s\S]*?<\/text:(?:p|h)>)/g, text: /(>)([^<]+)(<)/g },
};

const MIME: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export class OfficeDocument implements DocHandler {
  private files: Record<string, Uint8Array> = {};
  private kind: Kind;
  private text = "";

  constructor(private name: string, private bytes: Uint8Array, private ext: string) {
    this.kind = ext === "docx" || ext === "docm" ? "docx" : ext === "xlsx" || ext === "xlsm" ? "xlsx"
      : ext === "pptx" ? "pptx" : "odf";
  }

  allText() { return this.text; }

  private textParts(): string[] {
    const names = Object.keys(this.files);
    switch (this.kind) {
      case "docx": return names.filter(n => /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments\w*)\.xml$/.test(n));
      case "xlsx": return names.filter(n => /^xl\/(sharedStrings|worksheets\/sheet\d+|comments\d*|threadedComments\/[^/]+)\.xml$/.test(n));
      case "pptx": return names.filter(n => /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+|comments\/[^/]+)\.xml$/.test(n));
      default: return names.filter(n => /(^|\/)(content|styles)\.xml$/.test(n));
    }
  }

  async load() {
    this.files = unzipSync(this.bytes);
    const texts: string[] = [];
    for (const part of this.textParts()) {
      const xml = strFromU8(this.files[part]);
      texts.push(...paragraphs(xml, RULES[this.kind]));
    }
    this.text = texts.join("\n");
  }

  collect(ctx: CollectContext) {
    for (const table of this.tables()) collectTable(table, ctx);
    collectProse(this.text, ctx);
    for (const meta of this.metadataValues()) collectProse(meta, ctx);
  }

  private tables(): string[][][] {
    const result: string[][][] = [];
    if (this.kind === "docx") {
      const xml = strFromU8(this.files["word/document.xml"] ?? new Uint8Array());
      for (const t of xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? [])
        result.push((t.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) ?? []).map(r =>
          (r.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map(c => paragraphs(c, RULES.docx).join("\n"))));
    } else if (this.kind === "xlsx") {
      const shared = (strFromU8(this.files["xl/sharedStrings.xml"] ?? new Uint8Array()).match(RULES.xlsx.para) ?? [])
        .map(si => paragraphs(si, RULES.xlsx).join(""));
      for (const part of Object.keys(this.files).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))) {
        const xml = strFromU8(this.files[part]);
        const rows: string[][] = [];
        for (const row of xml.match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
          const cells: string[] = [];
          for (const c of row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
            const ref = c.match(/\br="([A-Z]+)\d+"/)?.[1] ?? "";
            const col = ref ? colIndex(ref) : cells.length;
            const type = c.match(/\bt="(\w+)"/)?.[1];
            const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1];
            let value = "";
            if (type === "s" && v !== undefined) value = shared[Number(v)] ?? "";
            else if (type === "inlineStr") value = paragraphs(c, RULES.xlsx).join("");
            else if (v !== undefined) value = decodeXmlEntities(v);
            cells[col] = value;
          }
          rows.push(Array.from(cells, x => x ?? ""));
        }
        result.push(rows);
      }
    } else if (this.kind === "odf") {
      const xml = strFromU8(this.files["content.xml"] ?? new Uint8Array());
      for (const t of xml.match(/<table:table\b[\s\S]*?<\/table:table>/g) ?? [])
        result.push((t.match(/<table:table-row\b[\s\S]*?<\/table:table-row>/g) ?? []).map(r =>
          (r.match(/<table:table-cell\b[^>]*?(?:\/>|>[\s\S]*?<\/table:table-cell>)/g) ?? []).map(c => paragraphs(c, RULES.odf).join("\n"))));
    }
    return result;
  }

  private metadataValues(): string[] {
    const out: string[] = [];
    for (const part of ["docProps/core.xml", "docProps/app.xml", "meta.xml"]) {
      const f = this.files[part];
      if (!f) continue;
      for (const m of strFromU8(f).matchAll(/<([\w:]+)[^>]*>([^<]+)<\/\1>/g)) out.push(decodeXmlEntities(m[2]));
    }
    return out;
  }

  async render(registry: Registry): Promise<DocResult> {
    const hits: Hit[] = [];
    const out: Zippable = {};
    const parts = new Set(this.textParts());
    const before: string[] = [], after: string[] = [];
    for (const [path, data] of Object.entries(this.files)) {
      if (!path.endsWith(".xml") && !path.endsWith(".rels")) { out[path] = [data, { level: 0 }]; continue; }
      let xml = strFromU8(data);
      if (parts.has(path)) {
        const r = replaceParagraphs(xml, RULES[this.kind], registry);
        hits.push(...r.hits); before.push(...r.before); after.push(...r.after);
        xml = r.xml;
        if (this.kind === "xlsx") xml = xml.replace(/(<f\b[^>]*>)([\s\S]*?)(<\/f>)/g, (_a, o, t, c) => o + encodeXml(registry.replace(decodeXmlEntities(t)).text) + c);
      }
      xml = this.cleanMetadata(path, xml, registry);
      xml = replaceAuthors(xml, registry).replace(/(<author>)([^<]*)(<\/author>)/g, (_a, o, v, c) => {
        const r = registry.replace(decodeXmlEntities(v));
        return o + encodeXml(r.hits.length ? r.text : "Autor") + c;
      });
      if (this.kind === "xlsx" && path === "xl/workbook.xml") {
        xml = xml.replace(/(<sheet\b[^>]*\bname=")([^"]*)(")/g, (_a, o, n, c) => o + encodeXmlAttr(registry.replace(decodeXmlEntities(n)).text) + c);
        xml = xml.replace(/(<definedName\b[^>]*>)([\s\S]*?)(<\/definedName>)/g, (_a, o, t, c) => o + encodeXml(registry.replace(decodeXmlEntities(t)).text) + c);
      }
      xml = xml.replace(/(Target="mailto:)([^"]*)(")/g, (_a, o, t, c) => o + encodeXmlAttr(registry.replace(decodeURIComponent(t)).text) + c);
      out[path] = [strToU8(xml), { level: path === "mimetype" ? 0 : 6 }];
    }
    // OpenDocument wants its mimetype first and uncompressed.
    const ordered: Zippable = {};
    if (out["mimetype"]) ordered["mimetype"] = out["mimetype"];
    for (const k of Object.keys(out)) if (k !== "mimetype") ordered[k] = out[k];
    const original = before.join("\n"), copy = after.join("\n");
    return {
      name: this.name, outputName: outputName(this.name, registry), bytes: zipSync(ordered),
      mime: MIME[this.kind] ?? "application/octet-stream", hits,
      preview: { kind: "text", original, copy, originalHits: registry.find(original) }, warnings: [],
    };
  }

  /** Author and company in the file's properties say who wrote it. They go. */
  private cleanMetadata(path: string, xml: string, registry: Registry): string {
    if (path === "docProps/core.xml" || path === "meta.xml") {
      xml = xml.replace(/(<(dc:creator|cp:lastModifiedBy|meta:initial-creator|meta:printed-by)\b[^>]*>)[\s\S]*?(<\/\2>)/g, "$1$3");
      xml = xml.replace(/(<(dc:title|dc:subject|dc:description|cp:keywords|cp:category|meta:keyword)\b[^>]*>)([\s\S]*?)(<\/\2>)/g,
        (_a, o, _t, v, c) => o + encodeXml(registry.replace(decodeXmlEntities(v)).text) + c);
    }
    if (path === "docProps/app.xml")
      xml = xml.replace(/(<(Company|Manager)>)[\s\S]*?(<\/\2>)/g, "$1$3");
    if (path === "docProps/custom.xml")
      xml = xml.replace(/(<vt:lpwstr>)([\s\S]*?)(<\/vt:lpwstr>)/g, (_a, o, v, c) => o + encodeXml(registry.replace(decodeXmlEntities(v)).text) + c);
    return xml;
  }
}

/** Texts of all paragraphs in a part, one string per paragraph. */
function paragraphs(xml: string, rule: ParagraphRule): string[] {
  return (xml.match(rule.para) ?? []).map(p => [...p.matchAll(rule.text)].map(m => decodeXmlEntities(m[2])).join(""));
}

function replaceParagraphs(xml: string, rule: ParagraphRule, registry: Registry) {
  const hits: Hit[] = [], before: string[] = [], after: string[] = [];
  const result = xml.replace(rule.para, para => {
    const pieces = [...para.matchAll(rule.text)];
    if (pieces.length === 0) return para;
    const texts = pieces.map(m => decodeXmlEntities(m[2]));
    const r = replaceInSegments(texts, registry);
    before.push(texts.join("")); after.push(r.segments.join(""));
    if (r.hits.length === 0) return para;
    hits.push(...r.hits);
    let i = 0;
    return para.replace(rule.text, (_all, open: string, _t: string, close: string) => {
      const t = r.segments[i++];
      const o = open.startsWith("<w:t") && !open.includes("xml:space") ? open.replace(/^<w:t\b/, "<w:t xml:space=\"preserve\"") : open;
      return o + encodeXml(t) + close;
    });
  });
  return { xml: result, hits, before, after };
}

/** Names of people who commented or tracked changes. */
function replaceAuthors(xml: string, registry: Registry): string {
  return xml.replace(/\b(w:author|w:initials|author|authorId|displayName|initials|userId|name)="([^"]*)"/g, (all, attr: string, value: string) => {
    if (attr === "name" && !/<(p:cmAuthor|person)\b/.test(xml)) return all;
    if (attr === "authorId" || attr === "userId") return `${attr}="${encodeXmlAttr(registry.replace(decodeXmlEntities(value)).text)}"`;
    const r = registry.replace(decodeXmlEntities(value));
    return `${attr}="${encodeXmlAttr(r.hits.length ? r.text : attr.includes("initials") ? "A" : "Autor")}"`;
  });
}

function colIndex(ref: string): number {
  let n = 0;
  for (const c of ref) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}
