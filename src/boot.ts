/** JSON for an inline `<script type="application/json">`: escapes the characters that could end the block or confuse a parser
 * (`<` covers `</script>` and `<!--`, plus `>`, `&`, and the line separators JSON allows but old parsers choke on). */
const UNSAFE = new RegExp("[<>&" + String.fromCharCode(0x2028, 0x2029) + "]", "g")
export const bootJson = (value: unknown): string =>
    JSON.stringify(value).replace(UNSAFE, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
