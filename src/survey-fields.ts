// A survey's form field names, shared by the survey page (src/surveys.ts) and the dashboard's onboarding questionnaire: no imports
// but a type, so the client bundle can use them.
import type { SurveyQuestion } from "../db"

/** Form field names: the answer to a question is `q_<id>` (an option id, several for multiple choice, or the text) and an "other" text is `q_<id>_other`. */
export const field = (q: Pick<SurveyQuestion, "id">) => `q_${q.id}`
export const otherField = (q: Pick<SurveyQuestion, "id">) => `q_${q.id}_other`
