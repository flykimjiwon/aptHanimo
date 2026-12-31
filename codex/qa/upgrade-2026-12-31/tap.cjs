// 동을 눌렀을 때 그 동이 골라지는지 본다. 동마다 벽 가운데 높이의 한 점을 화면 좌표로 바꿔 누른다.
// 앞 동에 가려진 점은 앞 동이 골라지는 것이 맞으므로, "아무것도 안 골라짐"이 없어야 통과다.
//   node tap.cjs http://localhost:5188 xi
const { open } = require("./browser.cjs");

(async () => {
  const [base, id] = process.argv.slice(2);
  const { browser, page, messages } = await open(base, `complex=${id}&theme=garden&walkers=couple`);
  const ids = await page.evaluate(() => {
    const out = [];
    globalThis.__hanbakwi.view.scenery.traverse((object) => {
      if (typeof object.userData.buildingId === "string") out.push(object.userData.buildingId);
    });
    return out;
  });
  const spots = ids;
  let same = 0, other = 0, none = 0;
  for (const wanted of ids.slice(0, 24)) {
    // 동을 고르면 화면이 그 동으로 다가가므로, 누를 때마다 전체 보기로 돌아가 자리를 다시 잰다.
    await page.evaluate(() => {
      globalThis.__hanbakwi.overview(false);
      document.querySelector("#v-building").value = "";
    });
    await page.waitForTimeout(500);
    const spot = await page.evaluate((wanted) => {
      const view = globalThis.__hanbakwi.view,
        box = view.renderer.domElement.getBoundingClientRect();
      let found = null;
      view.scenery.traverse((object) => {
        if (object.userData.buildingId !== wanted) return;
        object.updateWorldMatrix(true, true);
        let low = Infinity, high = -Infinity, x = 0, z = 0, n = 0;
        object.traverse((part) => {
          if (!part.isMesh || part.isInstancedMesh) return;
          const position = part.geometry.getAttribute("position"), e = part.matrixWorld.elements;
          for (let i = 0; i < position.count; i += 7) {
            const px = position.getX(i), py = position.getY(i), pz = position.getZ(i),
              wy = e[1] * px + e[5] * py + e[9] * pz + e[13];
            low = Math.min(low, wy); high = Math.max(high, wy);
            x += e[0] * px + e[4] * py + e[8] * pz + e[12]; z += e[2] * px + e[6] * py + e[10] * pz + e[14]; n++;
          }
        });
        const p = view.camera.position.clone().set(x / n, low + (high - low) * 0.75, z / n).project(view.camera);
        found = { x: box.left + ((p.x + 1) / 2) * box.width, y: box.top + ((1 - p.y) / 2) * box.height };
      });
      // 번호 표지가 그 점을 덮고 있으면 캔버스가 아니라 표지가 눌린다. 그런 점은 건너뛴다.
      return found && document.elementFromPoint(found.x, found.y)?.tagName === "CANVAS" ? found : null;
    }, wanted);
    if (!spot) continue;
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(150);
    const picked = await page.evaluate(() => document.querySelector("#v-building").value);
    if (picked === wanted) same++;
    else if (picked) other++;
    else none++;
  }
  console.log(JSON.stringify({ complex: id, buildings: spots.length, same, other, none, messages: messages() }));
  await browser.close();
  if (none > 0 || same === 0) process.exit(1);
})();
