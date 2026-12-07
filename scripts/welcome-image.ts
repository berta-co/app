// Uploads the shared welcome image (assets/welcome.png) to the Space. Its name is the hash of the encoded bytes, so after
// changing the picture (or a sharp upgrade that encodes differently) put the printed hash in config.media.welcome.
import { config } from "../config"
import { encodeImage, mediaHash, mediaKey, space } from "../src/media"

const avif = await encodeImage(new Uint8Array(await Bun.file(new URL("../assets/welcome.png", import.meta.url)).arrayBuffer()))
const image = { hash: mediaHash(avif), type: "avif" as const }
await space.put(mediaKey(image), avif)
console.log(`uploaded ${mediaKey(image)}`)
if (mediaKey(image) !== mediaKey(config.media.welcome)) console.error(`config.media.welcome is ${mediaKey(config.media.welcome)}: update it`)
process.exit(0)
