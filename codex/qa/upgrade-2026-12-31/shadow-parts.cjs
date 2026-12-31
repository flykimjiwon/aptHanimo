// 그림자 패스에서 무엇이 그리기 호출을 쓰는지 묶음별로 적는다.
//   node shadow-parts.cjs http://localhost:5188 xi [walk]
// 묶음 하나씩 그림자를 끄고 다시 그려, 줄어든 만큼을 그 묶음의 몫으로 본다.
const { open, follow } = require("./browser.cjs");

(async () => {
  const [base, complex, mode] = process.argv.slice(2);
  const { browser, page } = await open(base, `complex=${complex}&theme=garden&walkers=couple`);
  if (mode === "walk") await follow(page);
  const rows = await page.evaluate(() => {
    const view = globalThis.__hanbakwi.view,
      renderer = view.renderer,
      shadows = renderer.shadowMap;
    const cost = () => {
      shadows.autoUpdate = false;
      shadows.needsUpdate = false;
      renderer.render(view.scene, view.rig.camera);
      const main = { ...renderer.info.render };
      shadows.needsUpdate = true;
      renderer.render(view.scene, view.rig.camera);
      const all = renderer.info.render;
      return { calls: all.calls - main.calls, triangles: all.triangles - main.triangles };
    };
    // 이름이 있는 가장 가까운 조상으로 묶는다.
    const groups = new Map();
    view.scene.traverse((object) => {
      if (!object.isMesh || !object.castShadow) return;
      let name = "";
      for (let at = object; at && !name; at = at.parent) name = at.name;
      const list = groups.get(name || "(이름 없음)") ?? [];
      list.push(object);
      groups.set(name || "(이름 없음)", list);
    });
    const whole = cost(),
      out = [];
    for (const [name, list] of groups) {
      for (const mesh of list) mesh.castShadow = false;
      const without = cost();
      for (const mesh of list) mesh.castShadow = true;
      const calls = whole.calls - without.calls,
        triangles = whole.triangles - without.triangles;
      if (calls || triangles) out.push({ name, meshes: list.length, calls, triangles });
    }
    return { whole, parts: out.sort((a, b) => b.calls - a.calls) };
  });
  console.log(JSON.stringify({ complex, mode: mode ?? "overview", shadow: rows.whole }));
  for (const row of rows.parts.slice(0, 22)) console.log(`${String(row.calls).padStart(5)} ${String(row.triangles).padStart(8)}  ${row.name} (${row.meshes})`);
  await browser.close();
})();
