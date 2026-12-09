import { build } from "esbuild";
const common = { bundle: true, platform: "node", format: "esm", target: "node20", external: ["mupdf", "tesseract.js", "fflate"], logLevel: "warning" };
await build({ ...common, entryPoints: ["src/cli/main.ts"], outfile: "dist/incognito-cli.mjs" });
await build({ ...common, entryPoints: ["test/leakcheck.ts"], outfile: "dist/leakcheck.mjs" });
