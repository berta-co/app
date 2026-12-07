import { expect, test } from "bun:test";
import { ZodError } from "zod";
import { addTemplate, addTemplateInput, editTemplate, sendMessageInput } from "./api";
import { langs, LANGS } from "./i18n/langs";
import { MESSAGE_MAX } from "./limits";
import { makeSetUpUser as makeUser } from "./test-util";

const BASE_URL = "https://berta.co";
/** A body of exactly `n` characters once the longest first name (64) fills its placeholder. */
const expandsTo = (n: number) => "{{first_name}}" + "x".repeat(n - 64);

test("messages are capped at 1024 characters", () => {
    expect(MESSAGE_MAX).toBe(1024);
    const send = (message: string) => sendMessageInput.safeParse({ device_id: 1, contact_id: 1, message }).success;
    expect(send("x".repeat(1024))).toBe(true);
    expect(send("x".repeat(1025))).toBe(false);
});

test("a template must fit with the longest names filled in, on add and on edit", async () => {
    const u = await makeUser();
    const t = await addTemplate(u.user_id, { name: "ok", body: expandsTo(1024), lang: "en" }, BASE_URL);
    await expect(addTemplate(u.user_id, { name: "long", body: expandsTo(1025), lang: "en" }, BASE_URL)).rejects.toBeInstanceOf(ZodError);
    await expect(editTemplate(u.user_id, { template_id: t.template_id, name: "ok", body: expandsTo(1025) })).rejects.toThrow("longest names");
    await expect(addTemplate(u.user_id, { name: "plain", body: "x".repeat(1025), lang: "en" }, BASE_URL)).rejects.toBeInstanceOf(ZodError);
});

test("the welcome templates fit the limit", () => {
    for (const lang of LANGS) expect(addTemplateInput.safeParse({ ...langs[lang].welcome, lang }).success).toBe(true);
});
