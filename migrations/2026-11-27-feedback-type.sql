-- Feedback has a type: bug / feature / question / other, an app-level enum (FeedbackType in db.ts). Existing rows are other.
ALTER TABLE feedback ADD COLUMN type smallint NOT NULL DEFAULT 3;
