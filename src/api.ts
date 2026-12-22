// Common API layer. Every function takes the already-authenticated `userId` plus raw `input`,
// validates it with zod, and scopes every query by user_id in SQL. Auth lives in src/auth.ts.
import { sql } from "kysely";
import { z } from "zod";
import { config } from "../config";
import { db, CreditSource, FEEDBACK_TYPES, FeedbackType, feedbackTypeName, type FeedbackTypeName } from "../db";
import { queueRuns } from "./dispatch";
import { planGroupSchedule, planSchedule } from "./planning";
import { dropPending, type QueuedRun } from "./runs";
import { notifyDiscord } from "./discord";
import { MediaError, encodeImage, mediaHash, mediaKey, mediaUrl, space, type MediaRef } from "./media";
import { deleteIfUnused, lockMedia, removeTemplateMedia } from "./media-store";
import { ANALYTICS_DAYS, OPT_OUTS_LISTED,
    BATCH_MAX, CONTACT_NAME_MAX, DEVICE_NAME_MAX, FEEDBACK_MAX, GROUPS_FETCH_CREDITS, GROUP_TOKEN_MAX, IMAGE_BASE64_MAX, IMAGE_ID_MAX, IMAGE_ID_TTL_S, MESSAGE_MAX, PHONE_DIGITS, PUSH_TOKEN_MAX,
    RRULE_MAX, RUN_LATE_MS, SCHEDULE_TITLE_MAX, TEMPLATE_NAME_MAX, TIMEZONE_MAX, UPLOAD_TTL_S, USAGE_PAGE_MAX, USAGE_PAGE_SIZE,
} from "./limits";
import { LimitError, assertCanAdd, assertCanAddFeedback, assertCanSend, getBalance, getFeedbackRemaining, getUsage, lockLimits, withRoom } from "./quota";
import { REMOVAL_URL_PREVIEW, RecipientOptedOutError, optedOut, scheduleOptedOut, withRemovalLink } from "./removals";
import { notifyUser } from "./push";
import { en } from "./i18n/en";
import { LANGS } from "./i18n/langs";
import { nextOccurrence, parseRecurrence } from "./rrule";
import type { StoreName } from "./store-names";
import { signGroup, signImageId, signMessageUpload, signUpload, verifyGroup, verifyImageId } from "./upload-token";
import { groupIcon } from "./group-icon";
import { pauseAll } from "./pause";
import { termsAccepted } from "./terms";
import { WorkerError, fetchPairingStatus, fetchWaGroups, requestPairingCode } from "./worker-client";
import type { WaGroup } from "../worker/groups";
import { contactVisible, isAssistant, phoneVisible, runVisible } from "./assistant";
import { hasUnknownPlaceholder, maxRenderedLength, renderTemplate } from "./template";
import { footerApplies, withFooter } from "./footer";

// Only real IANA names are accepted (no "+05:00", "EST", ...), stored in their canonical spelling.
const canonical = new Map([...Intl.supportedValuesOf("timeZone"), "UTC"].map((z) => [z.toLowerCase(), z]));

/** An Area/Location name that is not in this runtime's list but that it knows: browsers still report renamed zones (Asia/Calcutta). */
const alias = (v: string): string | undefined => {
    if (!/^[a-z]+(\/[a-z_-]+)+$/i.test(v)) return undefined;
    try {
        return new Intl.DateTimeFormat("en", { timeZone: v }).resolvedOptions().timeZone;
    } catch {
        return undefined;
    }
};

export const timezoneSchema = z
    .string()
    .trim()
    .min(1)
    .max(TIMEZONE_MAX)
    .transform((v, ctx) => {
        const zone = canonical.get(v.toLowerCase()) ?? alias(v);
        if (!zone) ctx.addIssue({ code: "custom", message: "not an IANA time zone" });
        return zone ?? v;
    });

export const setTimezoneInput = z.object({ timezone: timezoneSchema });

/** Wraps an API function so a successful call tells the user's open dashboards to refetch the given stores (never on errors). */
const pinging =
    <A extends unknown[], R>(stores: StoreName[], f: (userId: number, ...a: A) => Promise<R>) =>
    async (userId: number, ...a: A): Promise<R> => {
        const r = await f(userId, ...a);
        void notifyUser(userId, stores);
        return r;
    };

export async function getTimezone(userId: number): Promise<{ timezone: string }> {
    const row = await db.selectFrom("users").select("timezone").where("user_id", "=", userId).executeTakeFirst();
    if (!row) throw new Error("user not found");
    return { timezone: row.timezone };
}

/** Saves the user's zone. Pending runs keep their time: the new zone applies from each schedule's next planned run. */
export const setTimezone = pinging(["me", "schedules"], async function setTimezone(userId: number, input: unknown): Promise<{ timezone: string }> {
    const { timezone } = setTimezoneInput.parse(input);
    const row = await db.updateTable("users").set({ timezone, timezone_set: true }).where("user_id", "=", userId).returning("user_id").executeTakeFirst();
    if (!row) throw new Error("user not found");
    return { timezone };
});

/**
 * The browser's zone, sent by the dashboard (web only). Saved only while no zone was ever set and the user has no
 * schedules (those already mean something in the current zone): never overrides a choice. Returns the zone in effect.
 */
