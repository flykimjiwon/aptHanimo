// 두 빌드를 같은 자리에서 찍어 비교할 그림을 만든다: 따라 걷는 화면을 여덟 방향으로 돌려 가며(앞을 가린
// 동이 잘려 보이는 모습), 그리고 정류장·지하철 출구를 가까이에서.
//   node same.cjs <이전 빌드 주소> <새 빌드 주소> <단지> <그림 앞머리>
// 그림은 <앞머리>-old-<이름>.png 와 <앞머리>-new-<이름>.png 로 남는다. 차이는 diff.mjs 로 잰다.
const { open, follow } = require("./browser.cjs");

(async () => {
  const [before, after, id, out] = process.argv.slice(2),
    query = `complex=${id}&theme=garden&walkers=couple`,
    [old, fresh] = await Promise.all([open(before, query), open(after, query)]),
    pages = [["old", old.page], ["new", fresh.page]],
    shoot = (name) => Promise.all(pages.map(async ([tag, page]) => {
      await page.evaluate(() => globalThis.__hanbakwi.view.render());
      await page.waitForTimeout(700);
      await page.locator(".v-stage canvas").first().screenshot({ path: `${out}-${tag}-${name}.png` });
    })),
    names = [];
  // 이전 빌드는 정류장마다 묶음이 따로 있어서 자리를 거기서 읽는다. 조각이 둘이면 버스, 많으면 지하철.
  const places = await old.page.evaluate(() => {
    const group = globalThis.__hanbakwi.view.scene.getObjectByName("transit");
    return (group?.children ?? []).filter((c) => c.userData.transit)
      .map((c) => ({ at: [c.position.x, c.position.y, c.position.z], subway: c.children.length > 2 }));
  });
  const chosen = [...places.filter((p) => !p.subway).slice(0, 2), ...places.filter((p) => p.subway).slice(0, 2)];
  for (const [i, place] of chosen.entries()) {
    for (const turn of [0, 3]) {
      await Promise.all(pages.map(([, page]) => page.evaluate(({ at, turn }) => {
        const view = globalThis.__hanbakwi.view;
        // 앱은 이만큼 가까이 가지 못하게 막아 둔다. 비교하려고 잠깐 푼다.
        view.rig.controls.maxZoom = 400;
        view.rig.focus(view.camera.position.clone().set(at[0], at[1] + 1.5, at[2]), view.rig.zoomFor(24));
        for (let k = 0; k < turn; k++) view.rig.rotate();
      }, { at: place.at, turn })));
      const name = `${place.subway ? "subway" : "bus"}${i}-${turn}`;
      names.push(name);
      await shoot(name);
    }
  }
  await Promise.all(pages.map(([, page]) => follow(page)));
  for (let k = 0; k < 8; k++) {
    await Promise.all(pages.map(([, page]) => page.evaluate(() => globalThis.__hanbakwi.view.rig.rotate())));
    names.push(`turn${k}`);
    await shoot(`turn${k}`);
  }
  console.log(JSON.stringify({ complex: id, places: places.length, names, messages: [...old.messages(), ...fresh.messages()] }));
  await Promise.all([old.browser.close(), fresh.browser.close()]);
})();
