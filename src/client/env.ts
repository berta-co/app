import type { Env } from "./stores"

let current: Env | undefined
/** The page's environment (WebSocket URL, Firebase config, Dodo mode, MCP URL, product catalog): set once from the embedded state. */
export const setEnv = (e: Env): void => void (current = e)
export const env = (): Env => current!
