// Everything found in all documents, with what it becomes. One registry serves all
// documents of a run, so a person gets the same invented name in every file.

import {
  FEMALE_GIVEN_NAMES, MALE_GIVEN_NAMES, NOT_A_KEY, NOT_A_NAME, PSEUDO_FEMALE, PSEUDO_MALE, PSEUDO_SURNAMES, SUBJECT_CODES,
} from "./lexicon";
import { AFTER, BEFORE, blankDigits, escapeRegex, fold, spellings, stripAccents } from "./text";

export type Category = "names" | "keys" | "emails" | "phones" | "iban" | "addresses" | "birthdates" | "school" | "custom";
export const CATEGORIES: Category[] = ["names", "keys", "emails", "phones", "iban", "addresses", "birthdates", "school", "custom"];
export type Mode = "invented" | "generic";
export type Role = "teacher" | "student" | "person";

export interface Person {
  id: number;
  firsts: Set<string>;
  lasts: Set<string>;
  keys: Set<string>;
  emails: Set<string>;
  role: Role;
  /** Set by the user: leave this person as it is. */
  keep?: boolean;
  /** Set by the user: the replacement they want instead of the invented one. */
  override?: string;
  pseudo?: { first: string; last: string; key: string; email: string; label: string };
}

export interface Term {
  id: string;
  category: Category;
  original: string;
  replacement: string;
  keep?: boolean;
}

export interface Hit {
  start: number;
  end: number;
  original: string;
  replacement: string;
  /** "p12" for a person, the term id otherwise. */
  ref: string;
  category: Category;
  /** Found as a near miss of a known key in text read from a picture. */
  fuzzy?: boolean;
}

export interface Settings {
  mode: Mode;
  categories: Record<Category, boolean>;
  /** Domain used for invented addresses. */
  domain: string;
  placeName: string;
}

/**
 * Ready-made choices of what to replace. "feedbackschool" is for setting up a school in
 * FeedbackSchool: names and private details go, the initials and e-mail addresses of the staff stay,
 * so the timetable still links teachers to classes and accounts can be prepared.
 */
export type Preset = "all" | "feedbackschool";
export const PRESETS: Record<Preset, Record<Category, boolean>> = {
  all: { names: true, keys: true, emails: true, phones: true, iban: true, addresses: true, birthdates: true, school: true, custom: true },
  feedbackschool: { names: true, keys: false, emails: false, phones: true, iban: true, addresses: true, birthdates: true, school: false, custom: true },
};

/** The preset the categories match, or null for an own choice. */
export function presetOf(categories: Record<Category, boolean>): Preset | null {
  return (Object.keys(PRESETS) as Preset[]).find(p => CATEGORIES.every(c => PRESETS[p][c] === categories[c])) ?? null;
}

export const defaultSettings = (): Settings => ({
  mode: "invented",
  categories: Object.fromEntries(CATEGORIES.map(c => [c, true])) as Record<Category, boolean>,
  domain: "schule.example",
  placeName: "Musterstadt",
});

interface Rule { pattern: string; replacement: string; ref: string; category: Category }

const EMAIL_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;

export class Registry {
  persons: Person[] = [];
  terms = new Map<string, Term>();
  /** Words to consider; shown to the user under "please check". */
  doubts = new Map<string, { word: string; context: string; file: string }>();
  settings: Settings = defaultSettings();
  private nextId = 1;
  private matcher: RegExp | null = null;
  private rules: Rule[] = [];

  // ---- collecting -------------------------------------------------------------------------------

  /** Adds what is known about one person and joins it with what was known before. */
  /** Keys read from pictures: how often each was seen, and whether any other source confirmed it. */
  private scanKeys = new Map<string, { seen: Set<string>; confirmed: boolean }>();
  /** The full text of each reading of a scanned page, to count how often a key occurs in it. */
  scanTexts = new Map<string, string>();

