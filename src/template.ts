// Template placeholder rendering, shared by the API, the worker and the dashboard.
// {{first_name}} and {{full_name}}; a group's name fills both.
import { CONTACT_NAME_MAX } from "./limits";

/** The placeholders a template can be saved with. */
export const PLACEHOLDERS = ["first_name", "full_name"] as const;
/** No longer accepted on save, but still filled: templates stored with them go on sending names. */
const LEGACY = ["name", "last_name"] as const;

const PLACEHOLDER = new RegExp(`\\{\\{(${[...PLACEHOLDERS, ...LEGACY].join("|")})\\}\\}`, "g");

/** Whether `body` has a placeholder that a contact's name fills. */
export const usesName = (body: string): boolean => body.search(PLACEHOLDER) !== -1;

/** Whether `body` has a `{{…}}` other than the PLACEHOLDERS (one that a template cannot be saved with). */
export const hasUnknownPlaceholder = (body: string): boolean => (body.match(/\{\{[^{}]*\}\}/g) ?? []).some((m) => !(PLACEHOLDERS as readonly string[]).includes(m.slice(2, -2)));

export function renderTemplate(body: string, contact: { first_name: string; last_name: string }): string {
    const full = `${contact.first_name} ${contact.last_name}`.trim();
    const values: Record<string, string> = { first_name: contact.first_name, full_name: full, name: full, last_name: contact.last_name };
    return body.replace(PLACEHOLDER, (_, key: string) => values[key]!);
}

const longest = "x".repeat(CONTACT_NAME_MAX);

/** The length of `body` once rendered for a contact with the longest possible names: what MESSAGE_MAX applies to. */
export const maxRenderedLength = (body: string): number => renderTemplate(body, { first_name: longest, last_name: longest }).length;
