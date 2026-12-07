-- Public feedback: plain text from users and agents, voted on by users. A user may have config.feedback.maxPerUser at a time.
ALTER TABLE users ADD COLUMN feedback_seen_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE feedback (
    feedback_id  int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    body         text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_user_idx ON feedback (user_id);

CREATE TABLE feedback_votes (
    feedback_id  int         NOT NULL REFERENCES feedback ON DELETE CASCADE,
    user_id      int         NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (feedback_id, user_id)
);
CREATE INDEX feedback_votes_user_idx ON feedback_votes (user_id);
