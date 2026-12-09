// Finding people, keys and the school in what a document says. Nothing is replaced here;
// this only fills the registry, so that every document is replaced with the full picture.

import {
  EMAIL_HEADERS, FEMALE_GIVEN_NAMES, FIRST_NAME_HEADERS, KEY_HEADERS, LAST_NAME_HEADERS, MALE_GIVEN_NAMES, NAME_HEADERS,
  NOT_A_KEY, NOT_A_NAME, SCHOOL_FILLER, SCHOOL_TYPES, SIGN_OFF, STUDENT_CONTEXT, SUBJECT_CODES, TEACHER_CONTEXT, TITLE_WORDS,
} from "./lexicon";
import type { Registry, Role } from "./registry";
import { escapeRegex, isCapitalized, words } from "./text";

export interface CollectContext {
  registry: Registry;
  file: string;
  /** The document reads like a timetable or a staff list: capital short words there are keys. */
  schoolish: boolean;
  /** Text read from a picture, naming that one reading ("file:page:pass"): keys found only there need confirmation (see Registry.settleScanKeys). */
  fromScan?: string;
}

const isGivenName = (w: string) => FEMALE_GIVEN_NAMES.has(w) || MALE_GIVEN_NAMES.has(w);
const KEY_SHAPE = /^[\p{Lu}]{2,4}$/u;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const DAY_WORDS = /\b(Mo|Di|Mi|Do|Fr|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Monday|Tuesday|Wednesday|Thursday|Friday|Pazartesi|Salı|Çarşamba|Perşembe|Cuma)\b/g;

export function isKeyCandidate(w: string): boolean {
  return KEY_SHAPE.test(w) && !SUBJECT_CODES.has(w) && !NOT_A_KEY.has(w);
}

/** Says whether a document is about lessons and staff, judged by days and subject codes in it. */
export function looksSchoolish(text: string): boolean {
  const days = new Set((text.match(DAY_WORDS) ?? []).map(d => d.slice(0, 2)));
  const subjects = new Set(words(text).filter(w => SUBJECT_CODES.has(w)));
  const keyHeader = /k(ü|ue)rzel|lehrkraft|lehrer|kollegium|stundenplan|unterricht/i.test(text);
  return days.size >= 3 || subjects.size >= 4 || (keyHeader && subjects.size >= 2);
}

// ---- tables ------------------------------------------------------------------------------------

type ColumnRole = "name" | "first" | "last" | "key" | "email";

/** Reads a table: a header row tells which column holds what. */
export function collectTable(rows: string[][], ctx: CollectContext) {
  const clean = rows.map(r => r.map(c => (c ?? "").replace(/\s+/g, " ").trim()));
  let headerIndex = -1;
  let roles: (ColumnRole | null)[] = [];
  for (let i = 0; i < Math.min(clean.length, 8) && headerIndex < 0; i++) {
    const r = clean[i].map(roleOfHeader);
    if (r.some(x => x === "name" || x === "first" || x === "last" || x === "key")) { headerIndex = i; roles = r; }
  }
  const headerText = headerIndex >= 0 ? clean[headerIndex].join(" ") : "";
  const role: Role = TEACHER_CONTEXT.test(headerText) || roles.includes("key") ? "teacher"
    : STUDENT_CONTEXT.test(headerText) ? "student" : "person";

  for (let i = 0; i < clean.length; i++) {
    const row = clean[i];
    if (i > headerIndex && headerIndex >= 0) {
      let first = "", last = "", key = "", email = "";
      roles.forEach((r, c) => {
        const v = row[c] ?? "";
        if (!v) return;
        if (r === "first") first = v;
        else if (r === "last") last = v;
        else if (r === "key" && /^[\p{L}]{1,6}$/u.test(v) && !SUBJECT_CODES.has(v)) key = v;
        else if (r === "email") email = v.match(EMAIL)?.[0] ?? "";
        else if (r === "name") {
          const n = parseName(v);
          if (n) { first ||= n.first ?? ""; last ||= n.last; }
        }
      });
      if (first || last || key) ctx.registry.addPerson({ first: first || undefined, last: last || undefined, key: key || undefined, email: email || undefined, role, fromScan: ctx.fromScan });
      else if (email) ctx.registry.pendingEmails.push({ email, role });
    }
    for (const cell of row) collectCell(cell, ctx, role);
  }
}