  addPerson(p: { first?: string; last?: string; key?: string; email?: string; role?: Role; fromScan?: string }): Person | null {
    const nfc = (s?: string) => s?.normalize("NFC").replace(/\s+/g, " ").trim() || undefined;
    const first = nfc(p.first), last = nfc(p.last), key = nfc(p.key), email = nfc(p.email)?.toLowerCase();
    if (key) {
      const s = this.scanKeys.get(key) ?? { seen: new Set<string>(), confirmed: false };
      if (p.fromScan) s.seen.add(p.fromScan); else s.confirmed = true;
      this.scanKeys.set(key, s);
    }
    if (!last && !key && !email && !first) return null;
    const matches = this.persons.filter(x =>
      (key && x.keys.has(key)) ||
      (email && x.emails.has(email)) ||
      (last && first && [...x.lasts].some(l => fold(l) === fold(last)) && [...x.firsts].some(f => fold(f) === fold(first))) ||
      (last && !first && !key && !email && x.lasts.size > 0 && [...x.lasts].some(l => fold(l) === fold(last)) && this.uniqueLast(last)) ||
      (!last && first && !key && !email && [...x.firsts].some(f => fold(f) === fold(first)) && this.uniqueFirst(first)));
    let person: Person;
    if (matches.length === 0) {
      person = { id: this.nextId++, firsts: new Set(), lasts: new Set(), keys: new Set(), emails: new Set(), role: "person" };
      this.persons.push(person);
    } else {
      person = matches[0];
      for (const other of matches.slice(1)) this.merge(person, other);
    }
    if (first) person.firsts.add(first);
    if (last) person.lasts.add(last);
    if (key) person.keys.add(key);
    if (email) person.emails.add(email);
    if (p.role && p.role !== "person" && person.role === "person") person.role = p.role;
    this.matcher = null;
    return person;
  }

  /**
   * Keys that only a picture produced are often misreadings. One letter away from a confirmed key
   * ("WER" for WEB, "YI" for YIL) they join that person; others need to appear at least twice in
   * one reading of a page, so a speck of dust read as "SRL" does not turn into a teacher.
   */
  settleScanKeys() {
    const count = (k: string, tag: string) => [...(this.scanTexts.get(tag) ?? "").matchAll(new RegExp(`${BEFORE}${escapeRegex(k)}${AFTER}`, "gu"))].length;
    const most = (k: string) => Math.max(0, ...[...(this.scanKeys.get(k)?.seen ?? [])].map(t => count(k, t)));
    const solid = (k: string) => { const s = this.scanKeys.get(k); return !s || s.confirmed || most(k) >= 2; };
    for (const p of [...this.persons]) {
      if (p.firsts.size || p.lasts.size || p.emails.size || p.keys.size !== 1) continue;
      const key = [...p.keys][0];
      const info = this.scanKeys.get(key);
      if (!info || info.confirmed) continue;
      const near = this.persons.filter(x => x !== p && [...x.keys].some(k => k.length >= 3 && solid(k) && editDistance(fold(key).toUpperCase(), fold(k).toUpperCase()) === 1));
      if (near.length === 1) this.merge(near[0], p);
      else if (most(key) < 2) this.persons = this.persons.filter(x => x !== p);
    }
    this.matcher = null;
  }

  /**
   * Joins fragments with a fuller person once everything is collected: a lone first name ("Anna",
   * seen before Anna Müller was known) or a lone last name goes to the one person who carries it.
   */
  mergeFragments() {
    const bare = (x: Person) => x.keys.size === 0 && x.emails.size === 0;
    for (const frag of [...this.persons]) {
      if (!bare(frag) || !this.persons.includes(frag)) continue;
      const onlyFirst = frag.lasts.size === 0 && frag.firsts.size > 0;
      const onlyLast = frag.firsts.size === 0 && frag.lasts.size > 0;
      if (!onlyFirst && !onlyLast) continue;
      const names = onlyFirst ? [...frag.firsts] : [...frag.lasts];
      const owners = this.persons.filter(x => x !== frag &&
        names.some(n => [...(onlyFirst ? x.firsts : x.lasts)].some(v => fold(v) === fold(n))));
      if (owners.length === 1) this.merge(owners[0], frag);
    }
    this.matcher = null;
  }

