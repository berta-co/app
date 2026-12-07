// A throwaway local PostgreSQL (RAM disk, fsync off, schema from db.sql). Used by the test preload and the walkthrough runner.
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Starts the server and loads db.sql; `stop` shuts it down and removes its files. Needs the PostgreSQL server binaries. */
export const startThrowawayPg = async (): Promise<{ port: number; stop: () => Promise<void> }> => {
    const root = existsSync("/dev/shm") ? "/dev/shm" : tmpdir();
    const bins = ["/usr/lib/postgresql", "/usr/local/pgsql"].flatMap((d) =>
        existsSync(d) ? readdirSync(d).sort((a, b) => Number(b) - Number(a)).map((v) => join(d, v, "bin")) : [],
    );
    const bin = bins.find((b) => existsSync(join(b, "initdb")));
    if (!bin) throw new Error("a local PostgreSQL server is needed (initdb not found)");

    const dir = mkdtempSync(join(root, "berta-pg-"));
    // `stop` never runs, or never finishes, if this process is killed, bails or fails to load a test file. So a detached
    // shell (outside the process group Ctrl-C and `timeout` signal) waits for this process to exit, then removes what is left.
    Bun.spawn(
        [
            "sh", "-c",
            'while kill -0 "$1" 2>/dev/null; do sleep 1; done; [ -d "$3" ] || exit 0; "$2" -D "$3/data" -m immediate stop; rm -rf -- "$3"',
            "sh", String(process.pid), join(bin, "pg_ctl"), dir,
        ],
        { detached: true, stdio: ["ignore", "ignore", "ignore"] },
    ).unref();
    const port = 20000 + Math.floor(Math.random() * 20000);
    const run = async (cmd: string[]) => {
        const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
        const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
        if ((await p.exited) !== 0) throw new Error(`${cmd.join(" ")} failed:\n${out}${err}`);
    };
    await run([join(bin, "initdb"), "-D", join(dir, "data"), "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
    await run([
        join(bin, "pg_ctl"), "-D", join(dir, "data"), "-w", "-l", join(dir, "log"),
        "-o", `-p ${port} -k ${dir} -h 127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=100`,
        "start",
    ]);
    await run([join(bin, "psql"), "-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-f", "db.sql"]);
    return {
        port,
        stop: async () => {
            await run([join(bin, "pg_ctl"), "-D", join(dir, "data"), "-m", "immediate", "stop"]).catch(() => {});
            rmSync(dir, { recursive: true, force: true });
        },
    };
};
