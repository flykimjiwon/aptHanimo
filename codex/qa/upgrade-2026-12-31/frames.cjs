// 실제로 그려지는 장면마다 그리기 호출 수와 삼각형 수를 적는다. 그림자를 다시 그린 장면과
// 그렇지 않은 장면이 섞이므로 평균과 가장 큰 값을 함께 낸다.
//   node frames.cjs http://localhost:5188 a10025850
// 조감에서 카메라만 돌릴 때 / 조감에서 걷는 동안 / 따라 걷는 동안.
const { open, follow } = require("./browser.cjs");

const record = (page, during, wait) =>
  page.evaluate(
    async ({ during, wait }) => {
      const session = globalThis.__hanbakwi,
        renderer = session.view.renderer,
        draw = renderer.render.bind(renderer),
        log = [];
      renderer.render = (scene, camera) => {
        draw(scene, camera);
        log.push([renderer.info.render.calls, renderer.info.render.triangles]);
      };
      const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
      if (during === "turn")
        for (let i = 0; i < 24; i++) {
          session.view.rig.rotate();
          await frame();
          await frame();
        }
      else await new Promise((done) => setTimeout(done, wait));
      renderer.render = draw;
      const calls = log.map((row) => row[0]),
        triangles = log.map((row) => row[1]),
        mean = (list) => Math.round(list.reduce((sum, value) => sum + value, 0) / Math.max(1, list.length));
      return {
        frames: log.length,
        calls: { mean: mean(calls), most: Math.max(0, ...calls), least: Math.min(...calls) },
        triangles: { mean: mean(triangles), most: Math.max(0, ...triangles) },
      };
    },
    { during, wait },
  );

(async () => {
  const [base, complex] = process.argv.slice(2);
  const { browser, page } = await open(base, `complex=${complex}&theme=garden&walkers=couple`);
  const turning = await record(page, "turn", 0);
  await page.evaluate(() => globalThis.__hanbakwi.toggleWalk());
  await page.waitForTimeout(500);
  const strolling = await record(page, "wait", 4000);
  await follow(page);
  const following = await record(page, "wait", 4000);
  console.log(JSON.stringify({ complex, turning, strolling, following }));
  await browser.close();
})();