  private merge(into: Person, from: Person) {
    from.firsts.forEach(v => into.firsts.add(v));
    from.lasts.forEach(v => into.lasts.add(v));
    from.keys.forEach(v => into.keys.add(v));
    from.emails.forEach(v => into.emails.add(v));
    if (into.role === "person") into.role = from.role;
    this.persons = this.persons.filter(x => x !== from);
  }

  private uniqueLast(last: string) {
    return this.persons.filter(x => [...x.lasts].some(l => fold(l) === fold(last))).length === 1;
  }
  private uniqueFirst(first: string) {
    return this.persons.filter(x => [...x.firsts].some(f => fold(f) === fold(first))).length === 1;
  }

  /** Links an e-mail address to the person it names (anna.mueller@ to Anna Müller) or adds one. */
  addEmail(email: string, role?: Role) {
    const lower = email.toLowerCase();
    if (this.persons.some(p => p.emails.has(lower))) return;
    const local = lower.split("@")[0];
    const parts = local.split(/[._-]+/).filter(Boolean);
    const owner = this.persons.find(p =>
      [...p.lasts].some(l => parts.some(x => x === fold(l).replace(/[^a-z]/g, "") || x === fold(l).replace(/\s/g, ""))) &&
      ([...p.firsts].length === 0 || [...p.firsts].some(f => parts.some(x => x === fold(f) || x === fold(f)[0]))));
    if (owner) { owner.emails.add(lower); this.matcher = null; return; }
    if (isFunctionAddress(local)) {
      this.addTerm("emails", email, "", undefined);
      return;
    }
    if (parts.length >= 2 && parts.every(x => /^[a-zà-ÿ]+$/.test(x)))
      this.addPerson({ first: cap(parts[0]), last: cap(parts[parts.length - 1]), email: lower, role });
    else this.addPerson({ email: lower, role });
  }

  addTerm(category: Category, original: string, replacement: string, id?: string): Term {
    const key = id ?? `${category}:${original}`;
    const existing = this.terms.get(key);
    if (existing) return existing;
    const term: Term = { id: key, category, original, replacement };
    this.terms.set(key, term);
    this.matcher = null;
    return term;
  }

  addDoubt(word: string, context: string, file: string) {
    if (!this.doubts.has(word)) this.doubts.set(word, { word, context, file });
  }

  /** Addresses seen while collecting; linked to people once all names are known. */
  pendingEmails: { email: string; role?: Role }[] = [];
  /** E-mail domains seen, each gets an invented one. */
  domains = new Map<string, string>();

  // ---- inventing --------------------------------------------------------------------------------

