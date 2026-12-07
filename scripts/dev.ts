// `bun run dev`: the client bundle in watch mode next to the Vite dev server (the bundle is served from public/build).
const common = { stdin: "inherit", stdout: "inherit", stderr: "inherit" } as const
const build = Bun.spawn(["bun", "run", "build:client", "--watch"], common)
const vite = Bun.spawn(["bunx", "--bun", "vite"], common)
const stop = () => {
    build.kill()
    vite.kill()
}
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
await Promise.race([build.exited, vite.exited])
stop()
