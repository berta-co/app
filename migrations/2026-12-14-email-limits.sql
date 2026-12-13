-- Daily email limits, set on /admin/emails (src/email-limits.ts).
CREATE TABLE email_limits (
    kind    smallint PRIMARY KEY, -- EmailKind in src/funnel.ts; 0 = all kinds together
    per_day int      CHECK (per_day >= 0) -- NULL = no limit
);
