// What the worker sent recently, so that it can send a message again when a recipient's phone asks (it could not decrypt
// it). Baileys keeps this in memory for a few minutes and per connection only; the request may come days later.
import { proto } from "@whiskeysockets/baileys"
import { db } from "../db"
import { SENT_KEEP_MS } from "../src/limits"

export async function saveSent(device_id: number, message_id: string, message: proto.IMessage, now = new Date()): Promise<void> {
    await db.deleteFrom("wa_messages").where("created_at", "<", new Date(now.getTime() - SENT_KEEP_MS)).execute()
    await db
        .insertInto("wa_messages")
        .values({ device_id, message_id, message: Buffer.from(proto.Message.encode(message).finish()), created_at: now })
        .onConflict((oc) => oc.columns(["device_id", "message_id"]).doNothing())
        .execute()
}

export async function loadSent(device_id: number, message_id: string): Promise<proto.IMessage | undefined> {
    const row = await db.selectFrom("wa_messages").select("message").where("device_id", "=", device_id).where("message_id", "=", message_id).executeTakeFirst()
    return row && proto.Message.decode(row.message)
}