function roleOfHeader(h: string): ColumnRole | null {
  const t = h.replace(/[:*]/g, "").trim();
  if (!t) return null;
  if (EMAIL_HEADERS.some(r => r.test(t))) return "email";
  if (FIRST_NAME_HEADERS.some(r => r.test(t))) return "first";
  if (LAST_NAME_HEADERS.some(r => r.test(t))) return "last";
  if (KEY_HEADERS.some(r => r.test(t))) return "key";
  if (NAME_HEADERS.some(r => r.test(t))) return "name";
  return null;
}

/** A cell of any table: keys by their shape when the document is about lessons. */
function collectCell(cell: string, ctx: CollectContext, role: Role) {
  if (!cell) return;
  if (ctx.schoolish) collectKeys(cell, ctx);
  collectProse(cell, ctx, role);
}

/** Before a room ("NEU Raum 201", "NEU / 102", "NEU 103") even a word like NEU is a key. */
const BEFORE_ROOM = /(?<![\p{L}])(\p{Lu}{2,4})(?=[ \t]*(?:\/[ \t]*)?(?:Raum[ \t]+)?(?:\d{2,4}[a-z]?|[A-Z]{1,3}\d{1,3}|Halle|Aula|Mensa|Sporthalle|Turnhalle|Ku|Mu|Bib)(?![\p{L}]))/gu;

export function collectKeys(text: string, ctx: CollectContext) {
  // Cells come first, the whole page last: keep the longest, which contains the others.
  if (ctx.fromScan && text.length > (ctx.registry.scanTexts.get(ctx.fromScan)?.length ?? 0)) ctx.registry.scanTexts.set(ctx.fromScan, text);
  // What follows "Raum" is a room ("Raum NW1", read as "NWI" from a scan), never a person.
  const rooms = new Set([...text.matchAll(/\b(?:Raum|Rm\.?|R\.|Room|Salle|Aula)\s+(\p{L}{1,4})(?![\p{L}\p{N}])/gu)].map(m => m[1]));
  for (const w of text.split(/[^\p{L}]+/u)) if (isKeyCandidate(w) && !rooms.has(w)) ctx.registry.addPerson({ key: w, role: "teacher", fromScan: ctx.fromScan });
  for (const m of text.matchAll(BEFORE_ROOM)) {
    const w = m[1];
    if (!SUBJECT_CODES.has(w) && !/^(MO|DI|MI|DO|FR|SA|SO|NR|STD|KW|UHR|AB|BIS|PC|NW)$/.test(w)) ctx.registry.addPerson({ key: w, role: "teacher", fromScan: ctx.fromScan });
  }
}

