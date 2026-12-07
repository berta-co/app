// What to tell the user when a template picture was not uploaded or removed.
import type { Translation } from "../i18n"
import { ApiError } from "./api"
import { RefusedImage } from "./fit-image"

type Words = Translation["dash"]["templates"]["imageErrors"]

/** A picture refused here or by the server's `reason`; anything else means the request did not get through. */
export function imageError(e: unknown, words: Words): string {
    if (e instanceof RefusedImage) return words[e.reason]
    if (!(e instanceof ApiError)) return words.upload
    if (e.status === 413) return words.too_big
    if (e.code !== "invalid_image") return words.upload
    const reason = (e.body as { reason?: string } | undefined)?.reason
    return reason && Object.hasOwn(words, reason) ? words[reason as keyof Words] : words.invalid
}
