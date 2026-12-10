import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(
  here,
  "../wasm/target/wasm32-unknown-unknown/release/wide_md_wasm.wasm"
);

if (!fs.existsSync(wasmPath)) {
  console.error(
    `missing wasm module at ${wasmPath}; run the wasm build first (see scripts/build-wasm.sh)`
  );
  process.exit(1);
}

const wasmBytes = fs.readFileSync(wasmPath);
const wasmBase64 = wasmBytes.toString("base64");

const result = await esbuild.build({
  entryPoints: [path.resolve(here, "src/main.ts")],
  bundle: true,
  external: ["obsidian"],
  format: "cjs",
  target: "es2022",
  outfile: path.resolve(here, "main.js"),
  minify: true,
  define: {
    "process.env.NODE_ENV": '"production"',
    __WASM_BASE64__: JSON.stringify(wasmBase64),
  },
  logLevel: "info",
});

if (result.errors.length > 0) {
  process.exit(1);
}

console.log(`wasm module: ${(wasmBytes.length / 1024).toFixed(1)} KiB`);
console.log("bundle written to main.js");