/**
 * Smart Build Wrapper:
 * - On Render backend nodes (RENDER=true): skips heavy 3,944-module Vite frontend bundle to prevent
 *   512MB Free-Tier OOM crashes & build timeouts (frontend is served from Cloudflare Pages).
 * - On Cloudflare Pages (CF_PAGES=1) and local dev: executes full `vite build` normally.
 * - Override on Render if ever needed by setting FORCE_VITE_BUILD=1.
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const isRender = String(process.env.RENDER || "").toLowerCase() === "true";
const forceVite = String(process.env.FORCE_VITE_BUILD || "") === "1";

if (isRender && !forceVite) {
  console.log(
    "[SMART-BUILD] Render backend environment detected (RENDER=true). Skipping Vite frontend build (hosted on Cloudflare Pages) for fast, OOM-free API deploy."
  );
  process.exit(0);
}

const viteCliPath = path.join(__dirname, "..", "..", "node_modules", "vite", "bin", "vite.js");
const args = process.argv.slice(2);
const viteArgs = args.length > 0 ? args : ["build"];

const result = fs.existsSync(viteCliPath)
  ? spawnSync(process.execPath, [viteCliPath, ...viteArgs], { stdio: "inherit" })
  : spawnSync("npx", ["vite", ...viteArgs], {
      stdio: "inherit",
      shell: process.platform === "win32",
    });

if (result.error) {
  console.error("[SMART-BUILD] Failed to start Vite build:", result.error.message);
  process.exit(1);
}

process.exit(typeof result.status === "number" ? result.status : 1);
