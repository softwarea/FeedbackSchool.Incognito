// The page: documents in, copies out, everything between visible and changeable.
// Plain DOM, no framework: the whole page is drawn again from the state after every change.

import "./boot";
import { zipSync } from "fflate";
import icons from "virtual:icons";
import { type Entry, Incognito, SUPPORTED } from "../core/engine";
import type { Category, Hit, Person, Preset, Settings, Term } from "../core/registry";
import { CATEGORIES, defaultSettings, PRESETS, presetOf, setRoleLabels } from "../core/registry";
import { lang, languages, setLang, t, type Lang } from "./i18n";
import { webOcr } from "./ocr-web";

declare const __VERSION__: string;
declare const __SOURCE_URL__: string;

type Phase = "start" | "reading" | "result";

const state = {
  phase: "start" as Phase,
  inc: null as Incognito | null,
  active: 0,
  progress: { done: 0, total: 0, name: "" },
  busy: false,
  scope: "doc" as "doc" | "all",
  editing: null as string | null,
  adding: false,
  online: navigator.onLine,
  urls: [] as string[],
  /** What to replace, chosen before the first file and kept for the whole run. */
  settings: defaultSettings() as Settings,
  /** The large side-by-side view: zoom in percent of the pane width, or null when closed. */
  zoom: null as number | null,
  sync: true,
};

const ocr = await webOcr();
const root = document.getElementById("app")!;

// ---- helpers ----------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const icon = (name: string, cls = "") => `<span class="ms ${cls}" aria-hidden="true">${icons[name] ?? ""}</span>`;

function fileIcon(name: string) {
  const ext = name.split(".").pop()!.toLowerCase();
  if (/^(docx|docm|odt)$/.test(ext)) return icon("description", "ic-word");
  if (/^(xlsx|xlsm|ods|csv|tsv)$/.test(ext)) return icon("table_view", "ic-excel");
  if (/^(pptx|odp)$/.test(ext)) return icon("slideshow", "ic-ppt");
  if (ext === "pdf") return icon("picture_as_pdf", "ic-pdf");
  if (/^(png|jpe?g|gif|bmp|tiff?|webp)$/.test(ext)) return icon("image", "ic-image");
  return icon("article", "ic-text");
}

function applyRoleLabels() {
  setRoleLabels(
    { teacher: t("roleTeacher"), student: t("roleStudent"), person: t("rolePerson") },
    lang() === "de" ? { teacher: "L", student: "S", person: "P" } : { teacher: "T", student: "S", person: "P" });
}

function revokeUrls() { state.urls.forEach(u => URL.revokeObjectURL(u)); state.urls = []; }
function pngUrl(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
  state.urls.push(url);
  return url;
}

