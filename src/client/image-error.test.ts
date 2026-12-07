import { expect, test } from "bun:test"
import { en } from "../i18n/en"
import { ApiError } from "./api"
import { RefusedImage } from "./fit-image"
import { imageError } from "./image-error"

const words = en.dash.templates.imageErrors
const refused = (reason?: string) => new ApiError(400, "invalid_image", "english", { error: "invalid_image", reason })

test("a refused picture says why, in the user's language", () => {
    for (const reason of ["too_big", "format", "dimensions", "invalid"] as const) expect(imageError(refused(reason), words)).toBe(words[reason])
})

test("an unknown reason is an unreadable picture, never the server's English", () => {
    expect(imageError(refused(), words)).toBe(words.invalid)
    expect(imageError(refused("toString"), words)).toBe(words.invalid)
})

test("a picture the browser could not make fit says why", () => {
    expect(imageError(new RefusedImage("too_big"), words)).toBe(words.too_big)
    expect(imageError(new RefusedImage("invalid"), words)).toBe(words.invalid)
})

test("a request that did not get through asks to try again", () => {
    expect(imageError(new TypeError("Failed to fetch"), words)).toBe(words.upload)
    expect(imageError(new ApiError(500, "internal", "internal"), words)).toBe(words.upload)
    expect(imageError(new ApiError(413, "http_413", "http_413"), words)).toBe(words.too_big)
})
