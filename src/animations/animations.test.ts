import { expect, test } from "bun:test"
import { LANGS } from "../i18n/langs"
import { Animation, ANIMATIONS, timed, video } from "."
import { typingTime } from "./mocks"

test("shots follow each other", () => {
    const draw = () => null
    const { shots, length } = timed([{ seconds: 2, caption: "a", draw }, { seconds: 3, caption: "b", draw }])
    expect(shots.map((s) => s.from)).toEqual([0, 2])
    expect(length).toBe(5)
})

test("an emoji is typed as one character", () => {
    expect(typingTime("a👨‍👩‍👧❤️", 1)).toBe(3)
})

test("each part's video is short, in every language, and nothing starts after it ends", () => {
    for (const lang of LANGS) {
        for (const name of ANIMATIONS) {
            const { stage, length } = video(lang, name)
            expect(length).toBeLessThan(45)
            const times = [...String(stage).matchAll(/--(?:t|from):(-?[\d.]+)s/g)].map((m) => Number(m[1]))
            expect(Math.max(...times)).toBeLessThan(length)
        }
    }
})

test("every part's video but the last ends with \"To be continued\"", () => {
    expect(ANIMATIONS.filter((name) => String(video("en", name).stage).includes("To be continued"))).toEqual(["connect", "pair-code", "pair-qr"])
})

test("every part's video opens with the story's name and its part", () => {
    expect(ANIMATIONS.map((name) => /Become the favorite child.*?(Part I+)/.exec(String(video("en", name).stage))?.[1])).toEqual(["Part I", "Part II", "Part II", "Part III"])
})

test("berta is added in the shell, before Claude Code starts", () => {
    const [shell, claude] = String(Animation({ name: "connect", lang: "en" })).split("an-shot").slice(1)
    expect(shell).not.toContain("an-welcome")
    expect(claude).toContain("an-welcome")
})

test("on your phone the birthday message is sent and Mom's answer received", () => {
    const html = String(video("en", "schedule").stage)
    const bubbles = [...html.matchAll(/an-msg an-(in|out)[^>]*><span dir="auto">([^<]*)</g)].map((m) => [m[1], m[2]!.slice(0, 3)])
    expect(bubbles).toEqual([["out", "As "], ["in", "Aww"]])
})