/** "Müller, Anna", "Anna Müller", "Dr. Anna Müller", "Frau Müller", "Müller". */
export function parseName(v: string): { first?: string; last: string } | null {
  let s = v.replace(/\(.*?\)/g, " ").replace(/\s+/g, " ").trim();
  if (!s || /\d|@/.test(s)) return null;
  for (const t of TITLE_WORDS) if (s.startsWith(t + " ")) s = s.slice(t.length + 1).trim();
  if (s.includes(",")) {
    const [last, first] = s.split(",").map(x => x.trim());
    if (last && isNameLike(last)) return { last, first: first && isNameLike(first) ? first : undefined };
    return null;
  }
  const parts = s.split(" ").filter(Boolean);
  if (parts.length === 0 || parts.length > 4 || !parts.every(isNameLike)) return null;
  if (parts.length === 1) return NOT_A_NAME.has(parts[0]) ? null : { last: parts[0] };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

const PARTICLES = new Set(["von", "van", "de", "der", "den", "da", "di", "del", "zu", "ter", "el", "al", "bin", "ibn"]);
function isNameLike(w: string) {
  if (/^\p{Lu}{2,4}$/u.test(w)) return false;
  return w.split(" ").every(x => PARTICLES.has(x) || /^\p{Lu}[\p{L}\p{M}'’.-]*$/u.test(x)) && !NOT_A_NAME.has(w);
}

// ---- running text ------------------------------------------------------------------------------

const TITLE_RE = new RegExp(
  `(?:^|[^\\p{L}])(?:${TITLE_WORDS.map(t => escapeRegex(t)).sort((a, b) => b.length - a.length).join("|")})(?:[ \\t]+(?:${TITLE_WORDS.map(t => escapeRegex(t)).join("|")}))*[ \\t]+((?:(?:von|van|de|zu)[ \\t]+)?\\p{Lu}[\\p{L}\\p{M}'’-]+(?:[ \\t]+\\p{Lu}[\\p{L}\\p{M}'’-]+)?)`, "gu");
const NAME_WITH_KEY = /(\p{Lu}[\p{L}\p{M}'’-]+(?:[ \t]+\p{Lu}[\p{L}\p{M}'’-]+)?)[ \t]*\((\p{Lu}{2,4})\)/gu;
const NAME_WITH_EMAIL = /(\p{Lu}[\p{L}\p{M}'’-]+[ \t]+\p{Lu}[\p{L}\p{M}'’-]+)[ \t]*[(<:,–-]?[ \t]*([\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,})/gu;

export function collectProse(text: string, ctx: CollectContext, role: Role = "person") {
  const reg = ctx.registry;
  const teacherish = role === "teacher" || TEACHER_CONTEXT.test(text) ? "teacher" : role;

  for (const m of text.matchAll(NAME_WITH_KEY)) {
    const n = parseName(m[1]);
    const key = m[2];
    if (n && !SUBJECT_CODES.has(key) && !NOT_A_KEY.has(key)) reg.addPerson({ ...n, key, role: "teacher", fromScan: ctx.fromScan });
  }
  for (const m of text.matchAll(NAME_WITH_EMAIL)) {
    const n = parseName(m[1]);
    if (n && n.first) reg.addPerson({ ...n, email: m[2], role: teacherish });
  }
  for (const m of text.matchAll(TITLE_RE)) {
    const ws = m[1].split(/\s+/);
    if (ws.length === 2 && (isGivenName(ws[0]) || !NOT_A_NAME.has(ws[1])) && !NOT_A_NAME.has(ws[1]) && isGivenName(ws[0]))
      reg.addPerson({ first: ws[0], last: ws[1], role: teacherish });
    else if (!NOT_A_NAME.has(ws[0]) && !isGivenName(ws[0])) reg.addPerson({ last: ws[0], role: teacherish });
    else if (isGivenName(ws[0]) && ws.length === 1) reg.addPerson({ first: ws[0], role: teacherish });
  }
  // A known given name followed by a capitalised word that is no school word.
  const tokens = [...text.matchAll(/\p{Lu}[\p{L}\p{M}'’-]*/gu)];
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i], b = tokens[i + 1];
    const between = text.slice(a.index! + a[0].length, b.index!);
    if (!/^ {1,2}$/.test(between) || !isGivenName(a[0])) continue;
    const last = b[0].replace(/[-'’]+$/, "");
    if (NOT_A_NAME.has(last) || isGivenName(last) && !isCapitalized(last) || last.length < 2 || SUBJECT_CODES.has(last)) continue;
    if (/^\p{Lu}+$/u.test(last) && last.length <= 4) continue;
    reg.addPerson({ first: a[0], last, role: teacherish });
  }
  // The line after a closing greeting is the sender.
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    if (!SIGN_OFF.test(lines[i].trim())) continue;
    const next = lines.slice(i + 1).find(l => l.trim());
    const ws = next?.trim().split(/\s+/) ?? [];
    if (ws.length >= 2 && ws.length <= 3 && ws.every(w => /^\p{Lu}[\p{L}\p{M}'’-]+$/u.test(w)) && !ws.some(w => NOT_A_NAME.has(w)))
      reg.addPerson({ first: ws.slice(0, -1).join(" "), last: ws[ws.length - 1] });
  }
  for (const m of text.matchAll(EMAIL)) reg.pendingEmails.push({ email: m[0], role: teacherish === "person" ? undefined : teacherish });
  collectSchool(text, ctx);
  // Capital short words that might be a person's key, when the text is no timetable.
  if (!ctx.schoolish) for (const w of text.split(/[^\p{L}]+/u))
    if (w.length === 3 && isKeyCandidate(w) && !reg.persons.some(p => p.keys.has(w))) reg.addDoubt(w, snippet(text, w), ctx.file);
}

function snippet(text: string, word: string) {
  const i = text.indexOf(word);
  return text.slice(Math.max(0, i - 40), i + word.length + 40).replace(/\s+/g, " ").trim();
}

// ---- the school --------------------------------------------------------------------------------

const TYPE_ALT = SCHOOL_TYPES.map(escapeRegex).join("|");
const SCHOOL_RE = new RegExp(`(?<![\\p{L}])(${TYPE_ALT})[ \\t]+((?:(?:am|an der|an den|im|in der|zu|zum|zur|auf der|bei|von|vom|der|des|St\\.|Sankt|Am|An der|Im|Zum|Zur|Auf der)[ \\t]+)*\\p{Lu}[\\p{L}\\p{M}.-]*[\\p{L}\\p{M}](?:[ \\t]+(?:\\p{Lu}[\\p{L}\\p{M}-]*[\\p{L}\\p{M}]|am|an der|im|und|zu|von))*)`, "gu");
const NAME_SCHOOL_RE = new RegExp(`(?<![\\p{L}])(\\p{Lu}[\\p{L}\\p{M}.]+(?:-\\p{Lu}[\\p{L}\\p{M}.]+)*)-(${TYPE_ALT})(?![\\p{L}])`, "gu");

export function collectSchool(text: string, ctx: CollectContext) {
  const reg = ctx.registry;
  const place = reg.settings.placeName;
  for (const m of text.matchAll(SCHOOL_RE)) {
    const type = m[1];
    const nameWords = m[2].split(/\s+/);
    // Stop at the first word that is clearly no longer part of the name.
    const kept: string[] = [];
    for (const w of nameWords) {
      if (NOT_A_NAME.has(w) || SUBJECT_CODES.has(w) || /^\d/.test(w)) break;
      kept.push(w);
    }
    while (kept.length && SCHOOL_FILLER.has(kept[kept.length - 1])) kept.pop();
    if (kept.length === 0) continue;
    if (type === "Schule" && !/^(am|an|im|zu|zum|zur|auf|bei|Am|An|Im|Zum|Zur|Auf)$/.test(kept[0])) continue;
    const name = kept.join(" ");
    reg.addTerm("school", `${type} ${name}`, `${type} ${place}`);
    for (const w of kept) if (!SCHOOL_FILLER.has(w) && w.length >= 4) reg.addTerm("school", w, place);
  }
  for (const m of text.matchAll(NAME_SCHOOL_RE)) {
    const name = m[1];
    if (NOT_A_NAME.has(name) || isGivenName(name)) continue;
    reg.addTerm("school", name, place);
  }
}

/** After all documents: links addresses to people and replaces the school's domain wherever it stands. */
export function finishCollecting(reg: Registry) {
  for (const { email, role } of reg.pendingEmails) reg.addEmail(email, role);
  for (const { email } of reg.pendingEmails) {
    const domain = email.split("@")[1];
    if (domain && !/^(gmail|googlemail|gmx|web|yahoo|outlook|hotmail|icloud|t-online|freenet|posteo|mailbox|aol|live|me)\./i.test(domain))
      reg.addTerm("school", domain, reg.domainFor(domain));
  }
  reg.pendingEmails = [];
  // Words of the domain that name the school ("lindenhof" in lindenhof-schule.example).
  for (const t of [...reg.terms.values()]) if (t.category === "school" && t.original.includes(".")) {
    for (const part of t.original.split(/[.-]/)) {
      if (part.length < 5 || /^(schule|school|gymnasium|example|online|portal)$/i.test(part)) continue;
      const known = [...reg.terms.values()].some(x => x.category === "school" && x.original.toLowerCase() === part.toLowerCase());
      if (known) reg.addTerm("school", part, reg.settings.placeName.toLowerCase());
    }
  }
  reg.settleScanKeys();
  reg.mergeFragments();
  reg.assignPseudonyms();
  // A question is only worth asking about a word nothing replaces yet.
  for (const word of [...reg.doubts.keys()]) {
    const hits = reg.find(word);
    if (hits.some(h => h.start === 0 && h.end === word.length)) reg.doubts.delete(word);
  }
}
