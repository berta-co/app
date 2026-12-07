-- One image per template; the image itself lives in the DO Space under media/<media_id>.avif.
CREATE TABLE media (
    media_id    int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     int NOT NULL REFERENCES users ON DELETE CASCADE,
    template_id int NOT NULL,
    UNIQUE (user_id, template_id),
    UNIQUE (user_id, media_id),
    FOREIGN KEY (user_id, template_id) REFERENCES templates (user_id, template_id) ON DELETE CASCADE
);
