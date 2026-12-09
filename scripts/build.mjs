// Builds the one file people download: dist/FeedbackSchool-Incognito.html.
// Everything it needs is inside: the page, the PDF engine, the text recognition with its
// language data, fonts and icons. Large parts are packed (gzip, base64) and unpacked by the
// browser itself. The page forbids itself every connection (Content-Security-Policy).

import { build } from "esbuild";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const SOURCE_URL = "https://github.com/softwarea/FeedbackSchool.Incognito";
const LANGS = (process.env.INCOGNITO_LANGS ?? "deu,eng").split(",");

// Straight from node_modules: some packages do not export the files we need.
const file = p => readFileSync(`node_modules/${p}`);
const b64 = buf => Buffer.from(buf).toString("base64");
const packed = buf => b64(gzipSync(buf, { level: 9 }));

// Icons: only those the page names, taken from Material Symbols (filled).
const iconNames = new Set();
for (const f of readdirSync("src/web")) {
  if (!f.endsWith(".ts")) continue;
  for (const m of readFileSync(`src/web/${f}`, "utf8").matchAll(/icon\("([a-z_]+)"/g)) iconNames.add(m[1]);
}
const icons = {};
for (const name of iconNames) {
  const svg = file(`@material-symbols/svg-400/outlined/${name}-fill.svg`).toString();
  icons[name] = svg.replace(/<svg[^>]*viewBox="([^"]+)"[^>]*>/, '<svg viewBox="$1">');
}

// The FeedbackSchool figure with a mask: the mark of Incognito. A trademark of softwarea GmbH.
icons.__logo = readFileSync("src/web/logo.svg", "utf8").replace(/\s*\n\s*/g, "");

const iconsPlugin = {
  name: "icons",
  setup(b) {
    b.onResolve({ filter: /^virtual:icons$/ }, () => ({ path: "icons", namespace: "virtual" }));
    b.onLoad({ filter: /.*/, namespace: "virtual" }, () => ({ contents: `export default ${JSON.stringify(icons)};`, loader: "js" }));
  },
};

const app = await build({
  entryPoints: ["src/web/app.ts"],
  bundle: true, write: false, minify: true, format: "esm", platform: "browser", target: "es2022",
  external: ["module", "node:fs"],
  define: { __VERSION__: JSON.stringify(pkg.version), __SOURCE_URL__: JSON.stringify(SOURCE_URL) },
  plugins: [iconsPlugin],
  legalComments: "none",
  logLevel: "warning",
});
// A literal "</script" would end the inline script early.
const appJs = app.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");

// Tesseract's worker with its engine in front of it, so the worker loads nothing. Language data
// is handed over as {code, data}; version 7 reads the name of such an entry from the wrong field.
let worker = file("tesseract.js/dist/worker.min.js").toString();
const before = worker;
worker = worker.replace('.data})).join("+")', '.code})).join("+")');
if (worker === before) throw new Error("tesseract worker patch did not apply");
const core = file("tesseract.js-core/tesseract-core-simd-lstm.wasm.js").toString();
const workerBundle = Buffer.from(`${core}\n;${worker}`);

const fontFaces = [400, 600, 700, 800].map(w => {
  const data = b64(file(`@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-${w}-normal.woff2`));
  const ext = b64(file(`@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-ext-${w}-normal.woff2`));
  return `@font-face{font-family:"Plus Jakarta Sans";font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${data}) format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}`
    + `@font-face{font-family:"Plus Jakarta Sans";font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${ext}) format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}`;
}).join("\n");

const css = readFileSync("src/web/style.css", "utf8");
const data = (id, text) => `<script type="text/plain" id="${id}">${text}</script>`;

const csp = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  "worker-src blob:",
  "style-src 'unsafe-inline'",
  "font-src data:",
  "img-src data: blob:",
  "connect-src blob: data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const loader = `
(function () {
  function bytes(id) {
    var s = atob(document.getElementById(id).textContent.trim());
    var u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  function gunzip(u) {
    return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  }
  window.__incognitoReady = (async function () {
    var wasm = await gunzip(bytes("asset-mupdf"));
    globalThis.$libmupdf_wasm_Module = { wasmBinary: wasm };
    var worker = await gunzip(bytes("asset-worker"));
    var langs = {};
    ${LANGS.map(l => `langs[${JSON.stringify(l)}] = bytes("asset-lang-${l}");`).join("\n    ")}
    window.__incognitoAssets = {
      worker: URL.createObjectURL(new Blob([worker], { type: "application/javascript" })),
      langs: langs
    };
  })();
  window.__incognitoReady.catch(function (e) {
    document.getElementById("app").innerHTML = '<div class="boot">' + String(e && e.message || e) + '</div>';
  });
})();
`;

const html = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>FeedbackSchool Incognito</title>
<link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(icons.__logo.replace('fill="currentColor"', 'fill="#2a7d4f"')).toString("base64")}">
<!--
  FeedbackSchool Incognito ${pkg.version}
  Copyright (C) softwarea GmbH. Licensed under the GNU Affero General Public License v3.0 or later.
  Source code: ${SOURCE_URL}
  Contains MuPDF (AGPL-3.0, Artifex Software), Tesseract and tesseract.js (Apache-2.0),
  fflate (MIT), Plus Jakarta Sans (OFL-1.1), Material Symbols (Apache-2.0).
  FeedbackSchool is a trademark of softwarea GmbH.
-->
<style>${fontFaces}\n${css}</style>
</head>
<body>
<div id="app"><div class="boot">FeedbackSchool Incognito ...</div></div>
<noscript><p style="padding:2rem">Incognito braucht JavaScript. / Incognito needs JavaScript.</p></noscript>
${data("asset-mupdf", packed(file("mupdf/dist/mupdf-wasm.wasm")))}
${data("asset-worker", packed(workerBundle))}
${LANGS.map(l => data(`asset-lang-${l}`, b64(file(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`)))).join("\n")}
<script>${loader}</script>
<script type="module">${appJs}</script>
</body>
</html>
`;

mkdirSync("dist", { recursive: true });
writeFileSync("dist/FeedbackSchool-Incognito.html", html);
console.log(`dist/FeedbackSchool-Incognito.html  ${(html.length / 1024 / 1024).toFixed(1)} MB  (${[...iconNames].length} icons, languages ${LANGS.join(", ")})`);
