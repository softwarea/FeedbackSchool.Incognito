// Plain text, CSV and exports of timetable programs.

import { collectProse, collectTable, type CollectContext } from "../collect";
import { type DocHandler, type DocResult, outputName } from "../documents";
import { decodeText, encodeText, type TextEncoding } from "../encoding";
import type { Registry } from "../registry";

export class TextDocument implements DocHandler {
  private text = "";
  private encoding: TextEncoding = "utf-8";
  constructor(private name: string, private bytes: Uint8Array, private mime = "text/plain") {}

  allText() { return this.text; }

  async load() {
    ({ text: this.text, encoding: this.encoding } = decodeText(this.bytes));
  }

  collect(ctx: CollectContext) {
    const delimiter = detectDelimiter(this.text);
    if (delimiter) collectTable(parseDelimited(this.text, delimiter), ctx);
    else collectProse(this.text, ctx);
  }

  async render(registry: Registry): Promise<DocResult> {
    const { text, hits } = registry.replace(this.text);
    return {
      name: this.name, outputName: outputName(this.name, registry), bytes: encodeText(text, this.encoding), mime: this.mime,
      hits, preview: { kind: "text", original: this.text, copy: text, originalHits: hits }, warnings: [],
    };
  }
}

/** A delimiter that splits most lines into the same number of fields, or none. */
export function detectDelimiter(text: string): string | null {
  const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 50);
  if (lines.length < 2) return null;
  for (const d of [";", "\t", ",", "|"]) {
    const counts = lines.map(l => parseLine(l, d).length);
    const common = mode(counts);
    if (common >= 2 && counts.filter(c => c === common).length >= lines.length * 0.8) return d;
  }
  return null;
}

export function parseDelimited(text: string, d: string): string[][] {
  return text.split(/\r?\n/).filter(l => l.length).map(l => parseLine(l, d));
}

function parseLine(line: string, d: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === "\"" && line[i + 1] === "\"") { cur += "\""; i++; }
      else if (c === "\"") quoted = false;
      else cur += c;
    } else if (c === "\"") quoted = true;
    else if (c === d) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function mode(xs: number[]) {
  const m = new Map<number, number>();
  xs.forEach(x => m.set(x, (m.get(x) ?? 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
}
