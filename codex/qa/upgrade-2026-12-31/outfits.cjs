// 옷 색 변형이 실제 화면에서 어떻게 보이는지 찍는다.
//   node outfits.cjs http://localhost:5188 <그림 앞머리> [일행…]
// 일행마다 화면의 "옷 색" 단추를 차례로 눌러 가까이에서 한 장씩 찍고, 불러온 그림 파일을 적는다.
const { open, follow } = require("./browser.cjs");

(async () => {
  const [base, out, ...asked] = process.argv.slice(2);
  const parties = asked.length ? asked : ["couple", "family", "elders", "baby", "dog", "worker", "student"];
  const report = [];
  for (const party of parties) {
    const { browser, page, messages } = await open(base, `complex=xi&theme=garden&walkers=${party}`);
    const loaded = [];
    page.on("response", (response) => {
      const name = response.url().split("/").pop();
      if (/\.[bc]\.webp$/.test(name)) loaded.push(`${name}:${response.status()}`);
    });
    await follow(page);
    const shots = [];
    for (const outfit of ["a", "b", "c"]) {
      await page.locator(`button[data-outfit="${outfit}"]`).click();
      await page.waitForTimeout(2500);
      const state = await page.evaluate(() => {
        const session = globalThis.__hanbakwi, view = session.view, p = session.actor.group.position;
        view.rig.controls.maxZoom = 400;
        view.rig.focus(p.clone().setY(p.y + 0.8), view.rig.zoomFor(4.2));
        view.render();
        const maps = new Set();
        session.actor.group.traverse((child) => { if (child.isMesh && child.material?.map) maps.add(child.material.map.uuid); });
        return { pressed: document.querySelector('button[data-outfit][aria-pressed="true"]')?.dataset.outfit, maps: maps.size, url: location.search };
      });
      await page.waitForTimeout(1200);
      const file = `${out}-${party}-${outfit}.png`;
      await page.locator(".v-stage canvas").first().screenshot({ path: file });
      shots.push({ outfit, ...state, file });
    }
    report.push({ party, shots: shots.map(({ outfit, pressed, maps, url }) => ({ outfit, pressed, maps, url })), loaded, messages: messages() });
    await browser.close();
  }
  console.log(JSON.stringify(report, null, 1));
})();
