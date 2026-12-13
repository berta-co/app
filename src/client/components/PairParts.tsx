// What the Pairing dialog and the onboarding's pair step share: the WhatsApp steps and the QR code.
import { EllipsisVertical, Settings } from "lucide"
import { Icon } from "./Icon"

const STEP_ICONS: Record<string, typeof Settings> = { "{menu}": EllipsisVertical, "{settings}": Settings }

/** A pairing step with its `**bold**` words and `{menu}` / `{settings}` icons (format in src/i18n). */
export const Step = ({ text }: { text: string }) => (
    <li>
        {text.split(/(\*\*[^*]+\*\*|\{menu\}|\{settings\})/).map((part) =>
            part.startsWith("**") ? <strong>{part.slice(2, -2)}</strong> : STEP_ICONS[part] ? <span class="key"><Icon icon={STEP_ICONS[part]!} size={16} /></span> : part,
        )}
    </li>
)

/**
 * A pairing QR code: `svg` is the encoder's own markup (src/client/qr.ts), made from the worker's QR text, never from user input.
 * The dashboard's only use of dangerouslySetInnerHTML (CLAUDE.md): keep it here, the one place both pairing screens render it.
 */
export const QrCode = ({ id, svg }: { id?: string; svg: string }) => <div id={id} class="qr" dangerouslySetInnerHTML={{ __html: svg }}></div>
