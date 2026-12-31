// 여러 단지의 조감 화면을 차례로 열어 배율(1m가 몇 화소)과 그리기 부하를 한 줄씩 적는다.
//   node survey.cjs http://localhost:5188 xi a10025850 ...
const { open } = require("./browser.cjs");

(async () => {
  const [base, ...ids] = process.argv.slice(2);
  for (const id of ids) {
    const { browser, page, ready } = await open(base, `complex=${id}&theme=garden&walkers=couple`);
    const row = await page.evaluate(() => {
      const view = globalThis.__hanbakwi.view,
        renderer = view.renderer,
        shadows = renderer.shadowMap;
      shadows.needsUpdate = false;
      renderer.render(view.scene, view.rig.camera);
      const main = { ...renderer.info.render };
      shadows.needsUpdate = true;
      renderer.render(view.scene, view.rig.camera);
      const all = renderer.info.render;
      return {
        scale: Number((view.viewport.y / view.rig.visibleMetres).toFixed(2)),
        calls: main.calls,
        triangles: main.triangles,
        shadowCalls: all.calls - main.calls,
        shadowTriangles: all.triangles - main.triangles,
      };
    });
    console.log(JSON.stringify({ id, ready, ...row }));
    await browser.close();
  }
})();
