// The session recorder, a bundle of its own (public/build/record.js) that the dashboard loads only when the server says
// this visitor may be recorded (src/recording.ts).
import posthog from "posthog-js/dist/module.no-external"
import "posthog-js/dist/posthog-recorder"
import { recordOptions } from "./record-options"

export function record(token: string, host: string): void {
    posthog.init(token, recordOptions(host))
}
