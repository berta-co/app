import { Trash2 } from "lucide"
import { tr } from "../i18n"
import { Icon } from "./Icon"

/** The delete button everywhere in the dashboard: a red trash icon, labelled for screen readers and as a tooltip. In `.actions` it sits at the end, apart from the rest. */
export function TrashButton({ onClick }: { onClick: () => void }) {
    const text = tr().common.delete
    return (
        <button type="button" class="danger icon-only delete" aria-label={text} title={text} onClick={onClick}>
            <Icon icon={Trash2} />
        </button>
    )
}
