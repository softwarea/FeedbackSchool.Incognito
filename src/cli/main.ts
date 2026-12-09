// Command line: incognito [--generic] [--preset all|feedbackschool] [--report report.json] -o <folder> <files or folders ...>
// The same core as the page, for many files at once.

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Incognito, SUPPORTED } from "../core/engine";
import { PRESETS, type Preset } from "../core/registry";
import { nodeOcr } from "./ocr-node";

function expand(paths: string[]): string[] {
  return paths.flatMap(p => statSync(p).isDirectory()
    ? readdirSync(p).filter(f => SUPPORTED.includes(f.split(".").pop()!.toLowerCase())).map(f => join(p, f))
    : [p]);
}

async function main() {
  const args = process.argv.slice(2);
  let out = "incognito-output", generic = false, report = "", preset: Preset = "all";
  const inputs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-o") out = args[++i];
    else if (args[i] === "--generic") generic = true;
    else if (args[i] === "--report") report = args[++i];
    else if (args[i] === "--preset") preset = args[++i] as Preset;
    else inputs.push(args[i]);
  }
  if (inputs.length === 0) { console.error("incognito [--generic] [--report file.json] -o <folder> <files ...>"); process.exit(1); }
  const ocr = await nodeOcr(["deu", "eng"]);
  const run = new Incognito(ocr);
  if (generic) run.registry.settings.mode = "generic";
  if (!PRESETS[preset]) { console.error(`unknown preset ${preset}`); process.exit(1); }
  run.registry.settings.categories = { ...PRESETS[preset] };
  for (const f of expand(inputs)) run.add({ name: basename(f), bytes: new Uint8Array(readFileSync(f)) });
  await run.analyze((done, total, name) => process.stderr.write(`\rreading ${done}/${total} ${name}          `));
  process.stderr.write("\n");
  const entries = await run.render(false);
  await ocr.stop();
  mkdirSync(out, { recursive: true });
  for (const e of entries) {
    if (e.result) {
      writeFileSync(join(out, e.result.outputName), e.result.bytes);
      console.log(`${e.file.name} -> ${e.result.outputName}  (${e.result.hits.length} replaced)${e.result.warnings.length ? "  ! " + e.result.warnings.join(", ") : ""}`);
    } else console.log(`${e.file.name}: ${e.error}`);
  }
  const reg = run.registry;
  const people = reg.persons.map(p => ({
    real: `F[${[...p.firsts]}] L[${[...p.lasts]}] K[${[...p.keys]}] E[${[...p.emails]}]`, role: p.role,
    copy: reg.replacementFor(p).full + " · " + reg.replacementFor(p).key,
  }));
  console.log(`\n${people.length} people:`);
  for (const p of people) console.log(`  ${p.real}  ->  ${p.copy}  [${p.role}]`);
  console.log(`terms: ${[...reg.terms.values()].map(t => `${t.original} -> ${t.replacement}`).join("; ")}`);
  const revealing = reg.revealingEmails();
  if (revealing.length) console.log(`kept addresses that give names away: ${revealing.join(", ")}`);
  if (reg.doubts.size) console.log(`please check: ${[...reg.doubts.keys()].join(", ")}`);
  if (report) writeFileSync(report, JSON.stringify({ people, terms: [...reg.terms.values()], doubts: [...reg.doubts.values()] }, null, 2));
}

main().catch(err => { console.error(err); process.exit(1); });
