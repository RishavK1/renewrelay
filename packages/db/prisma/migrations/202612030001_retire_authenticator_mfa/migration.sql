-- Product decision: authenticator MFA is retired. Invalidate existing staff sessions
-- at the cutover rather than silently converting an old challenged session.
DELETE FROM auth_sessions;
DROP TABLE auth_two_factors;
ALTER TABLE auth_users DROP COLUMN "twoFactorEnabled";
ALTER TABLE auth_sessions DROP COLUMN "mfaVerifiedAt";
-- Historical migration files and security audit events remain intact.
