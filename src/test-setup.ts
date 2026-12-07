// bunfig.toml preload: runs once before the whole `bun test` run.
// 1. Starts a throwaway local Postgres (src/throwaway-pg.ts) and exports TEST_PG_PORT, which db.ts uses instead of the live
//    database. Skipped when TEST_PG_PORT is already set.
// 2. Registers one global teardown (see `cleanup` in test-util.ts) and stops the server.
import { afterAll } from "bun:test";
import { startThrowawayPg } from "./throwaway-pg";

let stop = async () => {};

if (!process.env.TEST_PG_PORT) {
    const pg = await startThrowawayPg();
    process.env.TEST_PG_PORT = String(pg.port);
    stop = pg.stop;
}

const { cleanup } = await import("./test-util");

afterAll(async () => {
    await cleanup();
    await stop();
});