  /** Gives every person their replacement. Stable: a second call keeps what was given. */
  assignPseudonyms() {
    const used = new Set<string>();
    const usedFirst = new Set(this.persons.filter(p => p.pseudo).map(p => p.pseudo!.first));
    const realWords = new Set<string>();
    for (const p of this.persons) {
      p.lasts.forEach(l => realWords.add(fold(l)));
      p.firsts.forEach(f => realWords.add(fold(f)));
      p.keys.forEach(k => realWords.add(k.toUpperCase()));
      if (p.pseudo) { used.add(fold(p.pseudo.last)); used.add(p.pseudo.key); }
    }
    let counters: Record<Role, number> = { teacher: 0, student: 0, person: 0 };
    let f = 0, m = 0, s = 0;
    const sorted = [...this.persons].sort((a, b) => a.id - b.id);
    for (const p of sorted) {
      counters[p.role]++;
      if (p.pseudo) continue;
      const gender = genderOf(p);
      let first = "";
      if (gender === "f" || (gender === "?" && (f + m) % 2 === 0)) { first = pick(PSEUDO_FEMALE, f++, realWords, usedFirst); }
      else { first = pick(PSEUDO_MALE, m++, realWords, usedFirst); }
      usedFirst.add(first);
      let last = "";
      for (let i = 0; i < PSEUDO_SURNAMES.length * 2; i++) {
        const cand = PSEUDO_SURNAMES[(s++) % PSEUDO_SURNAMES.length] + (i >= PSEUDO_SURNAMES.length ? "-Lindt" : "");
        if (!used.has(fold(cand)) && !realWords.has(fold(cand))) { last = cand; break; }
      }
      used.add(fold(last));
      const key = inventKey(last, used, realWords);
      used.add(key);
      p.pseudo = { first, last, key, email: "", label: "" };
    }
    // Generic labels are numbered in the order people were found, per role.
    counters = { teacher: 0, student: 0, person: 0 };
    for (const p of sorted) {
      const n = ++counters[p.role];
      p.pseudo!.label = `${ROLE_LABEL[p.role]} ${n}`;
      p.pseudo!.email = "";
      (p.pseudo as any).generic = { n, prefix: ROLE_KEY[p.role] };
    }
    this.matcher = null;
  }

  /** What a person is called in the copy, under the current mode. */
  replacementFor(p: Person): { first: string; last: string; full: string; key: string; email: string } {
    const ps = p.pseudo!;
    const domain = this.settings.domain;
    if (p.override) {
      const parts = p.override.trim().split(/\s+/);
      const last = parts.length > 1 ? parts.slice(1).join(" ") : parts[0];
      const first = parts.length > 1 ? parts[0] : parts[0];
      return { first, last, full: p.override.trim(), key: ps.key, email: `${fold(p.override).replace(/[^a-z0-9]+/g, ".")}@${domain}` };
    }
    if (this.settings.mode === "generic") {
      const g = (ps as any).generic as { n: number; prefix: string };
      const label = ps.label;
      return { first: label, last: label, full: label, key: `${g.prefix}${String(g.n).padStart(2, "0")}`, email: `${label.toLowerCase().replace(/\s+/g, "")}@${domain}` };
    }
    return {
      first: ps.first, last: ps.last, full: `${ps.first} ${ps.last}`, key: ps.key,
      email: `${fold(ps.first)}.${fold(ps.last).replace(/\s+/g, "-")}@${domain}`,
    };
  }

  // ---- replacing --------------------------------------------------------------------------------