export async function detectTimezone(userId: number, input: unknown): Promise<{ timezone: string }> {
    const { timezone } = setTimezoneInput.parse(input);
    const row = await db
        .updateTable("users")
        .set({ timezone, timezone_set: true })
        .where("user_id", "=", userId)
        .where("timezone_set", "=", false)
        .where(({ not, exists, selectFrom }) => not(exists(selectFrom("schedules").select("schedule_id").where("schedules.user_id", "=", userId))))
        .where(({ not, exists, selectFrom }) => not(exists(selectFrom("group_schedules").select("group_schedule_id").where("group_schedules.user_id", "=", userId))))
        .returning("timezone")
        .executeTakeFirst();
    if (!row) return getTimezone(userId);
    void notifyUser(userId, "me");
    return { timezone: row.timezone };
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

/** Thrown when a phone number is already used by another of the user's contacts (HTTP 409). */
export class DuplicatePhoneError extends Error {
    constructor() {
        super("a contact with this phone number already exists");
    }
}

/** Thrown for input that is well-formed but cannot work, e.g. a schedule that would never send (HTTP 400). */
export class ValidationError extends Error {}



export const pushTokenInput = z.object({ token: z.string().min(1).max(PUSH_TOKEN_MAX) });

/** Registers (or re-assigns, if another account used the same browser) an FCM web token for live dashboard updates. */
export async function registerPushToken(userId: number, input: unknown): Promise<{ ok: true }> {
    const { token } = pushTokenInput.parse(input);
    await db
        .insertInto("push_tokens")
        .values({ token, user_id: userId })
        .onConflict((oc) => oc.column("token").doUpdateSet({ user_id: userId, last_seen: sql`now()` }))
        .execute();
    return { ok: true };
}

export async function deletePushToken(userId: number, input: unknown): Promise<{ ok: true }> {
    const { token } = pushTokenInput.parse(input);
    await db.deleteFrom("push_tokens").where("user_id", "=", userId).where("token", "=", token).execute();
    return { ok: true };
}

/** Thrown when an id matches none of the user's rows (HTTP 404). */
export class NotFoundError extends Error {
    constructor() {
        super("not found");
    }
}

// App-level enum for contacts.gender; NULL = unspecified.
export const GENDERS = { male: 1, female: 2 } as const;

// Digits only (the same form as devices.phone_number); spaces, dashes, dots, parentheses and a leading + are accepted.
export const phoneSchema = z
    .string()
    .trim()
    .transform((v) => v.replace(/^\+/, "").replace(/[\s\-.()]/g, ""))
    .pipe(z.string().regex(new RegExp(`^[1-9]\\d{${PHONE_DIGITS.min - 1},${PHONE_DIGITS.max - 1}}$`), `phone must be an international number with country code, e.g. +972 54 123 4567 (${PHONE_DIGITS.min}-${PHONE_DIGITS.max} digits)`));

const contactFields = {
    first_name: z.string().trim().min(1).max(CONTACT_NAME_MAX),
    last_name: z.string().trim().max(CONTACT_NAME_MAX).default(""),
    phone: phoneSchema,
    gender: z.union([z.literal(GENDERS.male), z.literal(GENDERS.female)]).nullable().default(null),
};
export const addContactInput = z.object(contactFields);
export const editContactInput = z.object({ contact_id: z.coerce.number().int().positive(), ...contactFields });
export const deleteContactInput = z.object({ contact_id: z.coerce.number().int().positive() });

const contactColumns = ["contact_id", "first_name", "last_name", "name", "phone", "gender"] as const;

const isUniqueViolation = (err: unknown) => (err as { code?: string; errno?: string })?.code === "23505" || (err as { errno?: string })?.errno === "23505";

export async function listContacts(userId: number) {
    return db.selectFrom("contacts").select(contactColumns).where(contactVisible()).where("user_id", "=", userId).orderBy("first_name").orderBy("last_name").orderBy("contact_id").execute();
}

export const addContact = pinging(["contacts"], async function addContact(userId: number, input: unknown) {
    const values = addContactInput.parse(input);
    const row = await withRoom(userId, "contacts", 1, (trx) =>
        trx
            .insertInto("contacts")
            .values({ user_id: userId, ...values })
            .onConflict((oc) => oc.columns(["user_id", "phone"]).doNothing())
            .returning(contactColumns)
            .executeTakeFirst(),
    );
    if (!row) throw new DuplicatePhoneError();
    return row;
});

/** `google`: the rows come from the Google import (the web app says so). */
export const addContactsInput = z.object({ contacts: z.array(z.unknown()).min(1).max(BATCH_MAX), google: z.boolean().default(false) });

/**
 * Batch add (1 to 100 rows). Each row is validated on its own: bad rows go to `invalid`, rows whose phone repeats earlier in the
 * call or is already stored go to `duplicates`, neither is an error. The contact limit is checked once for the rows that would
 * really be created: if they don't fit, nothing is inserted (LimitError says how many fit).
 */
export const addContacts = pinging(["contacts"], async function addContacts(userId: number, input: unknown) {
    const { contacts, google } = addContactsInput.parse(input);
    const invalid: { index: number; error: string }[] = [];
    const duplicates: { index: number; phone: string }[] = [];
    const seen = new Set<string>();
    const valid: { index: number; values: z.infer<typeof addContactInput> }[] = [];
    contacts.forEach((row, index) => {
        const r = addContactInput.safeParse(row);
        if (!r.success) invalid.push({ index, error: r.error.issues.map((i) => i.message).join("; ") });
        else if (seen.has(r.data.phone)) duplicates.push({ index, phone: r.data.phone });
        else {
            seen.add(r.data.phone);
            valid.push({ index, values: r.data });
        }
    });
    const stored = valid.length
        ? new Set((await db.selectFrom("contacts").select("phone").where("user_id", "=", userId).where("phone", "in", valid.map((v) => v.values.phone)).execute()).map((r) => r.phone))
        : new Set<string>();
    const fresh = valid.filter((v) => !stored.has(v.values.phone));
    for (const v of valid) if (stored.has(v.values.phone)) duplicates.push({ index: v.index, phone: v.values.phone });
    duplicates.sort((a, b) => a.index - b.index);
    let created: Awaited<ReturnType<typeof listContacts>> = [];
    if (fresh.length) {
        created = await withRoom(userId, "contacts", fresh.length, (trx) =>
            trx
                .insertInto("contacts")
                .values(fresh.map((v) => ({ user_id: userId, ...v.values, from_google: google })))
                .onConflict((oc) => oc.columns(["user_id", "phone"]).doNothing())
                .returning(contactColumns)
                .execute(),
        );
    }
    return { created, duplicates, invalid };
});

export const editContact = pinging(["contacts", "schedules"], async function editContact(userId: number, input: unknown) {
    const { contact_id, ...values } = editContactInput.parse(input);
    try {
        const row = await db
            .updateTable("contacts")
            .set(values)
            .where(contactVisible())
            .where("user_id", "=", userId)
            .where("contact_id", "=", contact_id)
            .returning(contactColumns)
            .executeTakeFirst();
        if (!row) throw new NotFoundError();
        return row;
    } catch (err) {
        if (isUniqueViolation(err)) throw new DuplicatePhoneError();
        throw err;
    }
});

// Cascades to the contact's schedules and runs, one-time ones too (as "delete existing schedule": their results stay).
export const deleteContact = pinging(["contacts", "schedules"], async function deleteContact(userId: number, input: unknown): Promise<{ deleted: true }> {
    const { contact_id } = deleteContactInput.parse(input);
    const res = await db.deleteFrom("contacts").where(contactVisible()).where("user_id", "=", userId).where("contact_id", "=", contact_id).executeTakeFirst();
    if (Number(res.numDeletedRows) === 0) throw new NotFoundError();
    return { deleted: true };
});

// ---------------------------------------------------------------------------
// WhatsApp groups: fetched from a device on demand (for credits), then added one by one. A fetched group is only held by
// the caller, so it comes with a signed token, and only that is stored (src/upload-token.ts).
// ---------------------------------------------------------------------------

/** Thrown when a device's groups were fetched a moment ago (HTTP 429). */
export class TooSoonError extends Error {
    constructor() {
        super("the groups of this device were fetched a moment ago; wait and try again")
    }
}

/** Thrown when WhatsApp could not be asked (HTTP 502). Nothing is charged. */
export class WhatsAppUnavailableError extends Error {
    constructor() {
        super("WhatsApp could not be reached from this device; try again later")
    }
}

export const getGroupsInput = z.object({ device_id: z.coerce.number().int().positive() });
export const addGroupInput = z.object({ token: z.string().min(1).max(GROUP_TOKEN_MAX) });
export const deleteGroupInput = z.object({ group_id: z.coerce.number().int().positive() });

/** A group's name as stored: at most CONTACT_NAME_MAX, as it fills a template's placeholders; never half a character. */
const groupName = (name: string, wa_id: string) => name.trim().slice(0, CONTACT_NAME_MAX).replace(/[\uD800-\uDBFF]$/, "").replaceAll("\0", "") || wa_id.split("@")[0]!;

const groupRows = (userId: number) =>
    db
        .selectFrom("groups")
        .innerJoin("devices", (j) => j.onRef("devices.user_id", "=", "groups.user_id").onRef("devices.device_id", "=", "groups.device_id"))
        .select(["groups.group_id", "groups.device_id", "devices.name as device_name", "groups.name", "groups.updated_at"])
        .select(sql<boolean>`groups.icon is not null`.as("has_icon"))
        .where("groups.user_id", "=", userId);

/** The groups the user imported, by name. */
export async function listGroups(userId: number) {
    return groupRows(userId).orderBy("groups.name").orderBy("groups.group_id").execute();
}

/**
 * Asks WhatsApp for all the groups of a paired device's number. Costs GROUPS_FETCH_CREDITS, charged only for a fetch that
 * worked (a negative credit pack). Stores nothing new, but the names of groups already imported are brought up to date. A group
 * where only admins may write, and the number is not one, has no token: it cannot be added.
 * `free` (the onboarding's greeting step only, never from input) charges nothing and needs no credits.
 */
export async function getGroups(userId: number, input: unknown, { free = false } = {}) {
    const cost = free ? 0 : GROUPS_FETCH_CREDITS;
    const { device_id } = getGroupsInput.parse(input);
    const device = await db.selectFrom("devices").select("paired").where("user_id", "=", userId).where("device_id", "=", device_id).executeTakeFirst();
    if (!device) throw new NotFoundError();
    if (!device.paired) throw new DeviceNotPairedError();
    if (cost && (await getBalance(userId)) < cost) throw new LimitError("credits", 0);
    let fetched: WaGroup[];
    try {
        fetched = await fetchWaGroups(device_id);
    } catch (e) {
        const code = e instanceof WorkerError ? e.code : null;
        if (code === "too_soon") throw new TooSoonError();
        if (code === "device_unpaired") throw new DeviceNotPairedError();
        console.error("group list:", e instanceof Error ? e.message : e);
        throw new WhatsAppUnavailableError();
    }
    const groups = fetched.map((g) => ({ ...g, name: groupName(g.name, g.wa_id) }));
    const { balance, renamed, imported } = await db.transaction().execute(async (trx) => {
        // Under the lock, so that two fetches cannot spend the same last credit.
        await lockLimits(userId, trx);
        if (cost && (await getBalance(userId, trx)) < cost) throw new LimitError("credits", 0);
        if (cost) await trx.insertInto("credit_packs").values({ user_id: userId, credits: -cost, source: CreditSource.groups }).execute();
        const stored = await trx.selectFrom("groups").select(["group_id", "wa_id", "name"]).where("user_id", "=", userId).where("device_id", "=", device_id).execute();
        let renamed = false;
        for (const s of stored) {
            const name = groups.find((g) => g.wa_id === s.wa_id)?.name;
            if (name === undefined || name === s.name) continue;
            renamed = true;
            await trx.updateTable("groups").set({ name, updated_at: sql`now()` }).where("user_id", "=", userId).where("group_id", "=", s.group_id).execute();
        }
        return { balance: await getBalance(userId, trx), renamed, imported: new Map(stored.map((s) => [s.wa_id, s.group_id])) };
    });
    // As after a message that used the last credit.
    if (cost && balance <= 0) await pauseAll(userId);
    void notifyUser(userId, renamed ? ["credits", "credit_packs", "groups", "schedules"] : ["credits", "credit_packs"]);
    return {
        groups: groups.map((g) => ({
            name: g.name,
            can_send: g.can_send,
            /** Set when the group is already imported. */
            group_id: imported.get(g.wa_id) ?? null,
            token: g.can_send ? signGroup(userId, { device_id, wa_id: g.wa_id, name: g.name }) : null,
        })),
        credits: { charged: cost, balance },
    };
}

/** Imports one fetched group, with its picture. One already imported gets the name and picture as they are now. */
export const addGroup = pinging(["groups", "schedules"], async function addGroup(userId: number, input: unknown) {
    const claims = verifyGroup(addGroupInput.parse(input).token);
    if (!claims || claims.user_id !== userId) throw new ValidationError("the group token is invalid or expired; fetch the groups again");
    const { device_id, wa_id, name } = claims;
    const stored = (executor: typeof db) => executor.selectFrom("groups").select("group_id").where("user_id", "=", userId).where("device_id", "=", device_id).where("wa_id", "=", wa_id).executeTakeFirst();
    if (!(await db.selectFrom("devices").select("device_id").where("user_id", "=", userId).where("device_id", "=", device_id).executeTakeFirst())) throw new NotFoundError();
    // Before the room check, so that a full account asks WhatsApp nothing.
    if (!(await stored(db))) await assertCanAdd(userId, "groups");
    const icon = await groupIcon(device_id, wa_id);
    const group_id = await db.transaction().execute(async (trx) => {
        await lockLimits(userId, trx);
        const old = await stored(trx);
        if (old) {
            await trx.updateTable("groups").set({ name, ...(icon === undefined ? {} : { icon }), updated_at: sql`now()` }).where("user_id", "=", userId).where("group_id", "=", old.group_id).execute();
            return old.group_id;
        }
        await assertCanAdd(userId, "groups", 1, trx);
        const row = await trx.insertInto("groups").values({ user_id: userId, device_id, wa_id, name, icon: icon ?? null }).returning("group_id").executeTakeFirstOrThrow();
        return row.group_id;
    });
    return groupRows(userId).where("groups.group_id", "=", group_id).executeTakeFirstOrThrow();
});

// Cascades to the group's schedules and runs.
export const deleteGroup = pinging(["groups", "schedules"], async function deleteGroup(userId: number, input: unknown): Promise<{ deleted: true }> {
    const { group_id } = deleteGroupInput.parse(input);
    const res = await db.deleteFrom("groups").where("user_id", "=", userId).where("group_id", "=", group_id).executeTakeFirst();
    if (Number(res.numDeletedRows) === 0) throw new NotFoundError();
    return { deleted: true };
});

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

// Text only for now. {{first_name}} and {{full_name}} are replaced when the message is sent (src/template.ts).
const templateFields = {
    name: z.string().trim().min(1).max(TEMPLATE_NAME_MAX),
    body: z
        .string()
        .trim()
        .min(1)
        .max(MESSAGE_MAX)
        .refine((v) => maxRenderedLength(v) <= MESSAGE_MAX, `the message can be at most ${MESSAGE_MAX} characters with the longest names filled in: {{first_name}} counts as ${CONTACT_NAME_MAX}, {{full_name}} as ${2 * CONTACT_NAME_MAX + 1}`)
        .refine((v) => !hasUnknownPlaceholder(v), "the only placeholders are {{first_name}} and {{full_name}}"),
    /** The language the text is written in. */
    lang: z.enum(LANGS),
};
/** A template's text, for who makes one outside this file (src/greetings.ts). */
export const templateBody = templateFields.body
const templateId = z.coerce.number().int().positive();
export const addTemplateInput = z.object(templateFields);
// lang left out = unchanged.
export const editTemplateInput = z.object({ template_id: templateId, ...templateFields, lang: templateFields.lang.optional() });
export const deleteTemplateInput = z.object({ template_id: templateId });

const templateColumns = ["template_id", "name", "body", "lang"] as const;

/** Where in the web app the user does what the API cannot (pairing, big images): the dashboard tab for `tab`. */
export const dashboardUrl = (baseUrl: string, tab: "setup" | "templates") => `${baseUrl}/dash#${tab}`;

/** The image of a left-joined `media` row, or null. */
const mediaRef = (hash: string | null, type: MediaRef["type"] | null): MediaRef | null => (hash === null || type === null ? null : { hash, type });

/** The dashboard link that opens the QR dialog of a device. */
export const pairUrl = (baseUrl: string, device_id: number) => `${baseUrl}/dash?pair=${device_id}#setup`;

/** `pair_url` opens the QR dialog of an unpaired device (null once paired). */
export async function listDevices(userId: number, baseUrl: string) {
    const rows = await db.selectFrom("devices").select(["device_id", "name", "phone_number", "paired"]).where("user_id", "=", userId).orderBy("device_id").execute();
    return rows.map((d) => ({ ...d, pair_url: d.paired ? null : pairUrl(baseUrl, d.device_id) }));
}

export const addDeviceInput = z.object({ name: z.string().trim().min(1).max(DEVICE_NAME_MAX) });

/** Creates an unpaired device; pairing is a separate step. Open before setup: it is how setup starts. */
export const addDevice = pinging(["devices"], async function addDevice(userId: number, input: unknown) {
    const { name } = addDeviceInput.parse(input);
    return withRoom(userId, "devices", 1, (trx) => trx.insertInto("devices").values({ user_id: userId, name }).returning(["device_id", "name", "phone_number", "paired"]).executeTakeFirstOrThrow());
});

const deviceId = z.coerce.number().int().positive();
export const pairDeviceInput = z.object({ device_id: deviceId, method: z.enum(["browser", "code"]), phone: phoneSchema.optional() });
export const pairingStatusInput = z.object({ device_id: deviceId });

export class PairingError extends Error {
    constructor(message: string, readonly code = "") {
        super(message);
    }
}

const PAIRING_ERRORS: Record<string, string> = {
    already_paired: "this device is already paired",
    number_limit: "too many codes were requested for this phone number; try again in an hour",
    busy: "a QR pairing is open in the web app; close it or wait two minutes, then try again",
    rate: "too many pairing attempts; try again in an hour",
    full: "too many pairings are in progress right now; try again in a few minutes",
    pairing_failed: "WhatsApp did not give a code; check the phone number and try again",
};

/** A worker request of a pairing, with its errors in the user's words. */
const pairingRequest = async <T>(request: Promise<T>): Promise<T> => {
    try {
        return await request;
    } catch (e) {
        const code = e instanceof WorkerError ? e.code : "";
        if (code === "not_found") throw new NotFoundError();
        if (Object.hasOwn(PAIRING_ERRORS, code)) throw new PairingError(PAIRING_ERRORS[code]!, code);
        throw new WhatsAppUnavailableError();
    }
};

const ownDevice = async (userId: number, device_id: number) => {
    const device = await db.selectFrom("devices").select(["paired", "phone_number"]).where("device_id", "=", device_id).where("user_id", "=", userId).executeTakeFirst();
    if (!device) throw new NotFoundError();
    return device;
};

/** Starts pairing an unpaired device: the link to its QR code, or a code to type into WhatsApp on the phone. */
export async function pairDevice(userId: number, input: unknown, baseUrl: string) {
    const { device_id, method, phone } = pairDeviceInput.parse(input);
    const device = await ownDevice(userId, device_id);
    if (device.paired) throw new PairingError(PAIRING_ERRORS.already_paired!, "already_paired");
    if (method === "browser") return { method, url: pairUrl(baseUrl, device_id) };
    // The dashboard asks for the terms itself; a code pairs without it. Connections made before the consent screen asked, or before new terms, end up here.
    if (!(await termsAccepted(userId))) throw new PairingError(`accept the terms of service first: open ${baseUrl}/dash, accept them, then try again`);
    const phone_number = phone ?? device.phone_number;
    if (!phone_number) throw new ValidationError("give the phone number to pair, in international format, e.g. +972 54 123 4567");
    const { code, expires_in } = await pairingRequest(requestPairingCode({ user_id: userId, device_id, phone: phone_number }));
    return {
        method,
        code: `${code.slice(0, 4)}-${code.slice(4)}`,
        expires_in,
        phone_number,
        instructions: "On the phone with this number open WhatsApp → Linked devices → Link a device → Link with phone number instead, and enter the code.",
        warning: "Enter this code only on your own phone, and never send it to anyone.",
    };
}

/** Whether a device paired, and if a link-code attempt is under way or failed. */
export async function getPairingStatus(userId: number, input: unknown) {
    const { device_id } = pairingStatusInput.parse(input);
    const device = await ownDevice(userId, device_id);
    if (device.paired) return { status: "paired" as const, phone_number: device.phone_number };
    return pairingRequest(fetchPairingStatus(device_id));
}

export async function listTemplates(userId: number, baseUrl: string) {
    const rows = await db
        .selectFrom("templates")
        .leftJoin("media", (j) => j.onRef("media.user_id", "=", "templates.user_id").onRef("media.template_id", "=", "templates.template_id"))
        .select(["templates.template_id", "templates.name", "templates.body", "templates.lang", "media.hash", "media.type"])
        .where("templates.user_id", "=", userId)
        .orderBy("templates.template_id")
        .execute();
    return rows.map(({ hash, type, ...r }) => {
        const image = mediaRef(hash, type);
        return { ...r, media: image && mediaKey(image), image_url: image && mediaUrl(image), url: dashboardUrl(baseUrl, "templates") };
    });
}

export const addTemplate = pinging(["templates"], async function addTemplate(userId: number, input: unknown, baseUrl: string) {
    const values = addTemplateInput.parse(input);
    const row = await withRoom(userId, "templates", 1, (trx) => trx.insertInto("templates").values({ user_id: userId, ...values }).returning(templateColumns).executeTakeFirstOrThrow());
    return { ...row, url: dashboardUrl(baseUrl, "templates") };
});

export const editTemplate = pinging(["templates", "schedules"], async function editTemplate(userId: number, input: unknown) {
    const { template_id, ...values } = editTemplateInput.parse(input);
    const row = await db
        .updateTable("templates")
        .set(values)
        .where("user_id", "=", userId)
        .where("template_id", "=", template_id)
        .returning(templateColumns)
        .executeTakeFirst();
    if (!row) throw new NotFoundError();
    return row;
});

// Cascades to the template's schedules and their runs (as "delete existing schedule": their results stay).
export const deleteTemplate = pinging(["templates", "schedules"], async function deleteTemplate(userId: number, input: unknown): Promise<{ deleted: true }> {
    const { template_id } = deleteTemplateInput.parse(input);
    await removeTemplateMedia(userId, template_id); // Space first; if it fails the template stays
    const res = await db.deleteFrom("templates").where("user_id", "=", userId).where("template_id", "=", template_id).executeTakeFirst();
    if (Number(res.numDeletedRows) === 0) throw new NotFoundError();
    return { deleted: true };
});

// A template's image (one per template, AVIF in the Space, see src/media.ts). The object is always deleted before its row.
export const setTemplateImageInput = z.object({ template_id: templateId, image_base64: z.string().min(1).max(IMAGE_BASE64_MAX) });
export const deleteTemplateImageInput = z.object({ template_id: templateId });

/** Attaches or replaces the template's image. The input is validated and re-encoded as AVIF (MediaError → 400). */
export async function setTemplateImage(userId: number, input: unknown): Promise<{ template_id: number; media: string; url: string }> {
    const { template_id, image_base64 } = setTemplateImageInput.parse(input);
    return setTemplateImageBytes(userId, template_id, Buffer.from(image_base64, "base64"));
}

export const createTemplateImageUploadInput = z.object({ template_id: templateId });

/** A short-lived URL the client PUTs the raw image bytes to (curl -T), instead of pasting base64. */
export async function createTemplateImageUpload(userId: number, input: unknown, baseUrl: string) {
    const { template_id } = createTemplateImageUploadInput.parse(input);
    const owned = await db.selectFrom("templates").select("template_id").where("user_id", "=", userId).where("template_id", "=", template_id).executeTakeFirst();
    if (!owned) throw new NotFoundError();
    const upload_url = `${baseUrl}/upload/template-image/${signUpload(userId, template_id)}`;
    return { upload_url, expires_in: UPLOAD_TTL_S, example: `curl -fsS -X PUT --data-binary @image.jpg '${upload_url}'` };
}

/** Same as setTemplateImage for raw bytes (validated and re-encoded as AVIF; MediaError → 400). */
export const setTemplateImageBytes = pinging(["templates", "schedules"], async function setTemplateImageBytes(userId: number, template_id: number, bytes: Buffer): Promise<{ template_id: number; media: string; url: string }> {
    const owned = await db.selectFrom("templates").select("template_id").where("user_id", "=", userId).where("template_id", "=", template_id).executeTakeFirst();
    if (!owned) throw new NotFoundError();
    const avif = await encodeImage(bytes);
    const image: MediaRef = { hash: mediaHash(avif), type: "avif" };
    let old: MediaRef[] = [];
    try {
        await db.transaction().execute(async (trx) => {
            await lockMedia(trx, image);
            old = await trx.deleteFrom("media").where("user_id", "=", userId).where("template_id", "=", template_id).returning(["hash", "type"]).execute();
            await trx.insertInto("media").values({ ...image, user_id: userId, template_id }).execute();
            await space.put(mediaKey(image), avif);
        });
    } catch (e) {
        // The transaction rolled back (or the commit failed): drop what we uploaded, unless another row uses the same image.
        await deleteIfUnused(image).catch(() => {});
        throw e;
    }
    for (const o of old) if (mediaKey(o) !== mediaKey(image)) await deleteIfUnused(o).catch((e) => console.error(`media: leaked ${mediaKey(o)} (the sweeper will remove it):`, e));
    return { template_id, media: mediaKey(image), url: mediaUrl(image) };
});

export const deleteTemplateImage = pinging(["templates", "schedules"], async function deleteTemplateImage(userId: number, input: unknown): Promise<{ deleted: true }> {
    const { template_id } = deleteTemplateImageInput.parse(input);
    if (!(await removeTemplateMedia(userId, template_id))) throw new NotFoundError();
    return { deleted: true };
});

// ---------------------------------------------------------------------------
// Send a message now
// ---------------------------------------------------------------------------

/** Thrown when the chosen device has not been paired yet (HTTP 409). */
export class DeviceNotPairedError extends Error {
    constructor() {
        super("device is not paired")
    }
}

export const sendMessageInput = z.object({
    device_id: z.coerce.number().int().positive(),
    contact_id: z.coerce.number().int().positive(),
    message: z.string().trim().min(1).max(MESSAGE_MAX),
    image_base64: z.string().min(1).max(IMAGE_BASE64_MAX).optional(),
    image_id: z.string().min(1).max(IMAGE_ID_MAX).optional(),
})

/** The image of a one-time send: new bytes to upload (`avif`), or an object uploaded earlier (`image_id`). */
async function messageImage(userId: number, image_base64?: string, image_id?: string): Promise<{ ref: MediaRef; avif?: Uint8Array } | null> {
    if (image_base64 !== undefined && image_id !== undefined) throw new ValidationError("pass image_base64 or image_id, not both")
    if (image_base64 !== undefined) {
        const avif = await encodeImage(Buffer.from(image_base64, "base64"))
        return { ref: { hash: mediaHash(avif), type: "avif" }, avif }
    }
    if (image_id === undefined) return null
    const claims = verifyImageId(image_id)
    if (!claims || claims.user_id !== userId) throw new MediaError("image_id is invalid or expired; upload the image again")
    return { ref: claims.media }
}

/**
 * Queues a literal message to a contact, to be sent as soon as possible (no template, no placeholders), optionally with an
 * image captioned by the message. It is a run due now with its own device, contact and text (no schedule, so it never
 * shows up as one), handed to the worker after the commit (the send job pushes it again if that fails). The web UI and MCP
 * share the same send path (limits are enforced here and again by the worker).
 */
export async function sendMessage(userId: number, input: unknown) {
    const { device_id, contact_id, message, image_base64, image_id } = sendMessageInput.parse(input)
    const image = await messageImage(userId, image_base64, image_id)
    let queued
    try {
        queued = await db.transaction().execute(async (trx) => {
            const device = await trx.selectFrom("devices").select("paired").where("user_id", "=", userId).where("device_id", "=", device_id).executeTakeFirst()
            const contact = await trx.selectFrom("contacts").select("contact_id").where(contactVisible()).where("user_id", "=", userId).where("contact_id", "=", contact_id).executeTakeFirst()
            if (!device || !contact) throw new NotFoundError()
            if (!device.paired) throw new DeviceNotPairedError()
            await assertNotOptedOut(userId, device_id, contact_id, trx)
            await assertCanSend(userId, 1, trx)
            if (image) await lockMedia(trx, image.ref)

            const media = image && mediaKey(image.ref)
            const row = await trx
                .insertInto("run_at")
                .values({ user_id: userId, device_id, contact_id, body: message, media, at: sql<Date>`now()` })
                .returning(["run_at_id", "at"])
                .executeTakeFirstOrThrow()
            if (image?.avif) await space.put(mediaKey(image.ref), image.avif)
            // Swept (or removed with an identical template image) since the upload.
            else if (image && !(await space.get(mediaKey(image.ref)))) throw new MediaError("the uploaded image is gone; upload it again")
            const run: QueuedRun = { run_id: row.run_at_id, device_id, at: row.at }
            return { run, out: { run_id: row.run_at_id, body: message, queued: true as const, ...(image ? { image_url: mediaUrl(image.ref) } : {}) } }
        })
    } catch (e) {
        // The transaction rolled back (or the commit failed): drop what we uploaded, unless another row uses the same image.
        if (image?.avif) await deleteIfUnused(image.ref).catch(() => {})
        throw e
    }
    queueRuns([queued.run])
    return queued.out
}

/** A short-lived URL the client PUTs raw image bytes to; the response's `image_id` goes to send_message. */
export async function createMessageImageUpload(userId: number, baseUrl: string) {
    const upload_url = `${baseUrl}/upload/message-image/${signMessageUpload(userId)}`
    return { upload_url, expires_in: UPLOAD_TTL_S, example: `curl -fsS -X PUT --data-binary @image.jpg '${upload_url}'` }
}

/** Validates and stores an image for a later send_message (unsent ones are removed by the sweeper). MediaError → 400. */
export async function uploadMessageImage(userId: number, bytes: Buffer): Promise<{ image_id: string; expires_in: number }> {
    const avif = await encodeImage(bytes)
    const image: MediaRef = { hash: mediaHash(avif), type: "avif" }
    await db.transaction().execute(async (trx) => {
        await lockMedia(trx, image)
        await space.put(mediaKey(image), avif)
    })
    return { image_id: signImageId(userId, image), expires_in: IMAGE_ID_TTL_S }
}

// ---------------------------------------------------------------------------
// Schedules
// ---------------------------------------------------------------------------

// dtstart is local wall-clock time in the user's timezone: "YYYY-MM-DDTHH:mm[:ss]" with no offset.
const dtstartSchema = z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/, "dtstart must be local time like 2026-03-03T09:00")
    .transform((v) => v.replace(" ", "T").padEnd(19, ":00"))
    .refine((v) => {
        const d = new Date(v + "Z");
        return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
    }, "dtstart is not a valid date");

