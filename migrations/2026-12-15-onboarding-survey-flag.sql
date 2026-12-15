-- The onboarding questionnaire is the newest survey flagged `onboarding` for the user's language (no deploy to change it). Apply BEFORE deploying.
ALTER TABLE surveys ADD COLUMN IF NOT EXISTS onboarding boolean NOT NULL DEFAULT false;
-- The current ones (en 12, he 13, es 14, pt 15).
UPDATE surveys SET onboarding = true WHERE survey_id IN (12, 13, 14, 15);
