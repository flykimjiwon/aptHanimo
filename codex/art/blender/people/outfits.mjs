// Puts the pictures of other clothes made by `build_chibi.py --outfits <dir>` next to the models
// and lists them in the manifest. The models themselves are not touched: the pictures are laid
// over them by the app.
//   node outfits.mjs <outfits dir> <codex/public/models/people/chibi>
import { copyFileSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [made, out] = process.argv.slice(2);
if (!made || !out) throw new Error("Usage: node outfits.mjs <outfits dir> <people dir>");
const path = join(out, "people.json"),
  manifest = JSON.parse(readFileSync(path, "utf8")),
  found = new Map();
for (const file of readdirSync(made).sort()) {
  const [, name, outfit] = /^([a-z]+)\.([a-z])\.webp$/.exec(file) ?? [];
  if (!name || !outfit) continue;
  if (!manifest[name]) throw new Error(`No model for ${file}`);
  copyFileSync(join(made, file), join(out, file));
  found.set(name, [...(found.get(name) ?? []), outfit]);
  console.log(file, statSync(join(out, file)).size);
}
for (const [name, info] of Object.entries(manifest)) {
  delete info.outfits;
  if (found.has(name)) info.outfits = found.get(name);
}
writeFileSync(path, `${JSON.stringify(manifest, null, 1)}\n`);
