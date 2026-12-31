// 육교·지하보도가 화면에 어떻게 그려지는지 가까이에서 찍는다.
//   node spans.cjs http://localhost:5188 <단지> <그림 앞머리> [개수]
// 조각마다 가운데를 비스듬히 보고 한 장씩 찍고, 무엇이 몇 개 있는지 한 줄로 적는다.
const { open } = require("./browser.cjs");

(async () => {
  const [base, id, out, most = "4"] = process.argv.slice(2);
  const { browser, page, messages } = await open(base, `complex=${id}&theme=garden&walkers=couple`);
  const pieces = await page.evaluate(() => {
    const session = globalThis.__hanbakwi;
    return session.streets.spans.pieces.map((piece) => {
      const mid = piece.line[Math.floor(piece.line.length / 2)];
      return { kind: piece.kind, span: piece.span, way: piece.way, length: Math.round(piece.length), top: piece.top, rise: piece.rise, ramp: piece.ramp, mid };
    });
  });
  const count = (kind) => pieces.filter((p) => p.kind === kind).length;
  const shown = [];
  for (const kind of ["deck", "underpass"]) {
    for (const piece of pieces.filter((p) => p.kind === kind).sort((a, b) => b.length - a.length).slice(0, Number(most))) {
      const drawn = await page.evaluate(({ mid, length }) => {
        const session = globalThis.__hanbakwi, view = session.view;
        // 그 자리까지 땅을 그리게 한 뒤 가까이 간다.
        session.reach({ minX: mid[0] - 90, maxX: mid[0] + 90, minZ: mid[1] - 90, maxZ: mid[1] + 90 });
        view.rig.controls.maxZoom = 400;
        const y = session.surface?.heightAt(mid) ?? 0;
        view.rig.focus(view.camera.position.clone().set(mid[0], y + 2, mid[1]), view.rig.zoomFor(Math.max(36, length * 1.1)));
        view.render();
        return Boolean(view.scene.getObjectByName("street-spans"));
      }, piece);
      await page.waitForTimeout(1500);
      const file = `${out}-${kind}-${piece.way}.png`;
      await page.locator(".v-stage canvas").first().screenshot({ path: file });
      shown.push({ kind, way: piece.way, length: piece.length, top: piece.top, rise: piece.rise, ramp: piece.ramp.map((r) => Math.round(r * 10) / 10), drawn, file });
    }
  }
  console.log(JSON.stringify({ complex: id, decks: count("deck"), stairs: count("stairs"), underpasses: count("underpass"), shown, messages: messages() }, null, 1));
  await browser.close();
})();
