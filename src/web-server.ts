// The options of the web app's Bun.serve (src/server.ts starts it).
import app from "./app";
import { REQUEST_MAX_BYTES } from "./limits";

/** Bun's own default would read bodies of up to 128 MB into memory, also on routes that need no login. */
export const webServer = (port: number) => ({ port, fetch: app.fetch, maxRequestBodySize: REQUEST_MAX_BYTES });
