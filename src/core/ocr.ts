// Reading text from pictures. The engine is passed in, so the browser and the command line
// can each set it up their own way; both use Tesseract, which runs on this computer.

export interface OcrWord { text: string; x0: number; y0: number; x1: number; y1: number; confidence: number }
export interface OcrLine { words: OcrWord[] }

export interface OcrEngine {
  /** Recognises the text of a PNG image. Coordinates are pixels of that image. */
  recognize(png: Uint8Array): Promise<OcrLine[]>;
}

/** Turns Tesseract's result into lines of words. */
export function linesFromTesseract(data: any): OcrLine[] {
  const lines: OcrLine[] = [];
  for (const block of data?.blocks ?? []) for (const para of block.paragraphs ?? []) for (const line of para.lines ?? []) {
    const words: OcrWord[] = (line.words ?? [])
      .filter((w: any) => w.text?.trim())
      .map((w: any) => ({ text: w.text.trim(), x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, confidence: w.confidence }));
    if (words.length) lines.push({ words });
  }
  return lines;
}
