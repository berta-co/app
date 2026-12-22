// Contacts imported from Google are never shown to an AI assistant (MCP): Google's Limited Use rules forbid passing its user
// data to AI services that may train on it, and we cannot tell which one a user connects. Everything an MCP tool runs is
// inside `asAssistant`; the queries in src/api.ts filter with these conditions, so the web app sees every contact.
import { AsyncLocalStorage } from "node:async_hooks"
import { sql } from "kysely"

const scope = new AsyncLocalStorage<true>()

export const asAssistant = <T>(fn: () => T): T => scope.run(true, fn)
export const isAssistant = (): boolean => scope.getStore() === true

/** For a query with `contacts` in it (an outer join too: a row without a contact passes). */
export const contactVisible = () => (isAssistant() ? sql<boolean>`contacts.from_google is not true` : sql<boolean>`true`)

/** For a query with `run_at` in it: its contact (its own, or its schedule's) is not a hidden one. */
export const runVisible = () =>
    isAssistant()
        ? sql<boolean>`not exists (select 1 from contacts hc where hc.user_id = run_at.user_id and hc.from_google and hc.contact_id = coalesce(run_at.contact_id,
              (select hs.contact_id from schedules hs where hs.user_id = run_at.user_id and hs.schedule_id = run_at.schedule_id)))`
        : sql<boolean>`true`

/** For the `removals` rows (grouped by number as `removals.phone`): the number is not a hidden contact's. */
export const phoneVisible = (userId: number) =>
    isAssistant() ? sql<boolean>`not exists (select 1 from contacts hc where hc.user_id = ${userId} and hc.from_google and hc.phone = removals.phone)` : sql<boolean>`true`
