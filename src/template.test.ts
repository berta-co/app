import { expect, test } from "bun:test";
import { hasUnknownPlaceholder, maxRenderedLength, renderTemplate, usesName } from "./template";

test("renders first_name and full_name", () => {
    const c = { first_name: "Dana", last_name: "Levi" };
    expect(renderTemplate("Hi {{full_name}} / {{first_name}} / {{full_name}}", c)).toBe("Hi Dana Levi / Dana / Dana Levi");
});

test("empty last name gives a clean full name; unknown placeholders are untouched", () => {
    expect(renderTemplate("{{full_name}}|{{nope}}", { first_name: "Dana", last_name: "" })).toBe("Dana|{{nope}}");
});

test("both are a group's name (a group renders with it as the first name)", () => {
    expect(renderTemplate("{{first_name}} / {{full_name}}", { first_name: "Book club", last_name: "" })).toBe("Book club / Book club");
});

test("templates saved with the old placeholders still render", () => {
    expect(renderTemplate("{{name}} / {{last_name}}", { first_name: "Dana", last_name: "Levi" })).toBe("Dana Levi / Levi");
});

test("hasUnknownPlaceholder allows only first_name and full_name", () => {
    expect(hasUnknownPlaceholder("Hi {{first_name}} ({{full_name}}) {single} }}{{")).toBe(false);
    for (const p of ["{{name}}", "{{last_name}}", "{{nope}}", "{{ first_name }}", "{{}}", "{{First_Name}}"]) expect(hasUnknownPlaceholder(`{{first_name}} ${p}`)).toBe(true);
});

test("maxRenderedLength counts every placeholder as the longest possible name", () => {
    expect(maxRenderedLength("plain {{nope}}")).toBe(14);
    expect(maxRenderedLength("{{first_name}}")).toBe(64);
    expect(maxRenderedLength("{{full_name}}")).toBe(129);
    expect(maxRenderedLength("Hi {{first_name}} {{first_name}}")).toBe(132);
});

test("usesName", () => {
    for (const p of ["{{first_name}}", "{{full_name}}", "{{name}}", "{{last_name}}"]) expect(usesName(`Hi ${p}`)).toBe(true);
    expect(usesName("Hi {{nickname}}")).toBe(false);
    expect(usesName("Hi {{full_name}}")).toBe(true); // the second call must not depend on the first
});
