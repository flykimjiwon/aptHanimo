// 층에서 보는 조망: 동과 층을 골라 숫자·부채꼴·창가 그림이 나오는지 본다.
//   node outlook.cjs <base> <출력 접두어> [단지] [폭] [높이] [동 이름]
const { open } = require("./browser.cjs");
(async () => {
  const [base, prefix, id = "xi", width = "1280", height = "800", wanted = ""] = process.argv.slice(2);
  const out = prefix ?? require("node:path").join(require("node:os").tmpdir(), "outlook");
  const { browser, page, messages } = await open(base, `complex=${id}&theme=garden`, {
    width: Number(width),
    height: Number(height),
    scale: Number(width) < 600 ? 2 : 1,
  });
  await page.waitForTimeout(3000);
  await page.locator("#v-out > summary").click();
  const options = await page.locator("#v-out-building option").evaluateAll((all) => all.map((o) => [o.value, o.textContent]));
  const pick = options.find((o) => o[1] === wanted) ?? options[Math.min(2, options.length - 1)];
  await page.locator("#v-out-building").selectOption(pick[0]);
  await page.waitForTimeout(1500);
  const read = () =>
    page.evaluate(() => {
      const canvas = document.querySelector("#v-out-picture canvas"),
        context = canvas?.getContext("2d"),
        data = context ? context.getImageData(0, 0, canvas.width, canvas.height).data : [],
        seen = new Set();
      // 그림이 한 가지 색으로만 찼는지(아무것도 안 그려졌는지) 본다.
      for (let i = 0; i < data.length; i += 4 * 97) seen.add(`${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`);
      return {
        floor: document.querySelector("#v-out-floor").value,
        max: document.querySelector("#v-out-floor").max,
        label: document.querySelector("#v-out-floor-value").textContent,
        text: document.querySelector("#v-out-text").textContent,
        brief: document.querySelector("#v-out-brief").textContent,
        bars: document.querySelectorAll("#v-out-bars span").length,
        faces: [...document.querySelectorAll("#v-out-faces button")].map((b) => b.textContent),
        picture: canvas ? [canvas.width, canvas.height, seen.size] : null,
        level: document.querySelector(".v-out-level")?.style.top ?? null,
        fan: Boolean(globalThis.__hanbakwi.view.scene.getObjectByName("outlook-fan")),
        page: document.documentElement.scrollWidth,
      };
    });
  const set = async (value) => {
    await page.locator("#v-out-floor").evaluate((input, v) => {
      input.value = String(v);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
    await page.waitForTimeout(700);
  };
  const steps = [];
  const middle = await read();
  steps.push(middle);
  await page.locator(".v-stage").scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.locator(".v-stage").screenshot({ path: `${out}-${id}-stage.png` });
  await page.locator("#v-out").scrollIntoViewIfNeeded();
  await page.locator("#v-out").screenshot({ path: `${out}-${id}-panel.png` });
  // 면이 둘이면 다른 면도 본다.
  const faces = page.locator("#v-out-faces button");
  if ((await faces.count()) > 1) {
    await faces.nth(1).click();
    await page.waitForTimeout(900);
    steps.push({ face: 2, pressed: await faces.nth(1).getAttribute("aria-pressed"), ...(await read()) });
    await page.locator(".v-stage").screenshot({ path: `${out}-${id}-stage-2.png` });
  }
  for (const floor of [1, Number(middle.max)]) {
    await set(floor);
    steps.push(await read());
    await page.locator("#v-out").screenshot({ path: `${out}-${id}-panel-${floor}.png` });
  }
  // 층 조절은 글쇠로도 된다.
  await page.locator("#v-out-floor").focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(600);
  const keyed = (await read()).floor;
  await page.locator("#v-out-clear").click();
  await page.waitForTimeout(400);
  const cleared = await page.evaluate(() => ({
    fan: Boolean(globalThis.__hanbakwi.view.scene.getObjectByName("outlook-fan")),
    hidden: document.querySelector("#v-out-result").hidden,
    disabled: document.querySelector("#v-out-floor").disabled,
  }));
  const status = await page.locator("#v-status").textContent().catch(() => null);
  console.log(JSON.stringify({ id, status, picked: pick[1], count: options.length - 1, steps, keyed, cleared, messages: messages() }, null, 1));
  await browser.close();
})();
