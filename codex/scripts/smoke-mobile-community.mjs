import assert from "node:assert/strict";
import { spawn } from "node:child_process";

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const { chromium, expect } = require(process.env.PLAYWRIGHT_TEST_MODULE ?? "playwright/test");
const root = fileURLToPath(new URL("../", import.meta.url));
const evidence = process.env.HANBAKWI_MOBILE_EVIDENCE;
const receiptKey = "hanbakwi-village-receipts-v1";
const postsPath = "/api/community/posts";
const receiptsPath = "/api/community/receipts/";
const viewport = { width: 390, height: 844 };

async function withServer(run) {
  const data = await mkdtemp(join(tmpdir(), "hanbakwi-mobile-"));
  // Do not inherit app configuration or credentials; always use the generated DB and port.
  const server = spawn(process.env.BUN_BINARY ?? "bun", ["--no-env-file", "server.ts"], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HANBAKWI_HOSTNAME: "127.0.0.1",
      HANBAKWI_PORT: "0",
      HANBAKWI_DATA_DIR: data,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = new Promise((resolve) => server.once("close", resolve));
  const ready = Promise.withResolvers();
  const timer = setTimeout(() => ready.reject(new Error("Local server startup timed out")), 10000);
  let output = "";
  let serverErrors = 0;
  server.stderr.on("data", () => serverErrors++);
  server.stdout.on("data", (chunk) => {
    output += chunk;
    const port = /한바퀴 ready: http:\/\/localhost:(\d+)/.exec(output)?.[1];
    if (port) ready.resolve(`http://127.0.0.1:${port}`);
  });
  server.once("error", ready.reject);
  server.once("close", () => ready.reject(new Error("Local server exited before readiness")));
  try {
    const origin = await ready.promise;
    clearTimeout(timer);
    await run(origin, join(data, "community.sqlite"));
    assert.equal(serverErrors, 0, "Unexpected local server stderr");
  } finally {
    clearTimeout(timer);
    server.kill();
    await closed;
    await rm(data, { recursive: true, force: true });
  }
}

function readPosts(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare("SELECT id, content, status, image FROM posts ORDER BY seq").all();
  } finally {
    db.close();
  }
}

function receipts(page) {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]"), receiptKey);
}

async function shot(page, label) {
  if (evidence) await page.screenshot({ path: join(evidence, `${label}.png`), timeout: 10000 });
}

const kindOf = (url) => new URL(url).pathname;
const isSubmit = (request) => request.method() === "POST" && kindOf(request.url()) === postsPath;
const isReceiptRead = (request) =>
  request.method() === "GET" && kindOf(request.url()).startsWith(receiptsPath);

function observe(promise) {
  // Closing the page after an earlier assertion must not mask that assertion.
  void promise.catch(() => {});
  return promise;
}

