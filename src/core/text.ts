// Small helpers for working with words in any script.

export const LETTER = "\\p{L}\\p{M}";
export const WORD_CHAR = `[${LETTER}\\p{N}]`;
export const BEFORE = `(?<![${LETTER}\\p{N}])`;
export const AFTER = `(?![${LETTER}\\p{N}])`;

const TRANSLIT: Record<string, string> = {
  ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue", ß: "ss", ç: "c", Ç: "C", ş: "s", Ş: "S", ğ: "g", Ğ: "G", ı: "i",
  İ: "I", ł: "l", Ł: "L", ø: "o", Ø: "O", æ: "ae", Æ: "Ae", œ: "oe", Œ: "Oe", đ: "d", Đ: "D",
};

/** Spellings a name takes when someone cannot type its letters: Müller, Mueller, Muller. */
export function spellings(word: string): string[] {
  const out = new Set<string>([word]);
  out.add(transliterate(word));
  out.add(stripAccents(word));
  out.add(word.normalize("NFD"));
  if (/[ÄÖÜ]/.test(word) && word === word.toUpperCase())
    out.add(word.replace(/Ä/g, "AE").replace(/Ö/g, "OE").replace(/Ü/g, "UE"));
  return [...out].filter(s => s.length > 0);
}

/** The form a name is compared in: no accents, lower case. */
export function fold(s: string): string {
  return transliterate(s.trim()).toLowerCase().replace(/\s+/g, " ");
}

/** Müller to Mueller, Koç to Koc. */
export function transliterate(s: string): string {
  return [...s].map(c => TRANSLIT[c] ?? c).join("").normalize("NFD").replace(/\p{M}/gu, "");
}

/** Müller to Muller. */
export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[ßłŁıİøØđĐ]/g, c => (TRANSLIT[c] ?? c).slice(0, 1));
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const isCapitalized = (w: string) => /^\p{Lu}[\p{Ll}\p{M}'’-]+$/u.test(w) && !/[-'’]$/.test(w);
export const isUpper = (w: string) => /^\p{Lu}+$/u.test(w);

export function capitalize(w: string): string {
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** Splits a cell into its words, keeping letters, digits and the joins inside names. */
export function words(s: string): string[] {
  return s.match(new RegExp(`[${LETTER}\\p{N}][${LETTER}\\p{N}'’.-]*`, "gu"))?.map(w => w.replace(/[.'’-]+$/, "")) ?? [];
}

/** Keeps the shape of a number (spaces, slashes, length) and drops its digits. */
export function blankDigits(s: string): string {
  return s.replace(/\d/g, "0");
}
