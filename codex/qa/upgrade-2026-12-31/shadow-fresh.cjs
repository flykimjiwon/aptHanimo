// 그림자를 필요할 때만 다시 그리게 한 뒤, 낡은 그림자가 화면에 남지 않는지 본다.
//   node shadow-fresh.cjs http://localhost:5188 xi /tmp/fresh
// 동작을 하나 할 때마다 화면을 찍고, 그림자를 억지로 다시 그리게 한 뒤 한 번 더 찍는다.
// 두 그림이 같으면(차이 0) 그 동작 뒤의 그림자는 이미 맞게 그려져 있던 것이다.
const { open } = require("./browser.cjs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

(async () => {
  // 그림 앞머리를 주지 않으면 임시 폴더에 둔다(이 폴더에 그림을 남기지 않는다).
  const [base, complex, out = path.join(require("node:os").tmpdir(), "shadow-fresh")] = process.argv.slice(2);
  const { browser, page } = await open(base, `complex=${complex}&theme=garden&walkers=couple`);
  const stage = page.locator(".v-stage canvas");
  const settle = () => page.waitForTimeout(1500);
  const steps = [
    ["처음", () => {}],
    ["돌리기", (s) => s.view.rig.rotate()],
    ["두 배 확대", (s) => s.view.rig.zoom(2)],
    ["네 배 더 확대", (s) => s.view.rig.zoom(4)],
    ["다시 멀리", (s) => s.overview()],
    ["동짓날 오전 10시 해", (s) => s.showSun(10, "오전 10시")],
    ["해 돌리기", (s) => s.view.rig.rotate()],
    ["평소 조명", (s) => s.showSun(null)],
    ["걷다가 멈춤", async (s) => {
      s.toggleWalk();
      await new Promise((done) => setTimeout(done, 2500));
      s.pause();
    }],
    ["위에서 보기", (s) => s.overview(true)],
  ];
  let worst = 0;
  for (const [name, act] of steps) {
    await page.evaluate(`(${act})(globalThis.__hanbakwi)`);
    await settle();
    await stage.screenshot({ path: `${out}-a.png` });
    await page.evaluate(() => globalThis.__hanbakwi.view.render());
    await settle();
    await stage.screenshot({ path: `${out}-b.png` });
    const result = JSON.parse(
      execFileSync("bun", [path.join(__dirname, "diff.mjs"), `${out}-a.png`, `${out}-b.png`]).toString(),
    );
    worst = Math.max(worst, result.meanAbs);
    console.log(`${name}: ${JSON.stringify(result)}`);
  }
  console.log(JSON.stringify({ complex, worst }));
  await browser.close();
  process.exit(worst > 0 ? 1 : 0);
})();