// An RRULE value such as FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3 (no DTSTART/RRULE: prefix). What is supported: src/rrule.ts.
const rruleSchema = z
    .string()
    .trim()
    .min(1)
    .max(RRULE_MAX)
    .superRefine((v, ctx) => {
        const parsed = parseRecurrence(v);
        if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
    });

const scheduleFields = {
    title: z.string().trim().min(1).max(SCHEDULE_TITLE_MAX),
    device_id: z.coerce.number().int().positive(),
    contact_id: z.coerce.number().int().positive(),
    template_id: templateId,
    dtstart: dtstartSchema,
    rrule: rruleSchema,
};
const scheduleId = z.coerce.number().int().positive();
export const addScheduleInput = z.object({ ...scheduleFields, removal_link: z.boolean().default(false) });
// removal_link left out = unchanged.
export const editScheduleInput = z.object({ schedule_id: scheduleId, ...scheduleFields, removal_link: z.boolean().optional() });
export const deleteScheduleInput = z.object({ schedule_id: scheduleId });
export const setScheduleActiveInput = z.object({ schedule_id: scheduleId, active: z.boolean() });

const pad = (n: number) => String(n).padStart(2, "0");

/** dtstart as "YYYY-MM-DDTHH:mm:ss" whether the driver gave a Date (UTC fields = wall clock) or a string. */
const wallClock = (v: Date | string) => (typeof v === "string" ? v.replace(" ", "T").slice(0, 19) : v.toISOString().slice(0, 19));

