// Tesseract in the browser, entirely from what the page carries: worker, engine and language
// data come from the loader, nothing is fetched.

import { createWorker } from "tesseract.js";
import { linesFromTesseract, type OcrEngine } from "../core/ocr";

interface Assets { worker: string; langs: Record<string, Uint8Array> }

export async function webOcr(): Promise<OcrEngine> {
  const assets = (globalThis as any).__incognitoAssets as Assets;
  const codes = Object.keys(assets.langs);
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  // Started on first use: a session with only Word and Excel files never needs it.
  const ready = async () => worker ??= await createWorker(
    codes.map(code => ({ code, data: assets.langs[code] })) as any, 1,
    { workerPath: assets.worker, workerBlobURL: false, cacheMethod: "none", gzip: true } as any);
  return {
    async recognize(png) {
      const w = await ready();
      const { data } = await w.recognize(new Blob([png as BlobPart], { type: "image/png" }), {}, { blocks: true } as any);
      return linesFromTesseract(data);
    },
  };
}
