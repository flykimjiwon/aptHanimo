// 이 폴더의 측정 스크립트가 함께 쓰는 것: 브라우저 열기, 단지 화면 열기.
// 앱에는 아직 측정용 손잡이가 없어서, 내려받는 묶음 파일에서 "#v-friend"를 찾아
// 그 자리에서 화면 객체를 globalThis.__session 으로 꺼낸다. 앱 코드는 바꾸지 않는다.
const { chromium } = require("playwright");

// 그래픽 카드가 없는 기계에서도 WebGL이 돌도록 소프트웨어 렌더러를 쓴다.
const ARGS = ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

async function open(base, query, { width = 1280, height = 800, scale = 1 } = {}) {
  const browser = await chromium.launch({ args: ARGS });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  const messages = [];
  page.on("pageerror", (error) => messages.push(`pageerror ${error.message.slice(0, 200)}`));
  page.on("console", (message) => {
    const kind = message.type();
    if (kind !== "error" && kind !== "warning") return;
    // 소프트웨어 렌더러가 화면을 읽을 때마다 내는 안내는 앱과 상관없다.
    if (/GL Driver Message|GPU stall/.test(message.text())) return;
    messages.push(`${kind} ${message.text().slice(0, 200)}`);
  });
  await page.route("**/assets/*.js", async (route) => {
    const answer = await route.fetch();
    const text = (await answer.text()).replace(
      /(["'`])#v-friend\1/,
      '(globalThis.__session=this,"#v-friend")',
    );
    await route.fulfill({ response: answer, body: text });
  });
  const started = Date.now();
  await page.goto(`${base}/?${query}`);
  await page.waitForSelector(".v-stage[data-ready=true]", { timeout: 150000 });
  const ready = Date.now() - started;
  await page.waitForTimeout(3000);
  return { browser, page, ready, messages: () => [...new Set(messages)] };
}

// 따라 걷는 화면으로 바꾼다.
async function follow(page) {
  await page.evaluate(() => globalThis.__session.follow());
  await page.waitForTimeout(3000);
}

module.exports = { open, follow };
