// Usage: bun migrations/apply.ts <file.sql>  — runs the file against the live DB in one transaction.
import { sql } from "kysely";
import { db } from "../db";

const file = process.argv[2];
if (!file) throw new Error("usage: bun migrations/apply.ts <file.sql>");
const text = await Bun.file(file).text();
await db.transaction().execute(async (trx) => {
    // Bun.sql's unsafe() runs multi-statement text when there are no parameters.
    await sql.raw(text).execute(trx);
});
console.log(`applied ${file}`);
process.exit(0);
