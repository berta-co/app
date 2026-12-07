import { queuedOf } from "../schedule-view"
import { stores } from "../stores"
import { PreviewGrid } from "./PreviewGrid"

/** Every queued message ordered by send time. */
export function Queue() {
    const schedules = stores.schedules.use().data ?? []
    const zone = stores.me.use().data?.timezone ?? "UTC"
    return (
        <div class="group">
            <PreviewGrid queued={queuedOf(schedules)} zone={zone} />
        </div>
    )
}
