// bun scripts/blog-schema.ts — writes docs/blog-post.schema.json from src/blog/schema.ts.
import { blogJsonSchema } from "../src/blog/schema"

await Bun.write(new URL("../docs/blog-post.schema.json", import.meta.url), JSON.stringify(blogJsonSchema(), null, 2) + "\n")
console.log("wrote docs/blog-post.schema.json")