/** Human-readable explanation of a schedule, e.g. "Every year on March 3 at 09:00, starting 2026-03-03"; the rule's text when there is no sentence for it. */
export function describeSchedule(dtstart: Date | string, rrule: string): string {
    const start = wallClock(dtstart);
    const [date = "", time = ""] = start.split("T");
    return en.dash.scheduling.describe(rrule, start, `Rule ${rrule}, starting ${date} at ${time.slice(0, 5)}`);
}

/** SQL: the next send of a row of `schedules` in the enclosing query: its earliest pending run that is not too late to send. */
const nextRun = (now: Date) =>
    sql<Date | null>`(select min(r.at) from run_at r where r.user_id = schedules.user_id and r.schedule_id = schedules.schedule_id
        and r.at > ${new Date(now.getTime() - RUN_LATE_MS)} and not exists (select 1 from sent where sent.run_at_id = r.run_at_id))`;

/** What `schedules` rows look like to callers: names resolved, explanation rendered, next send time if queued. */
const scheduleRows = (userId: number) =>
    db
        .selectFrom("schedules")
        .innerJoin("devices", (j) => j.onRef("devices.user_id", "=", "schedules.user_id").onRef("devices.device_id", "=", "schedules.device_id"))
        .innerJoin("contacts", (j) => j.onRef("contacts.user_id", "=", "schedules.user_id").onRef("contacts.contact_id", "=", "schedules.contact_id"))
        .innerJoin("templates", (j) => j.onRef("templates.user_id", "=", "schedules.user_id").onRef("templates.template_id", "=", "schedules.template_id"))
        .leftJoin("media", (j) => j.onRef("media.user_id", "=", "templates.user_id").onRef("media.template_id", "=", "templates.template_id"))
        .select([
            "schedules.schedule_id",
            "schedules.title",
            "schedules.device_id",
            "devices.name as device_name",
            "schedules.contact_id",
            "contacts.name as contact_name",
            "schedules.template_id",
            "templates.name as template_name",
            "templates.body as template_body",
            "templates.lang as template_lang",
            "media.hash",
            "media.type",
            "contacts.first_name",
            "contacts.last_name",
            "schedules.dtstart",
            "schedules.rrule",
            "schedules.completed",
            "schedules.active",
            "schedules.removal_link",
        ])
        .select(nextRun(new Date()).as("next_run"))
        .select(footerApplies(userId).as("footer"))
        .select(scheduleOptedOut.as("opted_out"))
        .where(contactVisible())
        .where("schedules.user_id", "=", userId);

