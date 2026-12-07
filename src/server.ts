import { reportError } from "./discord";
import { webServer } from "./web-server";

const server = Bun.serve(webServer(Number(process.env.PORT ?? 3000)));
console.log(`berta.co web listening on ${server.url}`);

// Anything that escapes a handler: alert the owner, keep serving (as Bun does by default).
process.on("uncaughtException", (e) => (console.error("uncaught exception:", e), reportError("web process", e)));
process.on("unhandledRejection", (e) => (console.error("unhandled rejection:", e), reportError("web process", e)));
