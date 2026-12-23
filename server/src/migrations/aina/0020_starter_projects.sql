-- The sample projects an account is given the first time it opens Aina (docs/decisions/40). Kept on the
-- account: the projects themselves are like any other. Accounts from before this get nothing added.
ALTER TABLE users ADD COLUMN starter_given INTEGER NOT NULL DEFAULT 0;
UPDATE users SET starter_given = 1;
-- JSON array of the projects being filled right now. One still there later was left half made.
ALTER TABLE users ADD COLUMN starter_building TEXT NOT NULL DEFAULT '[]';