type ScheduleRow = Awaited<ReturnType<ReturnType<typeof scheduleRows>["execute"]>>[number];
const presentSchedule = ({ template_body, template_lang, hash, type, first_name, last_name, footer, ...r }: ScheduleRow) => {
    const image = mediaRef(hash, type);
    const rendered = renderTemplate(template_body, { first_name, last_name });
    return {
        ...r,
        dtstart: wallClock(r.dtstart),
        description: describeSchedule(r.dtstart, r.rrule),
        /** The message as it will be sent (placeholders filled in, removal link and footer added), with the template's image if any. */
        message: withFooter(r.removal_link ? withRemovalLink(rendered, REMOVAL_URL_PREVIEW, template_lang) : rendered, footer),
        image_url: image && mediaUrl(image),
    };
};

export async function listSchedules(userId: number) {
    const rows = await scheduleRows(userId).orderBy("schedules.schedule_id").execute();
    return rows.map(presentSchedule);
}

async function getSchedule(userId: number, id: number) {
    const row = await scheduleRows(userId).where("schedules.schedule_id", "=", id).executeTakeFirst();
    if (!row) throw new NotFoundError();
    return presentSchedule(row);
}

/** Device, contact and template must all belong to the user; the composite FKs enforce it, this maps a violation to 404. */
const isForeignKeyViolation = (err: unknown) => (err as { code?: string; errno?: string })?.code === "23503" || (err as { errno?: string })?.errno === "23503";

const hasFutureOccurrence = (timezone: string, dtstart: string, rrule: string, now: Date) => nextOccurrence(dtstart, rrule, timezone, now, true).status === "found";
const NO_FUTURE = "start time is in the past and the rule has no later occurrence";

/** A schedule whose rule has no occurrence at or after `now` would never send: reject it. Recurring rules that started in the past are fine. */
export async function assertHasFutureOccurrence(userId: number, dtstart: string, rrule: string, now = new Date()) {
    const { timezone } = await getTimezone(userId);
    if (!hasFutureOccurrence(timezone, dtstart, rrule, now)) throw new ValidationError(NO_FUTURE);
}

/** Credit balance next to what one run of the new schedule(s) costs (1 credit per message); `warning` when it won't cover it. */
async function creditsSummary(userId: number, needed: number) {
    const balance = await getBalance(userId);
    return { balance, ...(balance < needed ? { warning: `this run needs ${needed} credit${needed === 1 ? "" : "s"}, you have ${balance}; plans: https://berta.co/pricing` } : {}) };
}

/** A schedule on an unpaired device could only fail at send time. A device that is not the user's passes: the caller 404s it. */
async function assertDevicePaired(userId: number, deviceId: number) {
    const device = await db.selectFrom("devices").select("paired").where("user_id", "=", userId).where("device_id", "=", deviceId).executeTakeFirst();
    if (device && !device.paired) throw new DeviceNotPairedError();
}

/** An assistant cannot act on a hidden contact, or on a schedule to one. The caller's own queries 404 what is not the user's. */
async function assertContactVisible(userId: number, contactId: number) {
    if (isAssistant() && (await db.selectFrom("contacts").select("contact_id").where("user_id", "=", userId).where("contact_id", "=", contactId).where("from_google", "=", true).executeTakeFirst())) throw new NotFoundError();
}
async function assertScheduleVisible(userId: number, scheduleId: number) {
    if (!isAssistant()) return;
    const row = await db.selectFrom("schedules").select("contact_id").where("user_id", "=", userId).where("schedule_id", "=", scheduleId).executeTakeFirst();
    if (row) await assertContactVisible(userId, row.contact_id);
}

/** The recipient asked this user, or this device's number, to stop. Rows that are not the user's pass: the caller 404s them. */
async function assertNotOptedOut(userId: number, deviceId: number, contactId: number, executor: typeof db = db) {
    const row = await executor
        .selectFrom(["devices", "contacts"])
        .select(optedOut(userId, sql`devices.phone_number`, sql`contacts.phone`).as("out"))
        .where("devices.user_id", "=", userId)
        .where("devices.device_id", "=", deviceId)
        .where("contacts.user_id", "=", userId)
        .where("contacts.contact_id", "=", contactId)
        .executeTakeFirst();
    if (row?.out) throw new RecipientOptedOutError();
}

export const addSchedule = pinging(["schedules"], async function addSchedule(userId: number, input: unknown) {
    const values = addScheduleInput.parse(input);
    await assertContactVisible(userId, values.contact_id);
    await assertDevicePaired(userId, values.device_id);
    await assertNotOptedOut(userId, values.device_id, values.contact_id);
    await assertHasFutureOccurrence(userId, values.dtstart, values.rrule);
    try {
        const { schedule_id, run } = await withRoom(userId, "schedules", 1, async (trx) => {
            const { schedule_id } = await trx.insertInto("schedules").values({ user_id: userId, ...values }).returning("schedule_id").executeTakeFirstOrThrow();
            return { schedule_id, run: await planSchedule(trx, userId, schedule_id) };
        });
        queueRuns(run ? [run] : []);
        const { balance, warning } = await creditsSummary(userId, 1);
        return { ...(await getSchedule(userId, schedule_id)), credits: { balance, per_run: 1 }, ...(warning ? { warning } : {}) };
    } catch (err) {
        if (isForeignKeyViolation(err)) throw new NotFoundError();
        throw err;
    }
});

