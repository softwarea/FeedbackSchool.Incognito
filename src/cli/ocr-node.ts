// Tesseract for the command line, with the language data from the installed packages.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createWorker } from "tesseract.js";
import { linesFromTesseract, type OcrEngine } from "../core/ocr";

const require = createRequire(import.meta.url);

export async function nodeOcr(langs: string[]): Promise<OcrEngine & { stop(): Promise<void> }> {
  // Tesseract reads its language data from a folder; it is copied there from the installed packages.
  const cache = join(tmpdir(), "incognito-tessdata");
  mkdirSync(cache, { recursive: true });
  for (const code of langs) {
    const target = join(cache, `${code}.traineddata`);
    if (!existsSync(target))
      writeFileSync(target, gunzipSync(readFileSync(require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`))));
  }
  const worker = await createWorker(langs, 1, { cachePath: cache, cacheMethod: "readOnly", langPath: cache, gzip: false } as any);
  return {
    async recognize(png) {
      const { data } = await worker.recognize(Buffer.from(png), {}, { blocks: true } as any);
      return linesFromTesseract(data);
    },
    stop: () => worker.terminate().then(() => undefined),
  };
}
