-- Onboarding steps (src/onboarding.ts). Users that ever paired a device are backfilled as done (Paired = 6,
-- QuestionnaireSkipped = 2, TestSkipped = 4, Done = 5), so nobody who works today is gated.
CREATE TABLE onboarding_steps (
    user_id int         NOT NULL REFERENCES users ON DELETE CASCADE,
    step    smallint    NOT NULL,
    at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, step)
);

INSERT INTO onboarding_steps (user_id, step, at)
SELECT d.user_id, s.step, min(d.paired_at)
FROM devices d CROSS JOIN (VALUES (6), (2), (4), (5)) AS s(step)
WHERE d.paired_at IS NOT NULL
GROUP BY d.user_id, s.step
ON CONFLICT DO NOTHING;
