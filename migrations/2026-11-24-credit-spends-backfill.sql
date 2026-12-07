-- Re-runnable: one credit_spends row per sent attempt that has none yet (attempt_id is unique). Run it again right
-- after deploying the code that reads credit_spends, to catch messages the old worker sent in between.
INSERT INTO credit_spends (user_id, attempt_id, created_at)
SELECT user_id, attempt_id, coalesce(sent_at, created_at) FROM attempts WHERE status = 'sent'
ON CONFLICT (attempt_id) DO NOTHING;
