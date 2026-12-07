-- Several media rows may point at the same Space object (the welcome image is shared by every new user's welcome template).
ALTER TABLE media DROP CONSTRAINT media_pkey;
ALTER TABLE media ADD PRIMARY KEY (user_id, template_id);
CREATE INDEX media_media_id_idx ON media (media_id);
