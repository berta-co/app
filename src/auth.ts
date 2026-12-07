// Two ways to learn who is calling; both only resolve a user id, then the same src/api.ts functions run.
import type { Context } from "hono";
import { getUserIdFromBearer } from "./oauth";
import { getSession } from "./session";

/** Web UI: the signed session cookie. */
export const getUserIdFromCookie = (c: Context): number | null => getSession(c)?.user_id ?? null;

/** MCP: an OAuth access token in the Authorization header (see src/oauth.ts). */
export const getUserIdFromOAuth = (c: Context): Promise<number | null> => getUserIdFromBearer(c.req.header("authorization"));
