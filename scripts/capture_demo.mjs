/**
 * Automated Cloud Playwright QA, 4x 1440x900 HD Screenshot Capture & Walkthrough Video Recorder.
 * Runs inside GitHub Actions CI against the built preview server (0% local CPU!).
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const URL = process.env.PREVIEW_URL || "http://127.0.0.1:4173/tailrisk-solana/";
const SHOT_DIR = path.resolve("docs/screenshots");
const VID_DIR = path.resolve("tmp/demo_video");
fs.mkdirSync(SHOT_DIR, { recursive: true });
fs.mkdirSync(VID_DIR, { recursive: true });

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: VID_DIR, size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  console.log(`[QA] Opening ${URL} ...`);
  await page.goto(URL, { waitUntil: "networkidle", timeout: 45_000 });
  await page.waitForTimeout(4500);

  // Click JUP preset for a deep, multi-pool institutional showcase on Tab 1 and wait for OHLCV candlesticks
  const jupBtn = page.getByRole("button", { name: "JUP", exact: true });
  if (await jupBtn.count()) {
    await jupBtn.first().click();
    await page.waitForTimeout(6500);
  }
  await page.screenshot({ path: path.join(SHOT_DIR, "01-execution-desk.png"), fullPage: false });
  console.log("[SHOT] 01-execution-desk.png captured");

  // Scroll slightly for video demo clarity
  await page.mouse.wheel(0, 320);
  await page.waitForTimeout(2500);
  await page.mouse.wheel(0, -320);
  await page.waitForTimeout(1000);

  // Tab 2: Solana CLMM LP Planner
  await page.getByRole("button", { name: /2\. Solana CLMM LP Planner/i }).click();
  await page.waitForTimeout(3500);
  await page.screenshot({ path: path.join(SHOT_DIR, "02-clmm-planner.png"), fullPage: false });
  console.log("[SHOT] 02-clmm-planner.png captured");

  // Tab 3: Live Solana Wallet VaR & Stress Desk
  await page.getByRole("button", { name: /3\. Live Solana Wallet VaR/i }).click();
  await page.waitForTimeout(5500);
  await page.screenshot({ path: path.join(SHOT_DIR, "03-wallet-var-desk.png"), fullPage: false });
  console.log("[SHOT] 03-wallet-var-desk.png captured");

  // Tab 4: Long-Tail OHLCV Backtest Lab
  await page.getByRole("button", { name: /4\. Long-Tail OHLCV Backtest Lab/i }).click();
  await page.waitForTimeout(3500);
  await page.screenshot({ path: path.join(SHOT_DIR, "04-backtest-lab.png"), fullPage: false });
  console.log("[SHOT] 04-backtest-lab.png captured");

  const videoPath = await page.video()?.path();
  await context.close();
  await browser.close();

  console.log(`[QA] Console errors: ${consoleErrors.length}`);
  if (consoleErrors.length > 0) {
    console.log("CONSOLE_ERRORS:", consoleErrors);
  }
  if (videoPath && fs.existsSync(videoPath)) {
    const dest = path.join(VID_DIR, "tailrisk_demo.webm");
    fs.copyFileSync(videoPath, dest);
    console.log(`[VIDEO] Saved ${dest} (${fs.statSync(dest).size} bytes)`);
  }
}

main().catch((e) => {
  console.error("QA FAILED:", e);
  process.exit(1);
});
