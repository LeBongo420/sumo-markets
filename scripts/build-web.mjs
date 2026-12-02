// Bundles web/src/app.js (+ @coral-xyz/anchor, @solana/web3.js) into one static web/app.js.
import { build } from "esbuild";
await build({
  entryPoints: ["web/src/app.js"],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  outfile: "web/app.js",
  inject: ["scripts/buffer-shim.js"],
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
  logLevel: "info",
});
