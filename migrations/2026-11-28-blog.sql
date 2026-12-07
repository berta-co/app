-- Blog posts move to the database (docs/blog-migration.md). New tables only: safe to apply before deploying.
CREATE TABLE blog_posts (
    slug               text        PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    published_revision int,
    created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE blog_revisions (
    revision_id  int         GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug         text        NOT NULL REFERENCES blog_posts ON DELETE CASCADE,
    content      jsonb       NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (slug, revision_id)
);

-- The live revision is one of the post's own.
ALTER TABLE blog_posts ADD FOREIGN KEY (slug, published_revision) REFERENCES blog_revisions (slug, revision_id);