function download(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---- running ----------------------------------------------------------------------------------

async function addFiles(files: File[]) {
  const usable = files.filter(f => f.size > 0);
  if (usable.length === 0) return;
  // New documents join the run: everything is read again, so a name from the new file
  // reaches the old ones too. Changes made so far are kept where the person is still there.
  const previous = state.inc;
  const inc = new Incognito(ocr);
  inc.registry.settings = state.settings;
  for (const e of previous?.entries ?? []) inc.add(e.file);
  for (const f of usable) inc.add({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  state.inc = inc;
  state.phase = "reading";
  state.progress = { done: 0, total: inc.entries.length, name: "" };
  draw();
  await inc.analyze((done, total, name) => { state.progress = { done, total, name }; drawProgress(); });
  if (previous) carryChoices(previous, inc);
  await rerender();
  state.active = Math.min(state.active, inc.entries.length - 1);
  if (!previous) state.active = 0;
  state.phase = "result";
  draw();
}

/** Keeps what the user decided (left as is, own replacement, own words) across a fresh read. */
function carryChoices(from: Incognito, to: Incognito) {
  for (const p of from.registry.persons) {
    if (!p.keep && !p.override) continue;
    const twin = to.registry.persons.find(q => [...p.keys].some(k => q.keys.has(k)) || [...p.emails].some(e => q.emails.has(e))
      || [...p.lasts].some(l => q.lasts.has(l)));
    if (twin) { twin.keep = p.keep; twin.override = p.override; }
  }
  for (const term of from.registry.terms.values()) {
    if (term.category === "custom") to.registry.addTerm("custom", term.original, term.replacement, term.id);
    const twin = to.registry.terms.get(term.id);
    if (twin) { twin.keep = term.keep; twin.replacement = term.replacement; }
  }
  (to.registry as any).matcher = null;
}

async function rerender() {
  if (!state.inc) return;
  state.busy = true;
  applyRoleLabels();
  (state.inc.registry as any).matcher = null;
  await state.inc.render(true);
  state.busy = false;
}

async function change(fn: () => void) {
  fn();
  state.editing = null;
  state.adding = false;
  await rerender();
  draw();
}

// ---- drawing ----------------------------------------------------------------------------------

function draw() {
  revokeUrls();
  document.documentElement.lang = lang();
  document.title = t("title");
  root.innerHTML = `${header()}${state.phase === "start" ? startView() : state.phase === "reading" ? readingView() : resultView()}${footer()}`;
  document.body.classList.toggle("no-scroll", state.zoom !== null && state.phase === "result");
  linkZoomPanes();
}

function drawProgress() {
  const box = document.getElementById("progress");
  if (!box) return;
  const { done, total, name } = state.progress;
  box.querySelector(".progress-text")!.textContent = done < total ? t("readingFile", name, done + 1, total) : t("writing");
  (box.querySelector(".bar-fill") as HTMLElement).style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
}

function header() {
  const badge = state.online
    ? `<span class="badge-net online" title="${esc(t("testText"))}">${icon("wifi")}${esc(t("online"))}</span>`
    : `<span class="badge-net offline">${icon("wifi_off")}${esc(t("offline"))}</span>`;
  return `<header class="topbar">
    <div class="brand"><span class="logo" aria-hidden="true">${icons.__logo}</span><span>FeedbackSchool <span class="brand-sub">Incognito</span></span></div>
    <div class="spacer"></div>
    ${badge}
    <div class="langs">${languages.map(l => `<button type="button" class="lang ${l === lang() ? "on" : ""}" data-lang="${l}">${l.toUpperCase()}</button>`).join("")}</div>
  </header>`;
}

function footer() {
  return `<footer class="footer">
    <span>${esc(t("footer", __VERSION__))}</span>
    <a href="${esc(__SOURCE_URL__)}" target="_blank" rel="noopener noreferrer">${esc(t("source"))}</a>
    <span class="footer-right">${esc(t("trademark"))}</span>
  </footer>`;
}

function hero() {
  return `<section class="hero"><div class="hero-inner">
    <div class="hero-text"><h1>${esc(t("heroTitle"))}</h1><p class="muted">${esc(t("heroText"))}</p></div>
    <div class="test-box">${icon("wifi_off", "big")}<div><strong>${esc(t("testTitle"))}</strong> ${esc(t("testText"))}</div></div>
  </div></section>`;
}

function startView() {
  return `${hero()}<main class="wrap">
    <div class="io">
      <label class="drop" id="drop">
        <input type="file" id="file-input" multiple accept="${SUPPORTED.map(e => "." + e).join(",")}" />
        <div class="io-label">${esc(t("in"))}</div>
        ${icon("upload_file", "huge green")}
        <div class="drop-title">${esc(t("dropTitle"))}</div>
        <div class="muted">${esc(t("dropFormats"))}</div>
        <span class="btn">${esc(t("choose"))}</span>
      </label>
      <div class="io-middle">
        <div class="eye">${icon("visibility_off")}</div>
        <div class="io-middle-text">${esc(t("onlyHere"))}</div>
        ${icon("arrow_forward", "gray")}
      </div>
      <div class="out-empty">
        <div class="io-label">${esc(t("out"))}</div>
        ${icon("draft", "huge pale")}
        <div class="out-title">${esc(t("outEmpty"))}</div>
        <div class="muted small">${esc(t("outEmptyText"))}</div>
      </div>
    </div>
    ${choiceBox(false)}
    ${promises()}
  </main>`;
}

function choiceBox(compact: boolean) {
  const on = state.settings.categories;
  const preset = presetOf(on);
  const seg = (["all", "feedbackschool"] as Preset[]).map(p =>
    `<button type="button" class="${preset === p ? "on" : ""}" data-act="preset" data-preset="${p}">${esc(t(`preset_${p}` as any))}</button>`).join("");
  const switches = CATEGORIES.map(c => `<label class="sw"><input type="checkbox" data-act="cat" data-cat="${c}" ${on[c] ? "checked" : ""} /><span>${esc(t(`sw_${c}` as any))}</span></label>`).join("");
  const body = `<div class="seg wrap-seg">${seg}</div>
    <div class="muted small">${esc(t(`presetHint_${preset ?? "own"}` as any))}</div>
    <div class="switches">${switches}</div>`;
  if (compact) {
    return `<details class="card choice compact"><summary>${icon("tune", "green")}<span><strong>${esc(t("whatTitle"))}</strong><br /><span class="muted small">${esc(t(`preset_${preset ?? "own"}` as any))}</span></span></summary>${body}</details>`;
  }
  return `<div class="card choice"><div class="choice-title">${icon("tune", "green")}<strong>${esc(t("whatTitle"))}</strong></div>${body}</div>`;
}

function revealBox() {
  const list = state.inc!.registry.revealingEmails();
  if (list.length === 0) return "";
  return `<div class="alert warn">${icon("warning")}<div><strong>${esc(t("revealTitle"))}</strong> ${esc(t("revealText"))}
    <div class="small reveal-list">${list.map(esc).join(" · ")}</div></div></div>`;
}

function promises() {
  return `<div class="promises">
    <span>${icon("lock", "green")}${esc(t("promiseLocal"))}</span>
    <span>${icon("content_copy", "green")}${esc(t("promiseOriginals"))}</span>
    <span>${icon("code", "green")}${esc(t("promiseOpen"))}</span>
  </div>`;
}

function readingView() {
  const { done, total } = state.progress;
  return `${hero()}<main class="wrap"><div class="card reading" id="progress">
    <div class="eye">${icon("visibility_off")}</div>
    <div class="progress-text">${esc(t("reading"))}</div>
    <div class="bar"><div class="bar-fill" style="width:${total ? Math.round((done / total) * 100) : 0}%"></div></div>
    <div class="muted small">${esc(t("readingHint"))}</div>
  </div>${promises()}</main>`;
}

function resultView() {
  const inc = state.inc!;
  const entry = inc.entries[state.active];
  return `<nav class="tabs"><div class="tabs-inner">
      ${inc.entries.map((e, i) => tab(e, i)).join("")}
      <label class="tab add">${icon("add")}${esc(t("more"))}<input type="file" id="file-more" multiple accept="${SUPPORTED.map(e => "." + e).join(",")}" /></label>
      <span class="spacer"></span>
      <button type="button" class="btn small" data-act="save-all">${icon("download")}${esc(t("saveAll"))}</button>
    </div></nav>
    <main class="wrap wide">
      ${doubtsBox()}
      ${revealBox()}
      <div class="compare">
        ${entry ? panes(entry) : ""}
        ${sidebar(entry)}
      </div>
      <div class="verdict">
        ${icon("thumb_up", "big")}
        <div class="verdict-text"><strong>${esc(t("verdictTitle"))}</strong> ${esc(t("verdictText"))}</div>
        ${entry?.result ? `<button type="button" class="btn" data-act="save-one">${icon("download")}${esc(t("saveThis"))}</button>` : ""}
      </div>
      <p class="limits muted small">${icon("info", "gray")} ${esc(t("limits"))}</p>
      <div class="again"><button type="button" class="btn ghost small" data-act="restart">${icon("restart_alt")}${esc(t("startOver"))}</button></div>
    </main>${state.zoom !== null && entry?.result ? zoomView(entry) : ""}`;
}

function tab(e: Entry, i: number) {
  const r = e.result;
  const status = !r ? icon("error", "red")
    : r.warnings.includes("poor-scan") ? icon("warning", "amber")
      : icon("check_circle", "green");
  return `<button type="button" class="tab ${i === state.active ? "on" : ""}" data-tab="${i}">${fileIcon(e.file.name)}<span class="tab-name">${esc(e.file.name)}</span>${status}</button>`;
}

function panes(e: Entry) {
  const r = e.result;
  if (!r) {
    return `<div class="pane-error card">${icon("error", "red big")}<div>${esc(e.error === "unsupported" ? t("unsupported") : t("failed"))}</div></div>`;
  }
  const warn = r.warnings.includes("poor-scan") ? `<div class="alert warn">${icon("warning")}<div>${esc(t("poorScan"))}</div></div>` : "";
  let left = "", right = "";
  if (r.preview.kind === "text") {
    left = `<div class="doc-text">${markOriginal(r.preview.original, r.preview.originalHits)}</div>`;
    right = `<div class="doc-text">${markCopy(r.preview.copy, r.hits)}</div>`;
  } else if (r.preview.kind === "pages") {
    left = r.preview.pages.map(p => `<img class="page" alt="" src="${pngUrl(p.original)}" />`).join("");
    right = r.preview.pages.map(p => `<img class="page" alt="" src="${pngUrl(p.copy)}" />`).join("");
    if (r.preview.pages.length >= 12) right += `<div class="muted small">${esc(t("pagesShown", 12))}</div>`;
  } else {
    left = right = `<div class="muted">${esc(t("noPreview"))}</div>`;
  }
  const big = r.preview.kind === "none" ? "" : `<button type="button" class="btn ghost small zoom-open" data-act="zoom-open">${icon("zoom_in")}${esc(t("zoom"))}</button>`;
  return `<div class="pane">
      <div class="pane-label">${esc(t("original"))}${big}</div>
      <div class="card doc">${left}</div>
    </div>
    <div class="pane-arrow"><span class="circle">${icon("arrow_forward")}</span></div>
    <div class="pane">
      <div class="pane-label green">${esc(t("copy"))} · ${esc(r.outputName)}</div>
      ${warn}
      <div class="card doc copy">${right}</div>
    </div>`;
}

/** Original and copy side by side over the whole window, scrolled together, zoomable. */
function zoomView(e: Entry) {
  const r = e.result!;
  const z = state.zoom!;
  let left = "", right = "";
  if (r.preview.kind === "text") {
    left = `<div class="doc-text" style="font-size:${z / 100}rem">${markOriginal(r.preview.original, r.preview.originalHits)}</div>`;
    right = `<div class="doc-text" style="font-size:${z / 100}rem">${markCopy(r.preview.copy, r.hits)}</div>`;
  } else if (r.preview.kind === "pages") {
    left = r.preview.pages.map(p => `<img class="page" alt="" style="width:${z}%" src="${pngUrl(p.original)}" />`).join("");
    right = r.preview.pages.map(p => `<img class="page" alt="" style="width:${z}%" src="${pngUrl(p.copy)}" />`).join("");
  }
  return `<div class="zoom" role="dialog" aria-modal="true" aria-label="${esc(t("zoom"))}">
    <div class="zoom-bar">
      <strong class="zoom-name">${esc(e.file.name)}</strong>
      <span class="spacer"></span>
      <label class="sw"><input type="checkbox" data-act="zoom-sync" ${state.sync ? "checked" : ""} /><span>${esc(t("zoomSync"))}</span></label>
      <button type="button" class="icon-btn" title="${esc(t("zoomOut"))}" aria-label="${esc(t("zoomOut"))}" data-act="zoom" data-step="-25">${icon("zoom_out")}</button>
      <span class="zoom-level">${z} %</span>
      <button type="button" class="icon-btn" title="${esc(t("zoomIn"))}" aria-label="${esc(t("zoomIn"))}" data-act="zoom" data-step="25">${icon("zoom_in")}</button>
      <button type="button" class="btn ghost small" data-act="zoom" data-step="0">${esc(t("zoomFit"))}</button>
      <button type="button" class="btn small" data-act="zoom-close">${icon("close")}${esc(t("close"))}</button>
    </div>
    <div class="zoom-panes">
      <div class="zoom-col"><div class="pane-label">${esc(t("original"))}</div><div class="zoom-scroll" id="zoom-left">${left}</div></div>
      <div class="zoom-col"><div class="pane-label green">${esc(t("copy"))} · ${esc(r.outputName)}</div><div class="zoom-scroll copy" id="zoom-right">${right}</div></div>
    </div>
  </div>`;
}

/** Keeps both panes of the large view at the same spot. */
function linkZoomPanes() {
  const a = document.getElementById("zoom-left"), b = document.getElementById("zoom-right");
  if (!a || !b) return;
  let leader: HTMLElement | null = null;
  const follow = (from: HTMLElement, to: HTMLElement) => () => {
    if (!state.sync || (leader && leader !== from)) return;
    leader = from;
    const fy = from.scrollHeight - from.clientHeight, fx = from.scrollWidth - from.clientWidth;
    to.scrollTop = fy > 0 ? (from.scrollTop / fy) * (to.scrollHeight - to.clientHeight) : 0;
    to.scrollLeft = fx > 0 ? (from.scrollLeft / fx) * (to.scrollWidth - to.clientWidth) : 0;
    requestAnimationFrame(() => { leader = null; });
  };
  a.addEventListener("scroll", follow(a, b));
  b.addEventListener("scroll", follow(b, a));
}

function markOriginal(text: string, hits: Hit[]) {
  let out = "", pos = 0;
  for (const h of [...hits].sort((a, b) => a.start - b.start)) {
    if (h.start < pos) continue;
    out += esc(text.slice(pos, h.start)) + `<mark class="o">${esc(text.slice(h.start, h.end))}</mark>`;
    pos = h.end;
  }
  return out + esc(text.slice(pos));
}

function markCopy(text: string, hits: Hit[]) {
  const words = [...new Set(hits.map(h => h.replacement).filter(w => w.trim().length > 1))].sort((a, b) => b.length - a.length);
  if (words.length === 0) return esc(text);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  let out = "", pos = 0;
  for (const m of text.matchAll(re)) {
    out += esc(text.slice(pos, m.index)) + `<mark class="p">${esc(m[0])}</mark>`;
    pos = m.index! + m[0].length;
  }
  return out + esc(text.slice(pos));
}

function doubtsBox() {
  const reg = state.inc!.registry;
  // With initials kept, a doubt whether a word is an initial does not matter.
  const doubts = [...reg.doubts.values()].filter(d => state.settings.categories.keys || !/^\p{Lu}{2,4}$/u.test(d.word));
  if (doubts.length === 0) return "";
  return `<div class="doubts card">
    <div class="doubts-title">${icon("help", "amber")}${esc(t("doubtsTitle"))}</div>
    ${doubts.map(d => `<div class="doubt">
      <div class="doubt-q"><strong>${esc(t("doubtQuestion", d.word))}</strong><div class="muted small">${esc(d.file)}: „${esc(d.context)}“</div></div>
      <div class="doubt-a">
        <button type="button" class="btn small" data-act="doubt-replace" data-word="${esc(d.word)}">${esc(t("replace"))}</button>
        <button type="button" class="btn ghost small" data-act="doubt-keep" data-word="${esc(d.word)}">${esc(t("keep"))}</button>
      </div></div>`).join("")}
  </div>`;
}

function sidebar(entry: Entry | undefined) {
  const reg = state.inc!.registry;
  const refs = new Set((entry?.result?.hits ?? []).map(h => h.ref));
  const all = state.scope === "all";
  const persons = reg.persons.filter(p => p.pseudo && (all || refs.has(`p${p.id}`) || (p.keep && personInDoc(p, entry))));
  const terms = [...reg.terms.values()].filter(x => all || refs.has(x.id) || x.category === "custom");
  const mode = reg.settings.mode;
  return `<aside class="side">
    ${choiceBox(true)}
    <div class="pane-label">${esc(t("replaced"))}</div>
    <div class="seg">
      <button type="button" class="${mode === "invented" ? "on" : ""}" data-act="mode" data-mode="invented">${esc(t("modeInvented"))}</button>
      <button type="button" class="${mode === "generic" ? "on" : ""}" data-act="mode" data-mode="generic">${esc(t("modeGeneric"))}</button>
    </div>
    <div class="card list">
      ${persons.length === 0 && terms.length === 0 ? `<div class="row muted small">${esc(t("replacedNone"))}</div>` : ""}
      ${persons.map(personRow).join("")}
      ${terms.map(termRow).join("")}
      ${state.adding ? addForm() : `<button type="button" class="row add-row" data-act="add-open">${icon("add")}${esc(t("addWord"))}</button>`}
    </div>
    <label class="scope"><input type="checkbox" data-act="scope" ${all ? "checked" : ""} /> ${esc(t("replacedAll"))}</label>
    <div class="muted small">${esc(t("replacedHint"))}</div>
  </aside>`;
}

function personInDoc(p: Person, entry: Entry | undefined) {
  const text = entry?.handler?.allText() ?? "";
  return [...p.lasts, ...p.keys].some(w => text.includes(w));
}

function personOld(p: Person) {
  const names = [...p.firsts].slice(0, 1).concat([...p.lasts].slice(0, 1)).join(" ");
  return [names, [...p.keys].join(", "), names ? "" : [...p.emails][0] ?? ""].filter(Boolean).join(" · ");
}

/** What the person becomes; a part that stays (initials or address switched off) shows as it is. */
function personNew(p: Person) {
  const r = state.inc!.registry.replacementFor(p);
  const on = state.settings.categories;
  const hasName = p.firsts.size > 0 || p.lasts.size > 0;
  const name = hasName ? (on.names ? (p.firsts.size ? r.full : r.last) : personOld(p).split(" · ")[0]) : "";
  const key = p.keys.size ? (on.keys ? r.key : [...p.keys].join(", ")) : "";
  const email = !hasName && p.emails.size ? (on.emails ? r.email : [...p.emails][0]) : "";
  return [name, key, email].filter(Boolean).join(" · ");
}

function personRow(p: Person) {
  const id = `p${p.id}`;
  if (state.editing === id) return editForm(id, p.override ?? state.inc!.registry.replacementFor(p).full);
  return `<div class="row ${p.keep ? "is-kept" : ""}">
    <div class="row-main"><div class="old">${esc(personOld(p))}</div>
    <div class="new">${p.keep ? `<span class="muted">${esc(t("kept"))}</span>` : esc(personNew(p))}</div></div>
    <div class="row-acts">
      ${p.keep ? "" : `<button type="button" class="icon-btn" title="${esc(t("edit"))}" data-act="edit" data-id="${id}">${icon("edit")}</button>`}
      <button type="button" class="icon-btn" title="${esc(p.keep ? t("undoKeep") : t("keep"))}" data-act="toggle-keep" data-id="${id}">${p.keep ? icon("undo") : icon("do_not_disturb_on")}</button>
    </div></div>`;
}

function termRow(x: Term) {
  if (state.editing === x.id) return editForm(x.id, x.replacement);
  const label = t(`cat_${x.category}` as any) || x.category;
  return `<div class="row ${x.keep ? "is-kept" : ""}">
    <div class="row-main"><div class="cat">${esc(label)}</div><div class="old">${esc(x.original)}</div>
    <div class="new">${x.keep ? `<span class="muted">${esc(t("kept"))}</span>` : esc(x.replacement)}</div></div>
    <div class="row-acts">
      ${x.keep ? "" : `<button type="button" class="icon-btn" title="${esc(t("edit"))}" data-act="edit" data-id="${esc(x.id)}">${icon("edit")}</button>`}
      <button type="button" class="icon-btn" title="${esc(x.keep ? t("undoKeep") : t("keep"))}" data-act="toggle-keep" data-id="${esc(x.id)}">${x.keep ? icon("undo") : icon("do_not_disturb_on")}</button>
    </div></div>`;
}

function editForm(id: string, value: string) {
  return `<div class="row form" data-form="edit" data-id="${esc(id)}">
    <input type="text" class="input" id="edit-input" value="${esc(value)}" />
    <div class="form-acts"><button type="button" class="btn ghost small" data-act="cancel">${esc(t("cancel"))}</button>
    <button type="button" class="btn small" data-act="edit-save" data-id="${esc(id)}">${esc(t("apply"))}</button></div></div>`;
}

function addForm() {
  return `<div class="row form" data-form="add">
    <input type="text" class="input" id="add-input" placeholder="${esc(t("addWordPlaceholder"))}" />
    <div class="form-acts"><button type="button" class="btn ghost small" data-act="cancel">${esc(t("cancel"))}</button>
    <button type="button" class="btn small" data-act="add-save">${esc(t("add"))}</button></div></div>`;
}

// ---- actions ----------------------------------------------------------------------------------

function findRef(id: string): Person | Term | undefined {
  const reg = state.inc!.registry;
  return id.startsWith("p") && /^p\d+$/.test(id) ? reg.persons.find(p => `p${p.id}` === id) : reg.terms.get(id);
}

async function act(name: string, el: HTMLElement) {
  const reg = state.inc?.registry;
  switch (name) {
    case "save-one": {
      const r = state.inc!.entries[state.active]?.result;
      if (r) download(r.outputName, r.bytes, r.mime);
      return;
    }
    case "save-all": {
      const done = state.inc!.entries.filter(e => e.result);
      if (done.length === 1) { const r = done[0].result!; download(r.outputName, r.bytes, r.mime); return; }
      const files: Record<string, Uint8Array> = {};
      for (const e of done) files[uniqueName(files, e.result!.outputName)] = e.result!.bytes;
      download("incognito.zip", zipSync(files, { level: 6 }), "application/zip");
      return;
    }
    case "restart":
      state.inc = null; state.phase = "start"; state.active = 0; state.zoom = null; draw(); return;
    case "preset":
      await setCategories({ ...PRESETS[el.dataset.preset as Preset] }); return;
    case "zoom-open":
      state.zoom = 100; draw(); return;
    case "zoom-close":
      state.zoom = null; draw(); return;
    case "zoom": {
      const step = Number(el.dataset.step);
      state.zoom = step === 0 ? 100 : Math.min(400, Math.max(50, (state.zoom ?? 100) + step));
      keepScroll(draw); return;
    }
    case "mode":
      await change(() => { reg!.settings.mode = el.dataset.mode as any; }); return;
    case "edit":
      state.editing = el.dataset.id!; draw(); (document.getElementById("edit-input") as HTMLInputElement)?.select(); return;
    case "cancel":
      state.editing = null; state.adding = false; draw(); return;
    case "edit-save": {
      const value = (document.getElementById("edit-input") as HTMLInputElement).value.trim();
      const ref = findRef(el.dataset.id!);
      if (!ref || !value) { state.editing = null; draw(); return; }
      await change(() => { if ("firsts" in ref) ref.override = value; else ref.replacement = value; });
      return;
    }
    case "toggle-keep": {
      const ref = findRef(el.dataset.id!);
      if (ref) await change(() => { ref.keep = !ref.keep; });
      return;
    }
    case "add-open":
      state.adding = true; draw(); document.getElementById("add-input")?.focus(); return;
    case "add-save": {
      const word = (document.getElementById("add-input") as HTMLInputElement).value.trim();
      if (!word) { state.adding = false; draw(); return; }
      await change(() => { addWord(word); });
      return;
    }
    case "doubt-replace": {
      const word = el.dataset.word!;
      await change(() => { addWord(word); reg!.doubts.delete(word); });
      return;
    }
    case "doubt-keep":
      reg!.doubts.delete(el.dataset.word!); draw(); return;
  }
}

async function setCategories(categories: Record<Category, boolean>) {
  state.settings.categories = categories;
  if (state.inc) await change(() => { state.inc!.registry.settings = state.settings; });
  else draw();
}

/** Redraws the large view and brings both panes back to the same share of their height. */
function keepScroll(redraw: () => void) {
  const a = document.getElementById("zoom-left");
  const share = a && a.scrollHeight > a.clientHeight ? a.scrollTop / (a.scrollHeight - a.clientHeight) : 0;
  const shareX = a && a.scrollWidth > a.clientWidth ? a.scrollLeft / (a.scrollWidth - a.clientWidth) : 0;
  redraw();
  requestAnimationFrame(() => {
    const n = document.getElementById("zoom-left");
    if (!n) return;
    n.scrollTop = share * (n.scrollHeight - n.clientHeight);
    n.scrollLeft = shareX * (n.scrollWidth - n.clientWidth);
    n.dispatchEvent(new Event("scroll"));
  });
}

/** A word the user wants gone: a key or a name becomes a person, anything else an own word. */
function addWord(word: string) {
  const reg = state.inc!.registry;
  if (/^\p{Lu}{2,4}$/u.test(word)) reg.addPerson({ key: word, role: "teacher" });
  else if (/^\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+){0,2}$/u.test(word) && word.split(" ").length <= 3) {
    const parts = word.split(" ");
    reg.addPerson(parts.length === 1 ? { last: word } : { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] });
  } else reg.addTerm("custom", word, "XXX");
  reg.assignPseudonyms();
}

function uniqueName(files: Record<string, Uint8Array>, name: string) {
  if (!files[name]) return name;
  const dot = name.lastIndexOf(".");
  for (let i = 2; ; i++) {
    const n = dot > 0 ? `${name.slice(0, dot)}_${i}${name.slice(dot)}` : `${name}_${i}`;
    if (!files[n]) return n;
  }
}

// ---- events -----------------------------------------------------------------------------------

root.addEventListener("click", e => {
  const target = e.target as HTMLElement;
  const langBtn = target.closest<HTMLElement>("[data-lang]");
  if (langBtn) { setLang(langBtn.dataset.lang as Lang); applyRoleLabels(); if (state.inc) void rerender().then(draw); else draw(); return; }
  const tabBtn = target.closest<HTMLElement>("[data-tab]");
  if (tabBtn) { state.active = Number(tabBtn.dataset.tab); state.editing = null; draw(); return; }
  const actEl = target.closest<HTMLElement>("[data-act]");
  if (actEl && actEl.tagName !== "INPUT" && !state.busy) void act(actEl.dataset.act!, actEl);
});

root.addEventListener("change", e => {
  const el = e.target as HTMLInputElement;
  if (el.type === "file" && el.files?.length) void addFiles([...el.files]);
  if (el.dataset.act === "scope") { state.scope = el.checked ? "all" : "doc"; draw(); }
  if (el.dataset.act === "cat" && !state.busy) void setCategories({ ...state.settings.categories, [el.dataset.cat!]: el.checked });
  if (el.dataset.act === "zoom-sync") state.sync = el.checked;
});

root.addEventListener("keydown", e => {
  const el = e.target as HTMLElement;
  if (e.key === "Enter" && el.id === "edit-input") void act("edit-save", el.closest<HTMLElement>("[data-form]")!);
  if (e.key === "Enter" && el.id === "add-input") void act("add-save", el);
  if (e.key === "Escape" && (el.id === "edit-input" || el.id === "add-input")) { state.editing = null; state.adding = false; draw(); }
});

// The large view closes with Escape wherever the focus is.
window.addEventListener("keydown", e => { if (e.key === "Escape" && state.zoom !== null) { state.zoom = null; draw(); } });

// The whole window accepts dropped files, so a near miss of the drop area does not open the file.
window.addEventListener("dragover", e => { e.preventDefault(); document.getElementById("drop")?.classList.add("over"); });
window.addEventListener("dragleave", e => { if (!e.relatedTarget) document.getElementById("drop")?.classList.remove("over"); });
window.addEventListener("drop", e => {
  e.preventDefault();
  document.getElementById("drop")?.classList.remove("over");
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length && state.phase !== "reading") void addFiles(files);
});

// Only the badge changes, so nothing the user is typing gets lost.
function netChanged() {
  state.online = navigator.onLine;
  const badge = document.querySelector(".badge-net");
  if (badge) badge.outerHTML = header().match(/<span class="badge-net[\s\S]*?<\/span>(?=\s*<div class="langs">)/)![0];
}
window.addEventListener("online", netChanged);
window.addEventListener("offline", netChanged);

applyRoleLabels();
draw();
