// 같은 장면을 그림자 없이 한 번, 그림자까지 한 번 직접 그려 그리기 호출 수와 삼각형 수를 잰다.
//   node passes.cjs http://localhost:5188 xi
// three 0.180은 그림자 패스를 renderer.info에 넣지 않고 0.188은 넣는다.
// 그래서 "그림자 포함" 값은 0.188로 빌드한 것에서만 뜻이 있다.
const { open, follow } = require("./browser.cjs");

const measure = (page) =>
  page.evaluate(() => {
    const view = globalThis.__hanbakwi.view;
    const renderer = view.renderer;
    const once = () => {
      renderer.render(view.scene, view.rig.camera);
      return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    };
    const shadows = renderer.shadowMap;
    shadows.autoUpdate = false;
    shadows.needsUpdate = false;
    const main = once();
    shadows.needsUpdate = true;
    const all = once();
    shadows.autoUpdate = true;
    return { main, all };
  });

(async () => {
  const [base, complex] = process.argv.slice(2);
  const { browser, page } = await open(base, `complex=${complex}&theme=garden&walkers=couple`);
  const revision = await page.evaluate(() => globalThis.__THREE__);
  const overview = await measure(page);
  await follow(page);
  const walking = await measure(page);
  console.log(JSON.stringify({ complex, three: revision, overview, walking }));
  await browser.close();
})();
