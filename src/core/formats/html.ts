// Web pages and exports in HTML. Text and attribute values are replaced, the markup stays.

import { collectProse, collectTable, type CollectContext } from "../collect";
import { type DocHandler, type DocResult, outputName } from "../documents";
import { decodeText, decodeXmlEntities, encodeText, encodeXml, type TextEncoding } from "../encoding";
import type { Hit, Registry } from "../registry";

const ATTRS = /\s(title|alt|href|content|value|placeholder|aria-label|data-[\w-]+)\s*=\s*("([^"]*)"|'([^']*)')/gi;

export class HtmlDocument implements DocHandler {
  private html = "";
  private encoding: TextEncoding = "utf-8";
  constructor(private name: string, private bytes: Uint8Array) {}

  allText() { return htmlToText(this.html); }

  async load() {
    ({ text: this.html, encoding: this.encoding } = decodeText(this.bytes));
  }

  collect(ctx: CollectContext) {
    for (const table of tables(this.html)) collectTable(table, ctx);
    collectProse(htmlToText(this.html), ctx);
  }

  async render(registry: Registry): Promise<DocResult> {
    const hits: Hit[] = [];
    const parts = this.html.split(/(<[^>]*>)/);
    let inScript = false;
    const out = parts.map(part => {
      if (part.startsWith("<")) {
        const tag = (part.match(/^<(\/?[\w-]+)/)?.[1] ?? "").toLowerCase();
        if (tag === "script" || tag === "style") inScript = true;
        if (tag === "/script" || tag === "/style") inScript = false;
        return part.replace(ATTRS, (all, attr, _q, dq, sq) => {
          const raw = dq ?? sq ?? "";
          const r = registry.replace(decodeXmlEntities(raw));
          if (r.hits.length === 0) return all;
          hits.push(...r.hits);
          return ` ${attr}="${encodeXml(r.text).replace(/"/g, "&quot;")}"`;
        });
      }
      if (inScript || !part.trim()) return part;
      const r = registry.replace(decodeXmlEntities(part));
      if (r.hits.length === 0) return part;
      hits.push(...r.hits);
      return encodeXml(r.text);
    });
    const html = out.join("");
    const original = htmlToText(this.html), copy = htmlToText(html);
    return {
      name: this.name, outputName: outputName(this.name, registry), bytes: encodeText(html, this.encoding), mime: "text/html",
      hits, preview: { kind: "text", original, copy, originalHits: registry.find(original) }, warnings: [],
    };
  }
}

/** Readable text of a page: one line per row or block, cells separated by tabs. */
export function htmlToText(html: string): string {
  return decodeXmlEntities(html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(td|th)>/gi, "\t")
    .replace(/<\/(tr|p|div|h\d|li|table|title)>/gi, "\n")
    .replace(/<[^>]*>/g, ""))
    .replace(/[ \t]*\n[ \t\n]*/g, "\n").trim();
}

/** Rows of every table, innermost tables flattened into their cell. */
function tables(html: string): string[][][] {
  const flat = html.replace(/<\/?(tbody|thead|tfoot)[^>]*>/gi, "");
  const result: string[][][] = [];
  for (const t of flat.split(/<table[^>]*>/i).slice(1)) {
    const rows = t.split(/<tr[^>]*>/i).slice(1).map(r =>
      r.split(/<t[dh][^>]*>/i).slice(1).map(c => htmlToText(c.replace(/<\/table>[\s\S]*/i, ""))));
    if (rows.length) result.push(rows);
  }
  return result;
}
