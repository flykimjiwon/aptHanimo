// Packs the people built by build_people.py for the web and writes the manifest.
//   node pack.mjs <built dir> <codex/public/models/people>
// Needs @gltf-transform/core, /extensions, /functions and meshoptimizer (all MIT) installed next
// to where it runs; they are build tools and not dependencies of the app.
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(join(process.cwd(), "package.json")),
  load = (name) => import(pathToFileURL(require.resolve(name)).href);
const { NodeIO } = await load("@gltf-transform/core"),
  { ALL_EXTENSIONS } = await load("@gltf-transform/extensions"),
  { dedup, meshopt, prune, resample } = await load("@gltf-transform/functions"),
  { MeshoptDecoder, MeshoptEncoder } = await load("meshoptimizer");
const [built, out] = process.argv.slice(2);
if (!built || !out) throw new Error("Usage: node pack.mjs <built dir> <output dir>");
await MeshoptEncoder.ready;
mkdirSync(out, { recursive: true });
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const manifest = {};
for (const file of readdirSync(built).filter((name) => name.endsWith(".glb")).sort()) {
  const name = file.slice(0, -4),
    report = JSON.parse(readFileSync(join(built, `${name}.json`), "utf8")),
    document = await io.read(join(built, file));
  document.getLogger().warn = document.getLogger().info = () => {};
  await document.transform(
    dedup(),
    resample({ tolerance: 1e-4 }),
    prune(),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  await io.write(join(out, file), document);
  manifest[name] = {
    label: report.label,
    height: report.height,
    stride: report.walk?.stride ?? null,
    clips: report.clips,
    ...(report.offset ? { offset: report.offset } : {}),
    ...(report.collar ? { collar: report.collar } : {}),
    ...(Object.keys(report.walk?.paces ?? {}).length ? { paces: report.walk.paces } : {}),
    ...(report.blink ? { blink: report.blink } : {}),
  };
  console.log(name, statSync(join(built, file)).size, "->", statSync(join(out, file)).size);
}
writeFileSync(join(out, "people.json"), `${JSON.stringify(manifest, null, 1)}\n`);
