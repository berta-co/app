// Makes a chosen picture fit the upload limits before it is sent: a large or heavy one is scaled down and re-encoded here.
import { IMAGE_MAX_BYTES, IMAGE_MAX_SIDE } from "../limits"

/** What the server accepts (src/media.ts). */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"]
const QUALITIES = [0.9, 0.8, 0.7, 0.6, 0.5]

/** A picture that cannot be uploaded; `reason` as the server words it. */
export class RefusedImage extends Error {
    constructor(readonly reason: "too_big" | "invalid") {
        super(reason)
    }
}

/** A decoded picture, upright. */
export type Picture = { width: number; height: number; encode(width: number, height: number, quality: number): Promise<Blob>; close(): void }

/** JPEG on white: every browser can encode it, and it is what WhatsApp gets anyway. */
async function openPicture(file: Blob): Promise<Picture> {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    return {
        width: bitmap.width,
        height: bitmap.height,
        encode: (width, height, quality) => {
            const canvas = Object.assign(document.createElement("canvas"), { width, height })
            const g = canvas.getContext("2d")!
            g.fillStyle = "#fff"
            g.fillRect(0, 0, width, height)
            g.imageSmoothingQuality = "high"
            g.drawImage(bitmap, 0, 0, width, height)
            return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new RefusedImage("invalid"))), "image/jpeg", quality))
        },
        close: () => bitmap.close(),
    }
}

/** The file itself if it is within the limits, otherwise a smaller JPEG of it. */
export async function fitImage(file: Blob, open: (file: Blob) => Promise<Picture> = openPicture): Promise<Blob> {
    const picture = await open(file).catch(() => {
        throw new RefusedImage("invalid")
    })
    try {
        const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(picture.width, picture.height))
        if (scale === 1 && file.size <= IMAGE_MAX_BYTES && IMAGE_TYPES.includes(file.type)) return file
        const width = Math.max(1, Math.round(picture.width * scale))
        const height = Math.max(1, Math.round(picture.height * scale))
        for (const quality of QUALITIES) {
            const out = await picture.encode(width, height, quality)
            if (out.size <= IMAGE_MAX_BYTES) return out
        }
        throw new RefusedImage("too_big")
    } finally {
        picture.close()
    }
}
