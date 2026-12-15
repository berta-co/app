// Usage: bun scripts/survey.ts <file.json>  — creates a survey from a file (src/surveys.ts `surveyDefinition`) and prints its address.
//        bun scripts/survey.ts close|open <survey_id>
//        bun scripts/survey.ts invite <survey_id> never_paired [days_after_activation] | invite <survey_id> off   (job/surveys.ts emails the invitations)
// Writes to the database of the environment (live unless TEST_PG_PORT is set). Questions are never edited once answered: make a new survey.
import { db, SURVEY_AUDIENCES, type SurveyAudience } from "../db"
import { SITE_ORIGIN } from "../src/origin"
import { surveyDefinition } from "../src/surveys"

const [first, second] = process.argv.slice(2)
if ((first === "close" || first === "open") && /^\d+$/.test(second ?? "")) {
    await db.updateTable("surveys").set({ open: first === "open" }).where("survey_id", "=", Number(second)).execute()
    console.log(`survey ${second} is ${first === "open" ? "open" : "closed"}`)
} else if (first === "invite" && /^\d+$/.test(second ?? "")) {
    const [audience, days] = process.argv.slice(4)
    if (audience !== "off" && !SURVEY_AUDIENCES.includes(audience as SurveyAudience)) throw new Error(`audience: off or ${SURVEY_AUDIENCES.join(", ")}`)
    const set = audience === "off" ? { invite_audience: null } : { invite_audience: audience as SurveyAudience, ...(days ? { invite_delay_days: Number(days) } : {}) }
    await db.updateTable("surveys").set(set).where("survey_id", "=", Number(second)).execute()
    console.log(`survey ${second}: invitations ${audience === "off" ? "off" : `to ${audience}${days ? `, ${days} days after activation` : ""}`}`)
} else if (first && !second) {
    const def = surveyDefinition.parse(await Bun.file(first).json())
    const row = await db
        .insertInto("surveys")
        .values({ title: def.title, lang: def.lang, intro: def.intro ?? null, credits: def.credits, max_responses: def.max_responses ?? null, onboarding: def.onboarding, questions: def.questions, invite_audience: def.invite?.audience ?? null, ...(def.invite ? { invite_delay_days: def.invite.after_days } : {}) })
        .returning("survey_id")
        .executeTakeFirstOrThrow()
    console.log(`survey ${row.survey_id} created: ${SITE_ORIGIN}/${def.lang}/survey/${row.survey_id}`)
} else throw new Error("usage: bun scripts/survey.ts <file.json> | close|open <survey_id> | invite <survey_id> never_paired [days] | invite <survey_id> off")
process.exit(0)
