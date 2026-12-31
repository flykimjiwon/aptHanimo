// 단지 화면을 조감과 따라 걷기로 한 장씩 찍고, 뜨는 데 걸린 시간과 경고를 적는다.
//   node shots.cjs http://localhost:5188 xi out/base-xi [theme=garden&walkers=couple]
// 두 빌드를 비교할 때는 같은 인자로 주소만 바꿔 두 번 찍고 diff.mjs로 잰다.
const { open, follow } = require("./browser.cjs");

(async () => {
  const [base, complex, out, query = "theme=garden&walkers=couple"] = process.argv.slice(2);
  const { browser, page, ready, messages } = await open(base, `complex=${complex}&${query}`);
  const stage = page.locator(".v-stage canvas");
  await stage.screenshot({ path: `${out}-over.png` });
  await follow(page);
  await stage.screenshot({ path: `${out}-walk.png` });
  console.log(JSON.stringify({ complex, ready, messages: messages() }));
  await browser.close();
})();
