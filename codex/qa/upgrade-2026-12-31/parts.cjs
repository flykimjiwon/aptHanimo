// 조감 화면에서 보이는 것을 묶음 이름별로 나눠, 삼각형이 많은 순서로 적는다.
//   node parts.cjs http://localhost:5188 a10025850 [calls]
// 셋째 인자로 calls를 주면 따로 그려지는 물체가 많은 순서로 적는다.
const { open } = require("./browser.cjs");

(async () => {
  const [base, complex, order] = process.argv.slice(2);
  const { browser, page } = await open(base, `complex=${complex}&theme=garden&walkers=couple`);
  const rows = await page.evaluate((byCalls) => {
    const groups = new Map();
    globalThis.__hanbakwi.view.scene.traverse((object) => {
      if (!object.isMesh) return;
      const names = [];
      let shown = true;
      for (let at = object; at; at = at.parent) {
        shown &&= at.visible;
        if (at.name) names.push(at.name);
      }
      if (!shown) return;
      const geometry = object.geometry;
      const corners = geometry.index?.count ?? geometry.attributes.position.count;
      const triangles = (corners / 3) * (object.isInstancedMesh ? object.count : 1);
      const key = names.slice(-2).reverse().join(" > ") || "(이름 없음)";
      const group = groups.get(key) ?? { name: key, meshes: 0, triangles: 0 };
      group.meshes += 1;
      group.triangles += Math.round(triangles);
      groups.set(key, group);
    });
    const all = [...groups.values()];
    all.sort((a, b) => (byCalls ? b.meshes - a.meshes : b.triangles - a.triangles));
    return all.slice(0, 16);
  }, order === "calls");
  for (const row of rows) console.log(`${row.name} | 물체 ${row.meshes} | 삼각형 ${row.triangles}`);
  await browser.close();
})();
