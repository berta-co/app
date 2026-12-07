// HTTP face of src/api.ts for the web UI. Cookie auth only; MCP has its own wrapper in src/mcp.ts.
import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError, z, type ZodType } from "zod";
import { addGroupSchedule, addGroupScheduleInput, deleteGroupSchedule, editGroupSchedule, editGroupScheduleInput, listGroupSchedules, setGroupScheduleActive, setGroupScheduleActiveInput, TooSoonError, WhatsAppUnavailableError, addGroup, addGroupInput, deleteGroup, getGroups, getGroupsInput, listGroups, getAnalytics, getReferral, DeviceNotPairedError, DuplicatePhoneError, NotFoundError, ValidationError, addContact, addContactInput, addContacts, addContactsInput, addSchedule, addScheduleInput, addSchedules, addSchedulesInput, addTemplate, addTemplateInput, editTemplateInput, deleteContact, deleteFeedback, deletePushToken, deleteSchedule, editScheduleInput, deleteTemplate, deleteTemplateImage, editContact, editSchedule, editTemplate, getTimezone, getUsageHistory, listContacts, listDevices, listSchedules, listTemplates, pushTokenInput, registerPushToken, sendFeedback, sendFeedbackInput, sendMessage, sendMessageInput, setScheduleActive, setTemplateImage, setTemplateImageInput, setTimezone, setTimezoneInput, voteFeedback } from "./api";
import { reportError } from "./discord";
import { MediaError } from "./media";
import { getUserIdFromCookie } from "./auth";
import { reportChanges } from "./changes";
import { LimitError } from "./quota";
import { RecipientOptedOutError } from "./removals";
import { hasAcceptedTerms } from "./terms";
import { isActive } from "./waitlist";
import { origin } from "./origin";

type Env = { Variables: { user_id: number } };

/** Types a JSON body from its zod schema (for Hono RPC) and keeps today's 400 shape: `{ error: "invalid", issues }`. */
const body = <T extends ZodType>(schema: T) =>
    zValidator("json", schema, (result, c) => {
        if (!result.success) return c.json({ error: "invalid" as const, issues: result.error.issues }, 400);
    });

const onError = (err: Error, c: Context<Env>) => {
    if (err instanceof ZodError) return c.json({ error: "invalid", issues: err.issues }, 400);
    if (err instanceof HTTPException && err.status === 400) return c.json({ error: "invalid", message: err.message }, 400); // e.g. malformed JSON caught by a validator
    if (err instanceof LimitError) return c.json({ error: "limit", resource: err.resource, limit: err.limit, ...(err.remaining === undefined ? {} : { remaining: err.remaining }) }, 429);
    if (err instanceof DuplicatePhoneError) return c.json({ error: "duplicate_phone" }, 409);
    if (err instanceof DeviceNotPairedError) return c.json({ error: "device_not_paired" }, 409);
    if (err instanceof RecipientOptedOutError) return c.json({ error: "recipient_opted_out" }, 409);
    if (err instanceof TooSoonError) return c.json({ error: "too_soon" }, 429);
    if (err instanceof WhatsAppUnavailableError) return c.json({ error: "whatsapp_unavailable" }, 502);
    if (err instanceof MediaError) return c.json({ error: "invalid_image", reason: err.reason, message: err.message }, 400);
    if (err instanceof ValidationError) return c.json({ error: "invalid", message: err.message }, 400);
    if (err instanceof NotFoundError) return c.json({ error: "not_found" }, 404);
    console.error(err);
    reportError("api", err);
    return c.json({ error: "internal" }, 500);
};

const withBody = (input: unknown, extra: Record<string, unknown>) => ({ ...(input && typeof input === "object" ? input : {}), ...extra });

