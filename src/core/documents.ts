// What every kind of document offers: read what it says, then write a copy.

import type { CollectContext } from "./collect";
import type { Hit, Registry } from "./registry";

export interface PagePreview { original: Uint8Array; copy: Uint8Array; width: number; height: number }

export type Preview =
  | { kind: "text"; original: string; copy: string; originalHits: Hit[] }
  | { kind: "pages"; pages: PagePreview[] }
  | { kind: "none" };

export interface DocResult {
  name: string;
  outputName: string;
  bytes: Uint8Array;
  mime: string;
  hits: Hit[];
  preview: Preview;
  warnings: string[];
}

export interface DocHandler {
  /** Reads the document. Called once. */
  load(): Promise<void>;
  /** Fills the registry from what was read. */
  collect(ctx: CollectContext): void;
  /** Writes the copy with the registry as it is now. Can be called again after changes. */
  render(registry: Registry, withPreview: boolean): Promise<DocResult>;
  /** Everything the document says, for deciding whether it is about lessons. */
  allText(): string;
}

/** Text spread over pieces (Word runs, PDF characters): replace across the joins, keep the pieces. */
export function replaceInSegments(segments: string[], registry: Registry, editable?: boolean[]): { segments: string[]; hits: Hit[] } {
  const joined = segments.join("");
  const found = registry.find(joined);
  if (found.length === 0) return { segments, hits: [] };
  const starts: number[] = [];
  let pos = 0;
  for (const s of segments) { starts.push(pos); pos += s.length; }
  const out = [...segments];
  const hits: Hit[] = [];
  // Work from the end so earlier offsets stay valid.
  for (const h of [...found].reverse()) {
    const first = segIndex(starts, h.start), last = segIndex(starts, h.end - 1);
    if (editable && !editable.slice(first, last + 1).every(Boolean)) continue;
    for (let i = last; i >= first; i--) {
      const s0 = starts[i], seg = out[i] ?? "";
      const from = Math.max(0, h.start - s0), to = Math.min(segments[i].length, h.end - s0);
      out[i] = seg.slice(0, from) + (i === first ? h.replacement : "") + seg.slice(to);
    }
    hits.push(h);
  }
  return { segments: out, hits: hits.reverse() };
}

function segIndex(starts: number[], offset: number): number {
  let i = starts.length - 1;
  while (i > 0 && starts[i] > offset) i--;
  return i;
}

export function baseName(name: string): { stem: string; ext: string } {
  const i = name.lastIndexOf(".");
  return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: "" };
}

export function outputName(name: string, registry: Registry): string {
  const { stem, ext } = baseName(name);
  return `${registry.replace(stem).text}_incognito${ext}`;
}
