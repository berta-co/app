// The repository's star count for the home page badge. The server asks GitHub, so visitors' browsers never do.
import { Hono } from "hono"
import { GITHUB_STARS_TIMEOUT_MS, GITHUB_STARS_TTL_MS } from "./limits"

export const REPO = "berta-co/app"
export const REPO_URL = `https://github.com/${REPO}`

const askGitHub = async (): Promise<number | null> => {
    const res = await fetch(`https://api.github.com/repos/${REPO}`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "berta" },
        signal: AbortSignal.timeout(GITHUB_STARS_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const { stargazers_count } = (await res.json()) as { stargazers_count?: unknown }
    return typeof stargazers_count === "number" ? stargazers_count : null
}

let ask = askGitHub
let cached: { at: number; stars: Promise<number | null> } | null = null
let last: number | null = null

/** Tests: another source, and nothing remembered. */
export const setStarsFetch = (fetcher: typeof askGitHub) => {
    ask = fetcher
    cached = null
    last = null
}

/** At most one request to GitHub per GITHUB_STARS_TTL_MS, failed ones included (it limits anonymous callers). */
const starCount = () => {
    if (!cached || Date.now() - cached.at >= GITHUB_STARS_TTL_MS) {
        const stars = ask()
            .catch(() => null)
            .then((n) => (last = n ?? last))
        cached = { at: Date.now(), stars }
    }
    return cached.stars
}

export const githubStars = new Hono().get("/stars", async (c) => c.json({ stars: await starCount() }))