export const addSchedulesInput = z.object({ schedules: z.array(z.unknown()).min(1).max(BATCH_MAX) });

/**
 * Batch add (1 to 100 specs, same fields as addSchedule). Each spec is validated on its own (shape, the device/contact/template
 * belong to the user, the device is paired, the rule will send at least once): bad ones go to `invalid` with their index, the rest are created in one
 * statement. The schedule limit is checked once for the valid specs: if they don't fit, nothing is inserted.
 */
export const addSchedules = pinging(["schedules"], async function addSchedules(userId: number, input: unknown) {
    const { schedules } = addSchedulesInput.parse(input);
    const { timezone } = await getTimezone(userId);
    const now = new Date();
    const parsed: { index: number; values: z.infer<typeof addScheduleInput> }[] = [];
    const invalid: { index: number; error: string }[] = [];
    schedules.forEach((spec, index) => {
        const r = addScheduleInput.safeParse(spec);
        if (!r.success) invalid.push({ index, error: r.error.issues.map((i) => i.message).join("; ") });
        else if (!hasFutureOccurrence(timezone, r.data.dtstart, r.data.rrule, now)) invalid.push({ index, error: NO_FUTURE });
        else parsed.push({ index, values: r.data });
    });
    const owned = async (table: "contacts" | "templates", column: "contact_id" | "template_id", ids: number[]) =>
        new Set((await (db.selectFrom(table) as any).select(column).where(table === "contacts" ? contactVisible() : sql<boolean>`true`).where("user_id", "=", userId).where(column, "in", ids).execute()).map((r: any) => r[column] as number));
    const ids = (k: "device_id" | "contact_id" | "template_id") => [...new Set(parsed.map((p) => p.values[k]))];
    const pairedDevices = async (wanted: number[]) =>
        new Map((await db.selectFrom("devices").select(["device_id", "paired"]).where("user_id", "=", userId).where("device_id", "in", wanted).execute()).map((d) => [d.device_id, d.paired]));
    const [devices, contacts, templates] = parsed.length
        ? await Promise.all([pairedDevices(ids("device_id")), owned("contacts", "contact_id", ids("contact_id")), owned("templates", "template_id", ids("template_id"))])
        : [new Map<number, boolean>(), new Set<number>(), new Set<number>()];
    // The asked device and contact pairs that a removal blocks.
    const blocked = new Set(
        parsed.length
            ? (
                  await db
                      .selectFrom(["devices", "contacts"])
                      .select(["devices.device_id", "contacts.contact_id"])
                      .where("devices.user_id", "=", userId)
                      .where("devices.device_id", "in", ids("device_id"))
                      .where("contacts.user_id", "=", userId)
                      .where("contacts.contact_id", "in", ids("contact_id"))
                      .where(optedOut(userId, sql`devices.phone_number`, sql`contacts.phone`))
                      .execute()
              ).map((r) => `${r.device_id}:${r.contact_id}`)
            : [],
    );
    const valid = parsed.filter((p) => {
        const missing = !devices.has(p.values.device_id) ? "device" : !contacts.has(p.values.contact_id) ? "contact" : !templates.has(p.values.template_id) ? "template" : null;
        const error = missing
            ? `${missing} not found`
            : !devices.get(p.values.device_id)
              ? new DeviceNotPairedError().message
              : blocked.has(`${p.values.device_id}:${p.values.contact_id}`)
                ? new RecipientOptedOutError().message
                : null;
        if (error) invalid.push({ index: p.index, error });
        return !error;
    });
    invalid.sort((a, b) => a.index - b.index);
    let created: ReturnType<typeof presentSchedule>[] = [];
    if (valid.length) {
        const { rows, runs } = await withRoom(userId, "schedules", valid.length, async (trx) => {
            const rows = await trx.insertInto("schedules").values(valid.map((v) => ({ user_id: userId, ...v.values }))).returning("schedule_id").execute();
            const runs: QueuedRun[] = [];
            for (const { schedule_id } of rows) {
                const run = await planSchedule(trx, userId, schedule_id);
                if (run) runs.push(run);
            }
            return { rows, runs };
        });
        queueRuns(runs);
        created = (await scheduleRows(userId).where("schedules.schedule_id", "in", rows.map((r) => r.schedule_id)).orderBy("schedules.schedule_id").execute()).map(presentSchedule);
    }
    const { balance, warning } = await creditsSummary(userId, created.length);
    return { created, invalid, credits: { balance, per_run_total: created.length }, ...(warning ? { warning } : {}) };
});

// Changing a schedule re-plans it from the stored row: its pending runs are dropped (runs with a result stay), it is no longer
// completed, and it is planned again. A completed schedule that then has a next run is back, and must fit the schedule limit
// again; one without stays completed.
export const editSchedule = pinging(["schedules"], async function editSchedule(userId: number, input: unknown) {
    const { schedule_id, ...values } = editScheduleInput.parse(input);
    await assertScheduleVisible(userId, schedule_id);
    await assertContactVisible(userId, values.contact_id);
    const stored = (executor: typeof db) => executor.selectFrom("schedules").select(["dtstart", "rrule", "completed"]).where("user_id", "=", userId).where("schedule_id", "=", schedule_id);
    const changed = (s: { dtstart: Date | string; rrule: string }) => wallClock(s.dtstart) !== values.dtstart || s.rrule !== values.rrule;
    const current = await stored(db).executeTakeFirst();
    if (!current) throw new NotFoundError();
    // Only a changed start or rule must still have an occurrence ahead: a finished one-off can be renamed or re-pointed.
    if (changed(current)) await assertHasFutureOccurrence(userId, values.dtstart, values.rrule);
    await assertDevicePaired(userId, values.device_id);
    await assertNotOptedOut(userId, values.device_id, values.contact_id);
    let run: QueuedRun | null;
    try {
        run = await db.transaction().execute(async (trx) => {
            // The limits lock of withRoom first, then the schedule row, then its runs.
            await lockLimits(userId, trx);
            // Read again, locked: the planner may have completed it meanwhile.
            const locked = await stored(trx).forUpdate().executeTakeFirst();
            if (!locked) throw new NotFoundError();
            await trx.updateTable("schedules").set({ ...values, completed: false }).where("user_id", "=", userId).where("schedule_id", "=", schedule_id).execute();
            await dropPending(trx, userId, [schedule_id]);
            const run = await planSchedule(trx, userId, schedule_id);
            // Counted again now (planning completed it again otherwise): it must fit, itself included.
            if (locked.completed && !(await stored(trx).executeTakeFirstOrThrow()).completed) await assertCanAdd(userId, "schedules", 0, trx);
            return run;
        });
    } catch (err) {
        if (isForeignKeyViolation(err)) throw new NotFoundError();
        throw err;
    }
    queueRuns(run ? [run] : []);
    const { balance, warning } = await creditsSummary(userId, 1);
    return { ...(await getSchedule(userId, schedule_id)), credits: { balance, per_run: 1 }, ...(warning ? { warning } : {}) };
});

/**
 * Pause (`active: false`: nothing is sent, the pending runs are dropped) or resume a paused schedule: its pending runs are
 * dropped and it is planned from now on (nothing missed while paused is sent); resuming one that is not paused changes
 * nothing (the same refusals apply). Only the user resumes: new credits do not.
 */
export const setScheduleActive = pinging(["schedules"], async function setScheduleActive(userId: number, input: unknown) {
    const { schedule_id, active } = setScheduleActiveInput.parse(input);
    await assertScheduleVisible(userId, schedule_id);
    const run = await db.transaction().execute(async (trx) => {
        const locked = await trx.selectFrom("schedules").select(["device_id", "contact_id", "active"]).where("user_id", "=", userId).where("schedule_id", "=", schedule_id).forUpdate().executeTakeFirst();
        if (!locked) throw new NotFoundError();
        if (active) {
            const device = await trx.selectFrom("devices").select("paired").where("user_id", "=", userId).where("device_id", "=", locked.device_id).executeTakeFirst();
            if (!device?.paired) throw new DeviceNotPairedError();
            await assertNotOptedOut(userId, locked.device_id, locked.contact_id, trx);
            // Resuming a schedule that is not paused changes nothing: its pending run (perhaps due right now) stays.
            if (locked.active) return null;
        }
        await trx.updateTable("schedules").set({ active }).where("user_id", "=", userId).where("schedule_id", "=", schedule_id).execute();
        await dropPending(trx, userId, [schedule_id]);
        return active ? planSchedule(trx, userId, schedule_id) : null;
    });
    queueRuns(run ? [run] : []);
    return getSchedule(userId, schedule_id);
});

// Cascades to the schedule's runs. Their results (`sent`) stay: the credits they used are not given back.
export const deleteSchedule = pinging(["schedules"], async function deleteSchedule(userId: number, input: unknown): Promise<{ deleted: true }> {
    const { schedule_id } = deleteScheduleInput.parse(input);
    await assertScheduleVisible(userId, schedule_id);
    const res = await db.deleteFrom("schedules").where("user_id", "=", userId).where("schedule_id", "=", schedule_id).executeTakeFirst();
    if (Number(res.numDeletedRows) === 0) throw new NotFoundError();
    return { deleted: true };
});

