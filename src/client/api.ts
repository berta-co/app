// Typed fetches for the dashboard: Hono RPC clients inferred from the server's route chains (type-only imports, nothing from the
// server is bundled), and `unwrap`, which turns a response into its JSON or an ApiError.
import { hc } from "hono/client"
import type { ApiType } from "../api-routes"
import type { DashApi } from "../dash-data"
import { createSyncFetch } from "./sync"

const options = { fetch: createSyncFetch() } // writes reload what they changed
export const api = hc<ApiType>("/api", options)
export const dashApi = hc<DashApi>("/dash", options)

/** A non-2xx answer: `code` is the server's `error` ("limit", "not_found", ...), `message` its `message` when it has one. */
export class ApiError extends Error {
    constructor(
        public status: number,
        public code: string,
        message: string,
        public body: unknown = undefined,
    ) {
        super(message)
    }
}

type ResponseLike<T> = { ok: boolean; status: number; redirected?: boolean; url?: string; json(): Promise<T> }
// A route answers with a union of responses (one per status): take the bodies of all of them, minus the error ones.
type Success<R> = Exclude<R extends ResponseLike<infer T> ? T : never, { error: unknown }>

/**
 * The JSON of a 2xx response (error bodies are excluded from the type). Anything else throws an `ApiError`. An expired session shows up
 * as a 401 or as the fetch having followed a redirect to the login page: that calls `onLoggedOut` (reload, which shows the login page)
 * and throws `logged_out`.
 */
export async function unwrap<R extends ResponseLike<unknown>>(res: R, opts: { onLoggedOut?: () => void } = {}): Promise<Success<R>> {
    if (res.status === 401 || (res.redirected && /\/login(\?|$)/.test(res.url ?? ""))) {
        ;(opts.onLoggedOut ?? (() => location.reload()))()
        throw new ApiError(401, "logged_out", "Your session expired. Please log in again.")
    }
    if (res.ok) return (await res.json()) as Success<R>
    const body = (await res.json().catch(() => undefined)) as { error?: string; message?: string } | undefined
    const code = typeof body?.error === "string" ? body.error : `http_${res.status}`
    throw new ApiError(res.status, code, body?.message ?? code, body)
}
