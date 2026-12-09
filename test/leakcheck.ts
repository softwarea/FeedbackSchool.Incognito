// Reads every copy back (pictures through OCR) and looks for anything that should be gone.
//   node dist/leakcheck.mjs <copies folder> <expect.json>
// expect.json: { "gone": ["Müller", "MÜL", ...], "kept": ["Deutsch", "5a", ...] }

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { handlerFor } from "../src/core/engine";
import { nodeOcr } from "../src/cli/ocr-node";
import * as mupdf from "mupdf";

await Promise.resolve();
const [folder, expectFile] = process.argv.slice(2);
const expect = JSON.parse(readFileSync(expectFile, "utf8")) as { gone: string[]; kept: string[] };
const ocr = await nodeOcr(["deu", "eng"]);
let leaks = 0;
const keptSeen = new Map<string, number>();

for (const name of readdirSync(folder).sort()) {
  const bytes = new Uint8Array(readFileSync(join(folder, name)));
  const h = handlerFor({ name, bytes }, ocr);
  if (!h) continue;
  await h.load();
  let text = name + "\n" + h.allText();
  if (/\.(docx|xlsx|pptx|odt|ods)$/.test(name)) {
    for (const [p, d] of Object.entries(unzipSync(bytes))) if (/\.(xml|rels)$/.test(p)) text += "\n" + strFromU8(d).replace(/<[^>]+>/g, " ");
  }
  // Everything inside a PDF, decompressed, so text hidden under a picture would show up too.
  let raw = "";
  if (/\.pdf$/.test(name)) raw = new TextDecoder("latin1").decode(new mupdf.PDFDocument(bytes).saveToBuffer("decompress").asUint8Array());
  const found: string[] = [];
  for (const g of expect.gone) {
    const isKey = /^\p{Lu}{2,4}$/u.test(g);
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${g.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, isKey ? "u" : "iu");
    const exact = new RegExp(re.source, "u");
    if (re.test(text) || re.test(text.normalize("NFD")) || exact.test(raw)) found.push(g);
  }
  for (const k of expect.kept) if (new RegExp(`(?<![\\p{L}\\p{N}])${k}(?![\\p{L}\\p{N}])`, "u").test(text)) keptSeen.set(k, (keptSeen.get(k) ?? 0) + 1);
  leaks += found.length;
  console.log(`${found.length ? "LEAK" : "ok  "}  ${name}${found.length ? "  " + found.join(", ") : ""}`);
}
await ocr.stop();
const missing = expect.kept.filter(k => !keptSeen.has(k));
console.log(`\n${leaks} leaks. Kept words never seen: ${missing.join(", ") || "none"}`);