// ---------------------------------------------------------------------------
// Group schedules: the same, for an imported group. The device is the group's, and there is no removal link.
// ---------------------------------------------------------------------------

const groupScheduleFields = {
    title: scheduleFields.title,
    group_id: z.coerce.number().int().positive(),
    template_id: templateId,
    dtstart: dtstartSchema,
    rrule: rruleSchema,
};
const groupScheduleId = z.coerce.number().int().positive();
export const addGroupScheduleInput = z.object(groupScheduleFields);
export const editGroupScheduleInput = z.object({ group_schedule_id: groupScheduleId, ...groupScheduleFields });
export const deleteGroupScheduleInput = z.object({ group_schedule_id: groupScheduleId });
export const setGroupScheduleActiveInput = z.object({ group_schedule_id: groupScheduleId, active: z.boolean() });

const groupScheduleRows = (userId: number) =>
    db
        .selectFrom("group_schedules")
        .innerJoin("groups", (j) => j.onRef("groups.user_id", "=", "group_schedules.user_id").onRef("groups.group_id", "=", "group_schedules.group_id"))
        .innerJoin("devices", (j) => j.onRef("devices.user_id", "=", "groups.user_id").onRef("devices.device_id", "=", "groups.device_id"))
        .innerJoin("templates", (j) => j.onRef("templates.user_id", "=", "group_schedules.user_id").onRef("templates.template_id", "=", "group_schedules.template_id"))
        .leftJoin("media", (j) => j.onRef("media.user_id", "=", "templates.user_id").onRef("media.template_id", "=", "templates.template_id"))
        .select([
            "group_schedules.group_schedule_id",
            "group_schedules.title",
            "groups.device_id",
            "devices.name as device_name",
            "group_schedules.group_id",
            "groups.name as group_name",
            "group_schedules.template_id",
            "templates.name as template_name",
            "templates.body as template_body",
            "media.hash",
            "media.type",
            "group_schedules.dtstart",
            "group_schedules.rrule",
            "group_schedules.completed",
            "group_schedules.active",
        ])
        .select(
            sql<Date | null>`(select min(r.at) from run_at r where r.user_id = group_schedules.user_id and r.group_schedule_id = group_schedules.group_schedule_id
                and r.at > ${new Date(Date.now() - RUN_LATE_MS)} and not exists (select 1 from sent where sent.run_at_id = r.run_at_id))`.as("next_run"),
        )
        .select(footerApplies(userId).as("footer"))
        .where("group_schedules.user_id", "=", userId);

type GroupScheduleRow = Awaited<ReturnType<ReturnType<typeof groupScheduleRows>["execute"]>>[number];
const presentGroupSchedule = ({ template_body, hash, type, footer, ...r }: GroupScheduleRow) => {
    const image = mediaRef(hash, type);
    return {
        ...r,
        dtstart: wallClock(r.dtstart),
        description: describeSchedule(r.dtstart, r.rrule),
        /** The message as it will be sent (the group's name filled in, the footer added), with the template's image if any. */
        message: withFooter(renderTemplate(template_body, { first_name: r.group_name, last_name: "" }), footer),
        image_url: image && mediaUrl(image),
    };
};

export async function listGroupSchedules(userId: number) {
    const rows = await groupScheduleRows(userId).orderBy("group_schedules.group_schedule_id").execute();
    return rows.map(presentGroupSchedule);
}

async function getGroupSchedule(userId: number, id: number) {
    const row = await groupScheduleRows(userId).where("group_schedules.group_schedule_id", "=", id).executeTakeFirst();
    if (!row) throw new NotFoundError();
    return presentGroupSchedule(row);
}

/** The group must be the user's, and its device paired. */
async function assertGroupPaired(userId: number, groupId: number, executor: typeof db = db) {
    const row = await executor
        .selectFrom("groups")
        .innerJoin("devices", (j) => j.onRef("devices.user_id", "=", "groups.user_id").onRef("devices.device_id", "=", "groups.device_id"))
        .select("devices.paired")
        .where("groups.user_id", "=", userId)
        .where("groups.group_id", "=", groupId)
        .executeTakeFirst();
    if (!row) throw new NotFoundError();
    if (!row.paired) throw new DeviceNotPairedError();
}

/** Queues the new run and answers with the schedule and the credits it needs. */
async function groupScheduleSaved(userId: number, groupScheduleId: number, run: QueuedRun | null) {
    queueRuns(run ? [run] : []);
    const { balance, warning } = await creditsSummary(userId, 1);
    return { ...(await getGroupSchedule(userId, groupScheduleId)), credits: { balance, per_run: 1 }, ...(warning ? { warning } : {}) };
}

export const addGroupSchedule = pinging(["schedules"], async function addGroupSchedule(userId: number, input: unknown) {
    const values = addGroupScheduleInput.parse(input);
    await assertGroupPaired(userId, values.group_id);
    await assertHasFutureOccurrence(userId, values.dtstart, values.rrule);
    try {
        const { id, run } = await withRoom(userId, "schedules", 1, async (trx) => {
            const { group_schedule_id: id } = await trx.insertInto("group_schedules").values({ user_id: userId, ...values }).returning("group_schedule_id").executeTakeFirstOrThrow();
            return { id, run: await planGroupSchedule(trx, userId, id) };
        });
        return groupScheduleSaved(userId, id, run);
    } catch (err) {
        if (isForeignKeyViolation(err)) throw new NotFoundError();
        throw err;
    }
});

// As editSchedule: re-planned from the stored row, and a completed one that is back must fit the limit.
export const editGroupSchedule = pinging(["schedules"], async function editGroupSchedule(userId: number, input: unknown) {
    const { group_schedule_id: id, ...values } = editGroupScheduleInput.parse(input);
    const stored = (executor: typeof db) => executor.selectFrom("group_schedules").select(["dtstart", "rrule", "completed"]).where("user_id", "=", userId).where("group_schedule_id", "=", id);
    const current = await stored(db).executeTakeFirst();
    if (!current) throw new NotFoundError();
    if (wallClock(current.dtstart) !== values.dtstart || current.rrule !== values.rrule) await assertHasFutureOccurrence(userId, values.dtstart, values.rrule);
    await assertGroupPaired(userId, values.group_id);
    let run: QueuedRun | null;
    try {
        run = await db.transaction().execute(async (trx) => {
            await lockLimits(userId, trx);
            const locked = await stored(trx).forUpdate().executeTakeFirst();
            if (!locked) throw new NotFoundError();
            await trx.updateTable("group_schedules").set({ ...values, completed: false }).where("user_id", "=", userId).where("group_schedule_id", "=", id).execute();
            await dropPending(trx, userId, [id], "group_schedule_id");
            const run = await planGroupSchedule(trx, userId, id);
            if (locked.completed && !(await stored(trx).executeTakeFirstOrThrow()).completed) await assertCanAdd(userId, "schedules", 0, trx);
            return run;
        });
    } catch (err) {
        if (isForeignKeyViolation(err)) throw new NotFoundError();
        throw err;
    }
    return groupScheduleSaved(userId, id, run);
});

/** As setScheduleActive: pause, or resume from now on. */
export const setGroupScheduleActive = pinging(["schedules"], async function setGroupScheduleActive(userId: number, input: unknown) {
    const { group_schedule_id: id, active } = setGroupScheduleActiveInput.parse(input);
    const run = await db.transaction().execute(async (trx) => {
        const locked = await trx.selectFrom("group_schedules").select(["group_id", "active"]).where("user_id", "=", userId).where("group_schedule_id", "=", id).forUpdate().executeTakeFirst();
        if (!locked) throw new NotFoundError();
        if (active) {
            await assertGroupPaired(userId, locked.group_id, trx);
            if (locked.active) return null;
        }
        await trx.updateTable("group_schedules").set({ active }).where("user_id", "=", userId).where("group_schedule_id", "=", id).execute();
        await dropPending(trx, userId, [id], "group_schedule_id");
        return active ? planGroupSchedule(trx, userId, id) : null;
    });
    queueRuns(run ? [run] : []);
    return getGroupSchedule(userId, id);
});

export const deleteGroupSchedule = pinging(["schedules"], async function deleteGroupSchedule(userId: number, input: unknown): Promise<{ deleted: true }> {
    const { group_schedule_id } = deleteGroupScheduleInput.parse(input);
    const res = await db.deleteFrom("group_schedules").where("user_id", "=", userId).where("group_schedule_id", "=", group_schedule_id).executeTakeFirst();
    if (Number(res.numDeletedRows) === 0) throw new NotFoundError();
    return { deleted: true };
});

// ---------------------------------------------------------------------------
// Usage: quota counters plus the paged history of past messages
// ---------------------------------------------------------------------------

export const getUsageInput = z.object({ page: z.coerce.number().int().min(1).max(USAGE_PAGE_MAX).default(1) });

/**
 * The user's past messages: each result (`sent`) with its run. Deleting a schedule, contact, template or device deletes
 * its runs, so they leave the history; their results stay and are still charged.
 */
