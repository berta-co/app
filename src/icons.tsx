import type { IconNode } from "lucide"

/** A Lucide icon (outline, 24×24, `currentColor`) for server-rendered pages; the dashboard has its own copy in src/client/components/Icon.tsx (different JSX runtime). Usage: `import { Settings } from "lucide"` then `<Icon icon={Settings} />`. */
export function Icon({ icon, size = 20, class: cls }: { icon: IconNode; size?: number; class?: string }) {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class={cls ? `icon ${cls}` : "icon"}>
            {icon.map(([Tag, attrs]) => <Tag {...attrs} />)}
        </svg>
    )
}