  private compile() {
    const rules: Rule[] = [];
    const on = this.settings.categories;
    for (const p of this.persons) {
      if (p.keep || !p.pseudo) continue;
      const r = this.replacementFor(p);
      const ref = `p${p.id}`;
      const add = (pattern: string, replacement: string, category: Category) => {
        if (pattern.length < 2 || !on[category]) return;
        rules.push({ pattern, replacement, ref, category });
      };
      for (const key of p.keys) for (const K of spellings(key)) add(K, r.key, "keys");
      const allKeys = new Set(this.persons.flatMap(x => [...x.keys].flatMap(spellings)));
      const firsts = [...p.firsts], lasts = [...p.lasts];
      for (const last of lasts) {
        for (const L of spellings(last)) {
          for (const first of firsts) for (const F of spellings(first)) {
            add(`${F} ${L}`, r.full, "names");
            add(`${L}, ${F}`, this.settings.mode === "generic" ? r.full : `${r.last}, ${r.first}`, "names");
            add(`${L} ${F}`, this.settings.mode === "generic" ? r.full : `${r.last} ${r.first}`, "names");
            add(`${F.charAt(0)}. ${L}`, this.settings.mode === "generic" ? r.full : `${r.first.charAt(0)}. ${r.last}`, "names");
            add(`${F.toUpperCase()} ${L.toUpperCase()}`, r.full.toUpperCase(), "names");
          }
          if (!allKeys.has(L)) add(L, r.last, "names");
          if (!allKeys.has(L.toUpperCase())) add(L.toUpperCase(), r.last.toUpperCase(), "names");
          if (L.length >= 4) add(L.toLowerCase(), fold(r.last).replace(/\s+/g, "-"), "names");
        }
      }
      for (const first of firsts) {
        if (first.length < 3) continue;
        const shared = this.persons.filter(x => x !== p && [...x.firsts].some(f => fold(f) === fold(first)));
        if (shared.length > 0) continue;
        for (const F of spellings(first)) {
          add(F, r.first, "names");
          if (!allKeys.has(F.toUpperCase())) add(F.toUpperCase(), r.first.toUpperCase(), "names");
        }
      }
      for (const email of p.emails) add(email, r.email, "emails");
    }
    for (const t of this.terms.values()) {
      if (t.keep || !on[t.category] || t.original.length < 2) continue;
      if (t.category === "emails") {
        const [local, domain] = t.original.split("@");
        rules.push({ pattern: t.original, replacement: `${local}@${this.domainFor(domain)}`, ref: t.id, category: "emails" });
        continue;
      }
      rules.push({ pattern: t.original, replacement: t.replacement, ref: t.id, category: t.category });
    }
    // Longest first, so "Anna Müller" wins over "Müller".
    const unique = new Map<string, Rule>();
    for (const r of rules) if (!unique.has(r.pattern)) unique.set(r.pattern, r);
    this.rules = [...unique.values()].sort((a, b) => b.pattern.length - a.pattern.length);
    this.matcher = this.rules.length
      ? new RegExp(`${BEFORE}(?:${this.rules.map(r => `(${escapeRegex(r.pattern)})`).join("|")})${AFTER}`, "gu")
      : /(?!)/gu;
  }

  domainFor(domain: string): string {
    const d = domain.toLowerCase();
    if (!this.domains.has(d)) {
      const n = this.domains.size;
      this.domains.set(d, n === 0 ? this.settings.domain : this.settings.domain.replace(/^([^.]+)/, `$1${n + 1}`));
    }
    return this.domains.get(d)!;
  }

  /** Finds everything to replace in a text. Hits do not overlap and are in order. */
  /**
   * Text read from a picture: also catches keys the OCR misread by one letter ("WER" or "WeR" for
   * WEB, "Yili" for YIL). Lower-case readings count only right before a room ("vil Raum 103").
   */
  findInScan(text: string): Hit[] {
    const hits = this.find(text);
    if (!this.settings.categories.keys) return hits;
    const keys = this.persons.filter(p => !p.keep && p.pseudo).flatMap(p => [...p.keys].filter(k => k.length >= 3).map(k => ({ k: fold(k), p })));
    if (keys.length === 0) return hits;
    for (const m of text.matchAll(/(?<![\p{L}\p{N}])(\p{L}{2,4})(?![\p{L}\p{N}])/gu)) {
      const w = m[1], s = m.index!, e = s + w.length;
      if (hits.some(h => h.start < e && h.end > s)) continue;
      if (SUBJECT_CODES.has(w.toUpperCase()) || NOT_A_KEY.has(w.toUpperCase()) || NOT_A_NAME.has(w)) continue;
      if (/(?:Raum|Rm\.?|R\.|Room)\s+$/u.test(text.slice(0, s))) continue;
      const beforeRoom = /^\s+(?:Raum|Rm\b|R\.|Room|Halle)/u.test(text.slice(e));
      if (!/\p{Lu}/u.test(w[0]) && !beforeRoom) continue;
      if (!/^\p{Lu}+$/u.test(w) && !beforeRoom && w.length > 3) continue;
      const near = keys.filter(x => editDistance(fold(w).toUpperCase(), x.k.toUpperCase()) === 1);
      const owners = new Set(near.map(x => x.p));
      if (owners.size !== 1) continue;
      const p = [...owners][0];
      hits.push({ start: s, end: e, original: w, replacement: this.replacementFor(p).key, ref: `p${p.id}`, category: "keys", fuzzy: true });
    }
    return hits.sort((a, b) => a.start - b.start);
  }