const results = (userId: number) =>
    db
        .selectFrom("sent")
        .innerJoin("run_at", (j) => j.onRef("run_at.user_id", "=", "sent.user_id").onRef("run_at.run_at_id", "=", "sent.run_at_id"))
        .where(runVisible())
        .where("sent.user_id", "=", userId);

export async function getUsageHistory(userId: number, input: unknown) {
    const { page } = getUsageInput.parse(input ?? {});
    const [usage, total, items] = await Promise.all([
        getUsage(userId),
        results(userId).select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
        results(userId)
            .leftJoin("schedules", (j) => j.onRef("schedules.user_id", "=", "run_at.user_id").onRef("schedules.schedule_id", "=", "run_at.schedule_id"))
            .leftJoin("contacts", (j) => j.on(sql<boolean>`contacts.user_id = run_at.user_id and contacts.contact_id = coalesce(schedules.contact_id, run_at.contact_id)`))
            .leftJoin("group_schedules", (j) => j.onRef("group_schedules.user_id", "=", "run_at.user_id").onRef("group_schedules.group_schedule_id", "=", "run_at.group_schedule_id"))
            .leftJoin("groups", (j) => j.onRef("groups.user_id", "=", "group_schedules.user_id").onRef("groups.group_id", "=", "group_schedules.group_id"))
            .select([
                "run_at.run_at_id as run_id",
                "run_at.schedule_id",
                "run_at.group_schedule_id",
                sql<string | null>`coalesce(schedules.title, group_schedules.title)`.as("title"),
                // The name as it was sent to (a group's too); a run that never got that far has the contact's or group's.
                sql<string>`coalesce(run_at.recipient_name, contacts.name, groups.name)`.as("contact_name"),
                "sent.status",
                "run_at.body",
                "sent.error",
                "run_at.at as scheduled_for",
                sql<Date | null>`case when sent.status = 'sent' then sent.created_at end`.as("sent_at"),
                "sent.created_at",
            ])
            .orderBy("sent.created_at", "desc")
            .orderBy("sent.run_at_id", "desc")
            .limit(USAGE_PAGE_SIZE)
            .offset((page - 1) * USAGE_PAGE_SIZE)
            .execute(),
    ]);
    const n = Number(total.n);
    return { usage, page, page_size: USAGE_PAGE_SIZE, total: n, pages: Math.max(1, Math.ceil(n / USAGE_PAGE_SIZE)), items };
}

// ---------------------------------------------------------------------------
// Analytics: what became of the recent messages, and who used the removal link
// ---------------------------------------------------------------------------

/**
 * The results of the last ANALYTICS_DAYS days, as in the history above (`missed` counts as failed; a pending run is neither),
 * and the recipients who asked to stop, once per number, newest first.
 */
export async function getAnalytics(userId: number) {
    const since = new Date(Date.now() - ANALYTICS_DAYS * 86_400_000);
    const messages = results(userId)
        .where("sent.created_at", ">=", since)
        .select([sql<string>`count(*) filter (where sent.status = 'sent')`.as("sent"), sql<string>`count(*) filter (where sent.status in ('failed', 'missed'))`.as("failed")])
        .executeTakeFirstOrThrow();
    // One row per number: the first time it asked.
    const removed = db
        .selectFrom("removals")
        .where(phoneVisible(userId))
        .select((eb) => ["phone", eb.fn.min("created_at").as("created_at")])
        .where("user_id", "=", userId)
        .groupBy("phone")
        .as("o");
    const [message, counts, items] = await Promise.all([
        messages,
        db
            .selectFrom(removed)
            .select([sql<string>`count(*)`.as("total"), sql<string>`count(*) filter (where o.created_at >= ${since})`.as("recent")])
            .executeTakeFirstOrThrow(),
        db
            .selectFrom(removed)
            .leftJoin("contacts", (j) => j.on("contacts.user_id", "=", userId).onRef("contacts.phone", "=", "o.phone"))
            .select(["o.phone", "contacts.name as contact_name", "o.created_at"])
            .orderBy("o.created_at", "desc")
            .limit(OPT_OUTS_LISTED)
            .execute(),
    ]);
    return {
        days: ANALYTICS_DAYS,
        sent: Number(message.sent),
        failed: Number(message.failed),
        opt_outs: { total: Number(counts.total), recent: Number(counts.recent), items },
    };
}

// Referrals (src/referrals.ts): the user's link and the friends they referred.
export { getReferral } from "./referrals";

// ---------------------------------------------------------------------------
// Feedback: public plain text, never editable, the author can delete it (src/feedback-page.tsx is the web face).
// ---------------------------------------------------------------------------

export const sendFeedbackInput = z.object({
    body: z.string().trim().min(1).max(FEEDBACK_MAX),
    type: z.enum(FEEDBACK_TYPES).default("other"),
});
export const voteFeedbackInput = z.object({ feedback_id: z.coerce.number().int().positive(), vote: z.boolean().default(true) });
export const deleteFeedbackInput = z.object({ feedback_id: z.coerce.number().int().positive() });

export async function sendFeedback(userId: number, input: unknown): Promise<{ feedback_id: number; remaining: number }> {
    const { body, type } = sendFeedbackInput.parse(input);
    await assertCanAddFeedback(userId);
    const row = await db.insertInto("feedback").values({ user_id: userId, body, type: FeedbackType[type] }).returning("feedback_id").executeTakeFirstOrThrow();
    notifyDiscord("feedback", `user #${userId} (${type}): ${body}`, `feedback:${body}`);
    return { feedback_id: row.feedback_id, remaining: await getFeedbackRemaining(userId) };
}

/** Feedback (all of it, or one type), most voted first then newest. `userId` null is the anonymous public view. Never exposes authors. */
export async function listFeedback(userId: number | null, type?: FeedbackTypeName) {
    const me = userId ?? -1;
    const rows = await db
        .selectFrom("feedback as f")
        .$if(type !== undefined, (q) => q.where("f.type", "=", FeedbackType[type!]))
        .select((eb) => [
            "f.feedback_id",
            "f.type",
            "f.body",
            "f.created_at",
            eb.selectFrom("feedback_votes as v").select(sql<string>`count(*)`.as("n")).whereRef("v.feedback_id", "=", "f.feedback_id").as("votes"),
            eb.exists(eb.selectFrom("feedback_votes as v").select("v.user_id").whereRef("v.feedback_id", "=", "f.feedback_id").where("v.user_id", "=", me)).as("voted"),
            sql<boolean>`f.user_id = ${me}`.as("mine"),
        ])
        .orderBy(sql`(select count(*) from feedback_votes v where v.feedback_id = f.feedback_id)`, "desc")
        .orderBy("f.created_at", "desc")
        .orderBy("f.feedback_id", "desc")
        .execute();
    return {
        feedback: rows.map((r) => ({ feedback_id: r.feedback_id, type: feedbackTypeName(r.type), body: r.body, created_at: r.created_at, votes: Number(r.votes), voted: Boolean(r.voted), mine: Boolean(r.mine) })),
        remaining: userId === null ? 0 : await getFeedbackRemaining(userId),
    };
}

/** Sets (default) or removes the user's vote; idempotent. Voting on your own feedback is allowed. */
export async function voteFeedback(userId: number, input: unknown): Promise<{ feedback_id: number; votes: number; voted: boolean }> {
    const { feedback_id, vote } = voteFeedbackInput.parse(input);
    const exists = await db.selectFrom("feedback").select("feedback_id").where("feedback_id", "=", feedback_id).executeTakeFirst();
    if (!exists) throw new NotFoundError();
    if (vote) await db.insertInto("feedback_votes").values({ feedback_id, user_id: userId }).onConflict((oc) => oc.doNothing()).execute();
    else await db.deleteFrom("feedback_votes").where("feedback_id", "=", feedback_id).where("user_id", "=", userId).execute();
    const n = await db.selectFrom("feedback_votes").select(sql<string>`count(*)`.as("n")).where("feedback_id", "=", feedback_id).executeTakeFirstOrThrow();
    return { feedback_id, votes: Number(n.n), voted: vote };
}

export async function deleteFeedback(userId: number, input: unknown): Promise<{ deleted: true }> {
    const { feedback_id } = deleteFeedbackInput.parse(input);
    const res = await db.deleteFrom("feedback").where("user_id", "=", userId).where("feedback_id", "=", feedback_id).executeTakeFirst();
    if (Number(res.numDeletedRows) === 0) throw new NotFoundError();
    return { deleted: true };
}

/** Marks the public feedback page as seen (clears the dashboard menu dot). */
export async function markFeedbackSeen(userId: number): Promise<{ ok: true }> {
    await db.updateTable("users").set({ feedback_seen_at: sql`now()` }).where("user_id", "=", userId).execute();
    return { ok: true };
}

/** True when someone else's feedback is newer than the user's last visit to the feedback page. */
export async function hasUnseenFeedback(userId: number): Promise<boolean> {
    const row = await db
        .selectFrom("users")
        .select((eb) => eb.exists(eb.selectFrom("feedback as f").select("f.feedback_id").where("f.user_id", "<>", userId).whereRef("f.created_at", ">", "users.feedback_seen_at")).as("unseen"))
        .where("user_id", "=", userId)
        .executeTakeFirst();
    return Boolean(row?.unseen);
}
