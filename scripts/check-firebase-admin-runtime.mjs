// Run after `npm run build`. Load the actual Next.js artifacts without calling
// handlers, initializing credentials, or making Firebase/Stripe requests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const result = spawnSync(process.execPath, [
  "--no-experimental-require-module",
  "-e",
  `(async () => {
    for (const route of ["billing/access", "stripe/checkout", "stripe/portal", "stripe/webhook", "cron/review-notifications"]) {
      await require("./.next/server/app/api/" + route + "/route.js");
      console.log(route + ": loaded without require(ESM)");
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });`,
], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", timeout: 30_000 });

assert.ifError(result.error);
assert.equal(result.status, 0, result.stderr || result.stdout);
process.stdout.write(result.stdout);
