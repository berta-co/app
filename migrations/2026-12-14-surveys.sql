-- Surveys (src/surveys.ts). Apply BEFORE deploying.
-- ---------------------------------------------------------------------------
-- surveys (src/surveys.ts): created by `bun scripts/survey.ts` from a JSON file, each in one language (`lang`, chosen by the
--   author). `questions` is an ordered list; once a survey has a response its questions are never edited (answers refer to
--   question and option ids). `credits` gift credits go to whoever answers (0 = none), `max_responses` NULL = no cap.
--   survey_responses: one per user and survey; the identity is kept on purpose (the admin sees who answered). `credits` is what was granted.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS surveys (
    survey_id     int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title         text        NOT NULL,
    lang          text        NOT NULL CHECK (lang IN ('en', 'he', 'es')),
    intro         text,
    questions     jsonb       NOT NULL,
    credits       int         NOT NULL DEFAULT 0 CHECK (credits >= 0),
    open          boolean     NOT NULL DEFAULT true,
    max_responses int         CHECK (max_responses > 0),
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS survey_responses (
    survey_id   int         NOT NULL REFERENCES surveys ON DELETE CASCADE,
    user_id     int         NOT NULL REFERENCES users ON DELETE CASCADE,
    answers     jsonb       NOT NULL,
    credits     int         NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (survey_id, user_id)
);
CREATE INDEX IF NOT EXISTS survey_responses_user_idx ON survey_responses (user_id);
