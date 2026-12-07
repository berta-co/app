// The dev server run.ts drives: the real one with the image store in memory, so a walkthrough that uploads a picture never
// writes to the bucket (the browser gets the picture from run.ts, which answers for the media host).
import { memorySpace, setSpace } from "../src/media";

setSpace(memorySpace());
await import("../src/server");