async function runFlow(browser, origin, dbPath, label, failOnce, image) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    hasTouch: label !== "desktop",
    isMobile: label !== "desktop",
    ...(label === "desktop" ? { viewport: { width: 1280, height: 900 } } : {}),
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const touch = (locator) => (label === "desktop" ? locator.click() : locator.tap());
  const stats = {
    posts: 0,
    receiptReads: 0,
    aborted: 0,
    outside: 0,
    jsErrors: 0,
    consoleErrors: 0,
  };
  const submitHeld = Promise.withResolvers();
  const submitRelease = Promise.withResolvers();
  const reloadHeld = Promise.withResolvers();
  const reloadRelease = Promise.withResolvers();
  let gateReceipt = false;
  // The only injected failure is one ordinary pre-server connection failure. No canned success.
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== origin) {
      stats.outside++;
      return route.abort("blockedbyclient");
    }
    if (isSubmit(request)) {
      stats.posts++;
      if (failOnce && stats.posts === 1) {
        stats.aborted++;
        return route.abort("connectionfailed");
      }
      submitHeld.resolve();
      await submitRelease.promise;
    }
    if (isReceiptRead(request)) {
      stats.receiptReads++;
      if (gateReceipt) {
        reloadHeld.resolve();
        await reloadRelease.promise;
      }
    }
    return route.continue();
  });
  await context.routeWebSocket("**/*", (socket) => {
    const url = new URL(socket.url());
    if (url.protocol === "ws:" && url.host === new URL(origin).host) socket.connectToServer();
    else {
      stats.outside++;
      socket.close();
    }
  });
  page.on("pageerror", () => stats.jsErrors++);
  page.on("console", (msg) => {
    if (msg.type() === "error" && !(isPostsError(msg) && failOnce)) stats.consoleErrors++;
  });
  function isPostsError(msg) {
    const url = msg.location().url;
    return url === `${origin}${postsPath}` && msg.text().includes("ERR_CONNECTION_FAILED");
  }
  const status = page.locator("#c-submit-status");
  const panel = page.getByRole("dialog", { name: "함께 만드는 동네" });
  const submit = panel.getByRole("button", { name: "검토 요청 보내기", exact: true });
  const place = `QA 합성 표지 · ${label}`;
  const body = "실제 위치나 관찰 사실이 아닌 자동 회귀 검증 전용 내용입니다.";
  const photo = panel.getByLabel("사진 첨부 · 선택");
  const nickname = panel.getByLabel("닉네임");
  const placeField = panel.getByLabel("어디인가요?");
  const bodyField = panel.getByLabel("관찰 내용 · 요청 내용");
  const dateField = panel.getByLabel("확인한 날짜");
  const consent = panel.getByRole("checkbox", { name: /직접 작성·촬영한 자료/ });
  const preview = panel.getByAltText("첨부할 사진 미리보기");
  const card = page.locator("#c-receipts .c-receipt");
  const feed = page.locator("#c-feed");
  const wait = { timeout: 12000 };
  const checkCard = async () => {
    await expect(card).toHaveCount(1, wait);
    await expect(card.getByRole("heading", { name: place })).toBeVisible();
    await expect(card.getByText(body, { exact: true })).toBeVisible();
    await expect(card.getByText("검토 대기", { exact: true })).toBeVisible();
    await expect(feed).toContainText("아직 공개된 이야기가 없어요", wait);
    await expect(feed).not.toContainText(place);
  };
  const openStories = () => touch(page.locator('[data-neighborhood="stories"]'));
  async function loaded() {
    await expect(page.locator('.v-stage[data-ready="true"] canvas')).toBeVisible(wait);
    assert.deepEqual(
      await page.evaluate(() => ({ width: innerWidth, height: innerHeight })),
      label === "desktop" ? { width: 1280, height: 900 } : viewport,
    );
  }
  try {
    await page.goto(origin);
    await loaded();
    await touch(page.getByRole("button", { name: "산책 시작", exact: true }));
    await expect(page.getByRole("button", { name: "잠시 멈추기", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
      wait,
    );
    await shot(page, `${label}-walk`);
    await touch(page.getByRole("button", { name: "사진·수정 제보", exact: true }));
    await expect(panel).toBeVisible(wait);
    await panel.getByLabel("제보 유형").selectOption("photo");
    await nickname.fill("QA 산책친구");
    await placeField.fill(place);
    await bodyField.fill(body);
    const date = await dateField.inputValue();
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
    await photo.setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: image });
    await expect(preview).toBeVisible();
    await expect.poll(() => preview.evaluate((img) => img.naturalWidth)).toBe(160);
    await touch(consent);
    await expect(consent).toBeChecked();

    const postRows = () => readPosts(dbPath);
    if (failOnce) {
      const failedPost = observe(page.waitForEvent("requestfailed", { predicate: isSubmit }));
      await touch(submit);
      assert.match((await failedPost).failure()?.errorText ?? "", /ERR_CONNECTION_FAILED/);
      await expect(status).toContainText("연결을 확인하고 다시 시도해 주세요", wait);
      await expect(status).not.toContainText("접수했어요");
      await expect(submit).toBeEnabled();
      await expect(nickname).toHaveValue("QA 산책친구");
      await expect(placeField).toHaveValue(place);
      await expect(bodyField).toHaveValue(body);
      await expect(dateField).toHaveValue(date);
      await expect(consent).toBeChecked();
      await expect(preview).toBeVisible();
      assert.equal(await photo.evaluate((input) => input.files[0]?.name), "synthetic.png");
      assert.equal((await receipts(page)).length, 0);
      assert.equal(postRows().length, 0);
      assert.equal(stats.posts, 1);
      await shot(page, `${label}-network-failure`);
    }

    const post = observe(page.waitForResponse((res) => isSubmit(res.request())));
    await touch(submit);
    await expect(panel.getByRole("button", { name: "보내는 중…" })).toBeDisabled(wait);
    await expect(status).not.toContainText("접수했어요");
    await expect.poll(() => stats.posts).toBe(failOnce ? 2 : 1);
    await submitHeld.promise;
    assert.equal((await receipts(page)).length, 0);
    assert.equal(postRows().length, 0);
    await shot(page, `${label}-pending`);
    const hiddenBelow = await status.evaluate((element) => {
      const scrollport = element.closest(".c-body");
      const bottom = scrollport.getBoundingClientRect().top + scrollport.clientHeight;
      return Math.max(0, Math.round(element.getBoundingClientRect().bottom - bottom));
    });
    assert.equal(hiddenBelow, 0, "Pending status is clipped below the dialog scrollport (px)");
    submitRelease.resolve();
    const submitted = await post;
    assert.equal(submitted.status(), 201);
    const { id } = await submitted.json();
    await expect(status).toContainText("접수했어요", wait);
    await expect(preview).toBeHidden();
    await expect(bodyField).toHaveValue("");
    const localReceipts = await receipts(page);
    assert.equal(localReceipts.length, 1);
    assert.ok(localReceipts[0].id === id, "Browser saved the server receipt");
    const stored = postRows();
    assert.equal(stored.length, 1);
    assert.ok(stored[0].id === id, "SQLite row matches server receipt");
    assert.equal(stored[0].status, "pending");
    const content = JSON.parse(stored[0].content);
    assert.deepEqual(
      [content.complex, content.kind, content.place, content.body],
      ["xi", "photo", place, body],
    );
    const metadata = await sharp(stored[0].image).metadata();
    assert.deepEqual([metadata.format, metadata.width, metadata.height], ["webp", 160, 120]);
    await shot(page, `${label}-confirmed`);

    const beforeReload = observe(page.waitForResponse((res) => isReceiptRead(res.request())));
    await touch(panel.getByRole("button", { name: "주민 이야기", exact: true }));
    assert.equal((await beforeReload).status(), 200);
    await checkCard();

    gateReceipt = true;
    await page.reload();
    await loaded();
    assert.equal(new URL(page.url()).origin, origin);
    const afterReload = observe(page.waitForResponse((res) => isReceiptRead(res.request())));
    await openStories();
    await expect(page.locator("#c-receipts")).toContainText("최근 접수증을 확인하고 있어요", wait);
    await expect.poll(() => stats.receiptReads).toBe(2);
    await reloadHeld.promise;
    await expect(card).toHaveCount(0);
    reloadRelease.resolve();
    const restored = await afterReload;
    assert.equal(restored.status(), 200);
    const receipt = await restored.json();
    assert.ok(receipt.id === id, "Restored server receipt matches the submitted report");
    assert.equal(receipt.photo, true);
    await checkCard();
    await card.scrollIntoViewIfNeeded();
    await shot(page, `${label}-receipt-reloaded`);
    assert.equal(postRows().length, 1, "Reload did not submit another photo");
    assert.deepEqual(stats, {
      posts: failOnce ? 2 : 1,
      receiptReads: 2,
      aborted: failOnce ? 1 : 0,
      outside: 0,
      jsErrors: 0,
      consoleErrors: 0,
    });
    console.info(
      JSON.stringify({
        label,
        ...stats,
        pendingStatusClippedPx: hiddenBelow,
        submitStatus: 201,
        receiptStatus: 200,
        rows: 1,
        photo: "webp 160x120",
        state: "pending",
      }),
    );
  } finally {
    submitRelease.resolve();
    reloadRelease.resolve();
    await context.close();
  }
}

if (evidence) await mkdir(evidence, { recursive: true });
const image = await sharp({
  create: { width: 160, height: 120, channels: 3, background: "#21897e" },
})
  .composite([
    {
      input: { create: { width: 56, height: 56, channels: 3, background: "#f4bc50" } },
      top: 32,
      left: 52,
    },
  ])
  .png()
  .toBuffer();
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
  console.info(`Chromium ${browser.version()}; fresh contexts and temporary SQLite databases`);
  await withServer((origin, db) => runFlow(browser, origin, db, "mobile-normal", false, image));
  await withServer((origin, db) => runFlow(browser, origin, db, "mobile-retry", true, image));
  await withServer((origin, db) => runFlow(browser, origin, db, "desktop", false, image));
} finally {
  await browser.close();
}