  find(text: string): Hit[] {
    if (!this.matcher) this.compile();
    const hits: Hit[] = [];
    const on = this.settings.categories;
    const re = this.matcher!;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const idx = m.slice(1).findIndex(g => g !== undefined);
      const rule = this.rules[idx];
      hits.push({ start: m.index, end: m.index + m[0].length, original: m[0], replacement: rule.replacement, ref: rule.ref, category: rule.category });
    }
    // E-mail addresses not yet known: replaced too, at least their domain.
    if (on.emails) for (const em of text.matchAll(EMAIL_RE)) {
      const s = em.index!, e = s + em[0].length;
      if (hits.some(h => h.start < e && h.end > s)) continue;
      const [local, domain] = em[0].split("@");
      const keepLocal = isFunctionAddress(local.toLowerCase());
      hits.push({ start: s, end: e, original: em[0], replacement: `${keepLocal ? local : "kontakt"}@${this.domainFor(domain)}`, ref: `email:${em[0]}`, category: "emails" });
    }
    for (const pattern of PATTERNS) {
      if (!on[pattern.category]) continue;
      for (const x of text.matchAll(pattern.re)) {
        const group = x.indices?.slice(1).find(Boolean);
        const [s, e] = group ?? [x.index!, x.index! + x[0].length];
        if (hits.some(h => h.start < e && h.end > s)) continue;
        const original = text.slice(s, e);
        hits.push({ start: s, end: e, original, replacement: pattern.replace(original, this.settings), ref: `${pattern.category}:${original}`, category: pattern.category });
      }
    }
    // Addresses that stay must stay whole: no name inside them is replaced either.
    if (!on.emails) {
      const kept = [...text.matchAll(EMAIL_RE)].map(em => [em.index!, em.index! + em[0].length]);
      if (kept.length) return hits.filter(h => h.category === "emails" ? false : !kept.some(([s, e]) => h.start < e && h.end > s)).sort((a, b) => a.start - b.start);
    }
    return hits.sort((a, b) => a.start - b.start);
  }

  /**
   * Addresses that stay although names are replaced, and that give a name away
   * ("anna.mueller@…"). Shown to the user, who decides whether that is acceptable.
   */
  revealingEmails(): string[] {
    const on = this.settings.categories;
    if (on.emails || !on.names) return [];
    const out = new Set<string>();
    for (const p of this.persons) {
      if (p.keep) continue;
      const parts = [...p.firsts, ...p.lasts].flatMap(spellings).map(n => fold(n).toLowerCase()).filter(n => n.length >= 3);
      for (const email of p.emails) {
        const local = fold(email.split("@")[0]).toLowerCase();
        if (parts.some(n => local.split(/[._-]+/).includes(n) || (n.length >= 4 && local.includes(n)))) out.add(email);
      }
    }
    return [...out].sort();
  }

  /** Replaces in one text and says what was replaced. */
  replace(text: string): { text: string; hits: Hit[] } {
    const hits = this.find(text);
    if (hits.length === 0) return { text, hits };
    let out = "", pos = 0;
    for (const h of hits) { out += text.slice(pos, h.start) + h.replacement; pos = h.end; }
    return { text: out + text.slice(pos), hits };
  }

  invalidate() { this.matcher = null; }
}

// ---- patterns that need no list ----------------------------------------------------------------

interface Pattern { category: Category; re: RegExp; replace: (s: string, settings: Settings) => string }

