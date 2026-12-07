import { expect, test } from "bun:test"
import { ApiError, api, dashApi, unwrap } from "./api"

type Fake = { ok: boolean; status: number; redirected?: boolean; url?: string; json: () => Promise<unknown> }
const fake = (status: number, body: unknown, extra: Partial<Fake> = {}): Fake => ({ ok: status >= 200 && status < 300, status, json: async () => body, ...extra })

test("a 2xx response returns its JSON", async () => {
    expect(await unwrap(fake(200, { a: 1 }))).toEqual({ a: 1 })
    expect(await unwrap(fake(201, [1, 2]))).toEqual([1, 2])
})

test("a limit error becomes an ApiError with the status, code and fields", async () => {
    const err: any = await unwrap(fake(429, { error: "limit", resource: "contacts", limit: 50 })).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 429, code: "limit", message: "limit" })
    expect(err.body).toEqual({ error: "limit", resource: "contacts", limit: 50 })
})

test("the server's message wins over the code", async () => {
    const err: any = await unwrap(fake(400, { error: "invalid_image", message: "too big" })).catch((e) => e)
    expect(err).toMatchObject({ status: 400, code: "invalid_image", message: "too big" })
})

test("a non-JSON error body still gives an ApiError, never a parse error", async () => {
    const err: any = await unwrap({ ok: false, status: 502, json: async () => Promise.reject(new SyntaxError("Unexpected token <")) }).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 502, code: "http_502" })
})

test("an expired session (redirect to the login page, or 401) logs out once and throws logged_out", async () => {
    for (const res of [fake(200, "<html>login</html>", { redirected: true, url: "http://x/login" }), fake(401, { error: "unauthorized" })]) {
        let calls = 0
        const err: any = await unwrap(res, { onLoggedOut: () => void calls++ }).catch((e) => e)
        expect(calls).toBe(1)
        expect(err).toBeInstanceOf(ApiError)
        expect(err.code).toBe("logged_out")
    }
})

test("a redirect that is not to the login page is not a logout", async () => {
    let calls = 0
    expect(await unwrap(fake(200, { ok: true }, { redirected: true, url: "http://x/api/elsewhere" }), { onLoggedOut: () => void calls++ })).toEqual({ ok: true })
    expect(calls).toBe(0)
})

// Compile-time checks (bun run typecheck): responses are typed from the server routes.
test("typed clients exist", () => {
    const _types = async () => {
        const contacts: { contact_id: number; name: string }[] = await unwrap(await api.contacts.$get())
        const credits: { balance: number; granted: number; low: boolean } = await unwrap(await dashApi.credits.$get())
        // @ts-expect-error balance is a number, not a string
        const bad: string = (await unwrap(await dashApi.credits.$get())).balance
        void [contacts, credits, bad]
    }
    void _types
    expect(typeof api.contacts.$get).toBe("function")
    expect(typeof dashApi.credits.$get).toBe("function")
})
