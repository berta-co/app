-- media_id becomes a random 10-char [A-Za-z0-9] string (the Space object is public, so the key must be unguessable).
-- Existing template images are dropped; their objects have no row any more and job/media-sweep.ts removes them.
DROP TABLE media;
CREATE TABLE media (
    media_id    text PRIMARY KEY CHECK (media_id ~ '^[A-Za-z0-9]{10}$'),
    user_id     int NOT NULL REFERENCES users ON DELETE CASCADE,
    template_id int NOT NULL,
    UNIQUE (user_id, template_id),
    UNIQUE (user_id, media_id),
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE
);
