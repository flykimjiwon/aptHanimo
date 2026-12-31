// 육교를 건너는 길을 실제로 걸어 본다.
//   node span-walk.cjs http://localhost:5188 <단지> <그림 앞머리>
// 목적지 가운데 육교나 지하보도를 지나는 길을 찾아, 걷는 사람이 다리 위에 있을 때의 높이와
// 화면을 남긴다. 다리 위에서 발이 땅보다 3m 넘게 높지 않으면 1로 끝난다.
const { open } = require("./browser.cjs");

(async () => {
  const [base, id, out] = process.argv.slice(2);
  const { browser, page, messages } = await open(base, `complex=${id}&theme=garden&walkers=couple`);
  const trips = await page.evaluate(() => {
    const session = globalThis.__hanbakwi;
    return session.destinations().map((item) => ({
      id: item.id,
      name: item.name,
      metres: Math.round(item.walk.metres),
      climb: Math.round(item.walk.climb),
      bridges: item.walk.bridges,
      tunnels: item.walk.tunnels,
    }));
  });
  const over = trips.filter((trip) => trip.bridges > 0),
    under = trips.filter((trip) => trip.tunnels > 0),
    report = { complex: id, trips: trips.length, overBridge: over.length, throughUnderpass: under.length, walked: null, messages: [] };
  const trip = over.sort((a, b) => a.metres - b.metres)[0];
  if (trip) {
    const found = await page.evaluate((tripId) => {
      const session = globalThis.__hanbakwi;
      session.startTrip(tripId);
      const actor = session.actor, levels = session.levels, trail = actor.trail;
      // 다리 위에서 가장 높은 곳까지 걸은 거리.
      let best = null;
      for (let at = 0; at <= trail.length; at += 0.5) {
        const y = levels?.(at);
        if (y == null) continue;
        const p = trail.at(at), ground = session.surface?.heightAt([p.x, p.z]) ?? 0;
        if (!best || y - ground > best.above) best = { at, above: y - ground };
      }
      return best && { ...best, length: trail.length, summary: document.querySelector(".v-trip, #v-trip, [data-trip]")?.textContent ?? "" };
    }, trip.id);
    if (found) {
      // 그 자리까지 실제로 걷게 한다(빠르게).
      await page.evaluate(() => { globalThis.__hanbakwi.actor.rate = 16; });
      const started = Date.now();
      let state = null;
      while (Date.now() - started < 240000) {
        state = await page.evaluate(() => {
          const session = globalThis.__hanbakwi, actor = session.actor, p = actor.group.position;
          return { progress: actor.progress, y: p.y, ground: session.surface?.heightAt([p.x, p.z]) ?? 0 };
        });
        if (state.progress >= found.at - 1.5) break;
        await page.waitForTimeout(150);
      }
      await page.evaluate(() => { const s = globalThis.__hanbakwi; s.actor.rate = 1; s.actor.pause?.(); });
      await page.waitForTimeout(900);
      state = await page.evaluate(() => {
        const session = globalThis.__hanbakwi, actor = session.actor, p = actor.group.position;
        return { progress: Math.round(actor.progress), y: Math.round(p.y * 100) / 100, ground: Math.round((session.surface?.heightAt([p.x, p.z]) ?? 0) * 100) / 100 };
      });
      await page.screenshot({ path: `${out}-on-bridge.png` });
      for (let i = 0; i < 2; i++) await page.evaluate(() => globalThis.__hanbakwi.view.rig.rotate(1));
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${out}-on-bridge-turned.png` });
      report.walked = { trip, highestAt: Math.round(found.at), expectedAbove: Math.round(found.above * 100) / 100, state, text: await page.locator("body").innerText().then((t) => (t.match(/[^\n]*육교[^\n]*/g) ?? []).slice(0, 4)) };
    }
  }
  report.messages = messages();
  console.log(JSON.stringify(report, null, 1));
  await browser.close();
  if (trip && !(report.walked && report.walked.state.y - report.walked.state.ground > 3)) process.exit(1);
})();
