import { Pencil } from "lucide"
import { tr } from "../i18n"
import { Icon } from "./Icon"

/** The edit button everywhere in the dashboard: a pencil icon, labelled for screen readers and as a tooltip. */
export function EditButton({ onClick }: { onClick: () => void }) {
    const text = tr().common.edit
    return (
        <button type="button" class="secondary icon-only" aria-label={text} title={text} onClick={onClick}>
            <Icon icon={Pencil} />
        </button>
    )
}
