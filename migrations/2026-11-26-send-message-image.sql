-- send_message may carry an image: standalone next_run rows reference the object (`<hash>.<type>`, src/media.ts) in `media`.
ALTER TABLE next_run ADD COLUMN media text CHECK (media ~ '^[0-9A-Za-z]{16}\.(avif|jpg|png|webp)$');
ALTER TABLE next_run DROP CONSTRAINT next_run_owner;
ALTER TABLE next_run ADD CONSTRAINT next_run_owner CHECK (
    (schedule_id IS NOT NULL AND device_id IS NULL AND contact_id IS NULL AND template_id IS NULL AND body IS NULL AND media IS NULL) OR
    (schedule_id IS NULL AND device_id IS NOT NULL AND contact_id IS NOT NULL AND template_id IS NULL AND body IS NOT NULL)
);