// One chained expression so Hono RPC can infer the client (`hc<ApiType>`, see src/client/api.ts).
export const apiRoutes = new Hono<Env>()
    .use("*", async (c, next) => {
        const userId = getUserIdFromCookie(c);
        if (userId === null) return c.json({ error: "unauthorized" }, 401);
        if (!(await isActive(userId))) return c.json({ error: "waitlist" }, 403);
        if (!(await hasAcceptedTerms(c, userId))) return c.json({ error: "terms_required" }, 403);
        c.set("user_id", userId);
        await next();
    })
    .use("*", reportChanges)
    .onError(onError)
    .get("/timezone", async (c) => c.json(await getTimezone(c.get("user_id"))))
    .put("/timezone", body(setTimezoneInput), async (c) => c.json(await setTimezone(c.get("user_id"), c.req.valid("json"))))
    .post("/push-token", body(pushTokenInput), async (c) => c.json(await registerPushToken(c.get("user_id"), c.req.valid("json"))))
    .delete("/push-token", body(pushTokenInput), async (c) => c.json(await deletePushToken(c.get("user_id"), c.req.valid("json"))))
    .get("/contacts", async (c) => c.json(await listContacts(c.get("user_id"))))
    .post("/contacts", body(addContactsInput), async (c) => c.json(await addContacts(c.get("user_id"), c.req.valid("json")), 201))
    .post("/contact", body(addContactInput), async (c) => c.json(await addContact(c.get("user_id"), c.req.valid("json")), 201))
    .put("/contact/:id", body(addContactInput), async (c) => c.json(await editContact(c.get("user_id"), withBody(c.req.valid("json"), { contact_id: c.req.param("id") }))))
    .delete("/contact/:id", async (c) => c.json(await deleteContact(c.get("user_id"), { contact_id: c.req.param("id") })))
    .get("/groups", async (c) => c.json(await listGroups(c.get("user_id"))))
    // A POST: it costs a credit.
    .post("/groups/fetch", body(getGroupsInput), async (c) => c.json(await getGroups(c.get("user_id"), c.req.valid("json"))))
    .post("/group", body(addGroupInput), async (c) => c.json(await addGroup(c.get("user_id"), c.req.valid("json")), 201))
    .delete("/group/:id", async (c) => c.json(await deleteGroup(c.get("user_id"), { group_id: c.req.param("id") })))
    .get("/group-schedules", async (c) => c.json(await listGroupSchedules(c.get("user_id"))))
    .post("/group-schedule", body(addGroupScheduleInput), async (c) => c.json(await addGroupSchedule(c.get("user_id"), c.req.valid("json")), 201))
    .put("/group-schedule/:id", body(editGroupScheduleInput.omit({ group_schedule_id: true })), async (c) =>
        c.json(await editGroupSchedule(c.get("user_id"), { ...c.req.valid("json"), group_schedule_id: c.req.param("id") })),
    )
    .put("/group-schedule/:id/active", body(setGroupScheduleActiveInput.omit({ group_schedule_id: true })), async (c) =>
        c.json(await setGroupScheduleActive(c.get("user_id"), { ...c.req.valid("json"), group_schedule_id: c.req.param("id") })),
    )
    .delete("/group-schedule/:id", async (c) => c.json(await deleteGroupSchedule(c.get("user_id"), { group_schedule_id: c.req.param("id") })))
    .get("/devices", async (c) => c.json(await listDevices(c.get("user_id"), origin(c))))
    .get("/templates", async (c) => c.json(await listTemplates(c.get("user_id"), origin(c))))
    .post("/template", body(addTemplateInput), async (c) => c.json(await addTemplate(c.get("user_id"), c.req.valid("json"), origin(c)), 201))
    .put("/template/:id", body(editTemplateInput.omit({ template_id: true })), async (c) => c.json(await editTemplate(c.get("user_id"), withBody(c.req.valid("json"), { template_id: c.req.param("id") }))))
    .delete("/template/:id", async (c) => c.json(await deleteTemplate(c.get("user_id"), { template_id: c.req.param("id") })))
    .put("/template/:id/image", body(setTemplateImageInput.omit({ template_id: true })), async (c) => c.json(await setTemplateImage(c.get("user_id"), withBody(c.req.valid("json"), { template_id: c.req.param("id") }))))
    .delete("/template/:id/image", async (c) => c.json(await deleteTemplateImage(c.get("user_id"), { template_id: c.req.param("id") })))
    .post("/send", body(sendMessageInput), async (c) => c.json(await sendMessage(c.get("user_id"), c.req.valid("json")), 202))
    .get("/schedules", async (c) => c.json(await listSchedules(c.get("user_id"))))
    .post("/schedules", body(addSchedulesInput), async (c) => c.json(await addSchedules(c.get("user_id"), c.req.valid("json")), 201))
    .post("/schedule", body(addScheduleInput), async (c) => c.json(await addSchedule(c.get("user_id"), c.req.valid("json")), 201))
    .put("/schedule/:id", body(editScheduleInput.omit({ schedule_id: true })), async (c) => c.json(await editSchedule(c.get("user_id"), withBody(c.req.valid("json"), { schedule_id: c.req.param("id") }))))
    .put("/schedule/:id/active", body(z.object({ active: z.boolean() })), async (c) => c.json(await setScheduleActive(c.get("user_id"), { schedule_id: c.req.param("id"), active: c.req.valid("json").active })))
    .delete("/schedule/:id", async (c) => c.json(await deleteSchedule(c.get("user_id"), { schedule_id: c.req.param("id") })))
    .get("/analytics", async (c) => c.json(await getAnalytics(c.get("user_id"))))
    .get("/referral", async (c) => c.json(await getReferral(c.get("user_id"))))
    .get("/usage", async (c) => c.json(await getUsageHistory(c.get("user_id"), { page: c.req.query("page") })))
    .post("/feedback", body(sendFeedbackInput), async (c) => c.json(await sendFeedback(c.get("user_id"), c.req.valid("json")), 201))
    .delete("/feedback/:id", async (c) => c.json(await deleteFeedback(c.get("user_id"), { feedback_id: c.req.param("id") })))
    .put("/feedback/:id/vote", async (c) => c.json(await voteFeedback(c.get("user_id"), { feedback_id: c.req.param("id"), vote: true })))
    .delete("/feedback/:id/vote", async (c) => c.json(await voteFeedback(c.get("user_id"), { feedback_id: c.req.param("id"), vote: false })));

export type ApiType = typeof apiRoutes;
