-- Onboarding questions are saved one by one (src/onboarding-answers.ts), no longer as a survey response. Apply BEFORE deploying.
CREATE TABLE IF NOT EXISTS onboarding_answers (
    user_id   int         NOT NULL REFERENCES users ON DELETE CASCADE,
    question  text        NOT NULL,
    survey_id int         NOT NULL,
    answer    jsonb       NOT NULL,
    at        timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, question)
);
