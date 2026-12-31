// 이 폴더의 측정 스크립트가 함께 쓰는 것: 브라우저 열기, 단지 화면 열기.
// 주소에 probe 를 붙이면 앱이 화면 객체를 globalThis.__hanbakwi 로 내놓는다.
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
  const started = Date.now();
  await page.goto(`${base}/?${query}&probe`);
  await page.waitForSelector(".v-stage[data-ready=true]", { timeout: 150000 });
  const ready = Date.now() - started;
  await page.waitForTimeout(3000);
  return { browser, page, ready, messages: () => [...new Set(messages)] };
}

// 따라 걷는 화면으로 바꾼다.
async function follow(page) {
  await page.evaluate(() => globalThis.__hanbakwi.follow());
  await page.waitForTimeout(3000);
}

module.exports = { open, follow };
