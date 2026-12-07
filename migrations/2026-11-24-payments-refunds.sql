-- payments keeps only the immutable facts; refunds move to their own table; credit_packs.source becomes an app-level
-- smallint enum (0 free, 1 purchase, 2 gift, 3 refund; CreditSource in db.ts) and pack_id is renamed credit_pack_id.
CREATE TABLE refunds (
    payment_id  text        PRIMARY KEY REFERENCES payments ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO refunds (payment_id) SELECT payment_id FROM payments WHERE refunded;
ALTER TABLE payments DROP COLUMN credits, DROP COLUMN refunded;

DROP INDEX credit_packs_one_free;
DROP INDEX credit_packs_one_per_payment;
ALTER TABLE credit_packs DROP CONSTRAINT credit_packs_source_check;
ALTER TABLE credit_packs
    ALTER COLUMN source TYPE smallint USING CASE source WHEN 'free' THEN 0 WHEN 'purchase' THEN 1 WHEN 'gift' THEN 2 WHEN 'refund' THEN 3 END;
ALTER TABLE credit_packs RENAME COLUMN pack_id TO credit_pack_id;
CREATE UNIQUE INDEX credit_packs_one_free ON credit_packs (user_id) WHERE source = 0;
CREATE UNIQUE INDEX credit_packs_one_per_payment ON credit_packs (payment_id, source) WHERE payment_id IS NOT NULL;
