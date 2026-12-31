// 보존하는 화면 세 곳을 열어 오류와 경고를 모으고 한 장씩 찍는다.
//   node pages.cjs http://localhost:5188 out/base
const { chromium } = require("playwright");

(async () => {
  const [base, out] = process.argv.slice(2);
  const browser = await chromium.launch({
    args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  for (const path of ["world.html?complex=xi", "island.html", "style-lab.html"]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const messages = [];
    page.on("pageerror", (error) => messages.push(`pageerror ${error.message.slice(0, 200)}`));
    page.on("console", (message) => {
      const kind = message.type();
      if (kind !== "error" && kind !== "warning") return;
      if (/GL Driver Message|GPU stall/.test(message.text())) return;
      messages.push(`${kind} ${message.text().slice(0, 200)}`);
    });
    await page.goto(`${base}/${path}`, { waitUntil: "load" });
    await page.waitForTimeout(6000);
    const name = path.split(".")[0];
    await page.screenshot({ path: `${out}-${name}.png` });
    console.log(JSON.stringify({ path, messages: [...new Set(messages)] }));
    await page.close();
  }
  await browser.close();
})();