const PATTERNS: Pattern[] = [
  { // Phone and fax numbers after a word that says so, or written with a country code.
    category: "phones",
    re: /(?:Tel(?:efon)?\.?|Fon|Fax|Mobil|Handy|Phone|Tel\.-Nr\.|Rufnummer|Telefonnummer|T\.|F\.|M\.)\s*:?\s*(\+?\(?\d[\d\s/().–-]{5,}\d)|(\+\d{2,3}[\s/().-]*\d[\d\s/().-]{6,}\d)/gdu,
    replace: s => blankDigits(s),
  },
  {
    category: "iban",
    re: /\b([A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?)\b/gdu,
    replace: s => s.slice(0, 2) + blankDigits(s.slice(2)).replace(/[A-Z]/g, "0"),
  },
  { // Street with house number.
    category: "addresses",
    re: /([\p{Lu}][\p{L}.-]*(?:straße|strasse|str\.|weg|allee|platz|gasse|ring|damm|chaussee|ufer|steig|pfad|stieg|kamp|wall)\s+\d{1,4}\s?[a-z]?)(?![\p{L}\p{N}])/gdu,
    replace: () => "Musterstraße 1",
  },
  { // Postcode with town.
    category: "addresses",
    re: /(?<![\p{L}\p{N}:.,])(\d{5}\s+\p{Lu}[\p{Ll}-]{2,}(?:\s(?:am|an der|im|bei|in|ob der)\s\p{Lu}[\p{Ll}-]+)?)(?![\p{L}\p{N}])/gdu,
    replace: (_s, st) => `00000 ${st.placeName}`,
  },
  {
    category: "birthdates",
    re: /(?:geb\.|geboren(?: am)?|Geburtsdatum|Geb\.-Datum|Geburtstag|DOB|born)\s*:?\s*(\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}|\d{4}-\d{2}-\d{2})/gdu,
    replace: s => s.includes("-") ? "2000-01-01" : "01.01.2000",
  },
];

// ---- small helpers -----------------------------------------------------------------------------

const ROLE_LABEL: Record<Role, string> = { teacher: "Lehrkraft", student: "Schüler", person: "Person" };
const ROLE_KEY: Record<Role, string> = { teacher: "L", student: "S", person: "P" };

export function setRoleLabels(labels: Record<Role, string>, keys?: Record<Role, string>) {
  Object.assign(ROLE_LABEL, labels);
  if (keys) Object.assign(ROLE_KEY, keys);
}

function isFunctionAddress(local: string) {
  return /^(info|kontakt|contact|sekretariat|secretariat|verwaltung|schulleitung|office|post|poststelle|mail|noreply|no-reply|webmaster|admin|service|buero|büro|schule|direktion|rektorat|vertretung|hausmeister)\d*$/.test(local);
}

function cap(w: string) { return w.charAt(0).toUpperCase() + w.slice(1); }

function genderOf(p: Person): "f" | "m" | "?" {
  for (const f of p.firsts) {
    if (FEMALE_GIVEN_NAMES.has(f)) return "f";
    if (MALE_GIVEN_NAMES.has(f)) return "m";
  }
  return "?";
}

function pick(list: string[], n: number, avoid: Set<string>, used: Set<string>): string {
  for (let i = 0; i < list.length; i++) {
    const cand = list[(n + i) % list.length];
    if (!avoid.has(fold(cand)) && !used.has(cand)) return cand;
  }
  for (let i = 0; i < list.length; i++) {
    const cand = list[(n + i) % list.length];
    if (!avoid.has(fold(cand))) return cand;
  }
  return list[n % list.length];
}

function inventKey(last: string, used: Set<string>, avoid: Set<string>): string {
  const letters = stripAccents(last).toUpperCase().replace(/[^A-Z]/g, "");
  const tries = [letters.slice(0, 3)];
  for (let i = 3; i < letters.length; i++) tries.push(letters.slice(0, 2) + letters[i]);
  for (let i = 0; i < 26; i++) tries.push(letters.slice(0, 2) + String.fromCharCode(65 + i));
  return tries.find(k => k.length === 3 && !used.has(k) && !avoid.has(k) && !SUBJECT_CODES.has(k)) ?? letters.slice(0, 3);
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}
