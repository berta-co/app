import { defineConfig, loadEnv } from "vite";
import devServer from "@hono/vite-dev-server";

// Run with `bun run dev` (vite under the Bun runtime, so bun:sqlite/Bun.SQL work).
// @hono/vite-dev-server injects a client script that reloads the browser on change.
export default defineConfig(({ mode }) => {
    // Server code reads secrets from process.env, but Vite only exposes VITE_* vars, so load .env ourselves
    // (without overriding anything already set in the shell).
    for (const [k, v] of Object.entries(loadEnv(mode, process.cwd(), ""))) process.env[k] ??= v;
    return { plugins: [devServer({ entry: "src/app.tsx" })] };
});
