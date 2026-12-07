/** The animations a page can show: the guide's {animation:<name>} and a blog post's `animation` block. */
export const ANIMATIONS = ["connect", "pair-code", "pair-qr", "schedule"] as const
export type AnimationName = (typeof ANIMATIONS)[number]
