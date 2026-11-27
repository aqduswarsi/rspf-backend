# Security Review

## Summary

The initial static review identified two critical, two high, and one medium
severity issue. Findings 1 to 4 have been fixed. Finding 5 (date-of-birth
login fallback) is an **accepted risk**: it is intentionally retained for
business reasons and mitigated with login rate limiting. Line numbers below
come from the initial review and may have shifted since.

| # | Severity | File | Lines | Original vulnerability | Confidence | Status |
|---|----------|------|-------|------------------------|------------|--------|
| 1 | 🔴 CRITICAL | `routes/admin/accounts.js` | 21 | Public admin registration could create active admin accounts. | 10/10 | Fixed: registration requires a database-verified superadmin. |
| 2 | 🔴 CRITICAL | `middleware/authMiddleware.js`; `routes/admin/index.js` | 38-64; 6 | Admin routes trusted valid JWTs without consistently checking the caller's admin role. | 10/10 | Fixed: role checks query active accounts in MongoDB. |
| 3 | 🟠 HIGH | `routes/publicRoutes.js`; `routes/user/education.js` | 247-277; 13-16 | Public question responses and user exam results could expose `correctAnswer`. | 10/10 | Fixed: public projections exclude answer keys; user results redact them. |
| 4 | 🟠 HIGH | `routes/user/education.js` | 22-150 | Legacy exam submission trusted a caller-supplied `userId`. | 10/10 | Fixed: result ownership uses the authenticated user's ID. |
| 5 | 🟡 MEDIUM | `routes/publicRoutes.js` (`/user/login`) | n/a | Login accepts date of birth (DDMMYYYY) as a fallback password for users with no custom password. | 8/10 | **Accepted risk:** DOB fallback intentionally retained for business reasons. Mitigated by per-phone and per-IP login rate limits. |

## Remediation Details

- **Admin registration:** `/admin/register` is protected by `superAdminOnly`.
  The admin role and account status are re-read from MongoDB on protected
  requests. Promote an existing active admin on a trusted host with
  `npm run promote-superadmin -- admin@example.com`.
- **Role-separated routing:** `routes/api.js` now mounts separate public, user,
  and admin routers. User routes require a verified account; all administrative
  routes require an active admin or superadmin. The stale, unmounted
  `routes/auth.js.backup` implementation has been removed.
- **Answer-key protection:** Public question responses exclude
  `correctAnswer`. User exam submissions and result endpoints redact stored
  answer keys.
- **Exam ownership:** Legacy exam submissions and support tickets use the
  authenticated user's ID rather than an ID supplied in the request body.
- **Passwords:** Admin and user password fields are excluded from normal
  database selections. Newly set or reset custom passwords require at least
  12 characters and no more than bcrypt's 72-byte input limit. Admins can set
  a user's password through `PUT /api/users/:id/password`.
- **Login hardening:** User login is limited to 30 requests per IP and 5
  failed attempts per phone number per 15 minutes. Admin login is limited to
  10 failed attempts per IP per 15 minutes. User login returns the same generic
  error for an unknown number and a wrong password, and checks blocked or
  unverified status only after the password is correct.
- **JWT/CORS:** JWT use requires a configured secret of at least 32 bytes and
  verification only accepts HS256. Configure production frontend origins with
  comma-separated `CORS_ORIGINS`; unlisted browser origins receive no CORS
  permission. Startup waits for MongoDB and fails if required database/JWT
  configuration is missing. Basic response security headers are enabled.
- **Dependencies:** Vulnerable production packages were updated. The vulnerable
  development watcher dependency was replaced with Node's built-in watch mode.

## Accepted Risk: Date-of-Birth Login Fallback

Users created without a custom password log in with their mobile number and
date of birth (stored as `YYYY-MM-DD`, entered as `DDMMYYYY`), exactly as
before the refactor.

- **Reason:** retained intentionally for business reasons, since users are
  given credentials by an administrator.
- **Risk:** a date of birth is guessable or discoverable. Anyone who knows a
  user's mobile number and birth date can log in as that user.
- **Mitigations in place:** 5 failed attempts per phone number per 15 minutes,
  and 30 requests per IP per 15 minutes. These make brute-forcing impractical
  but do not stop someone who already knows the birth date.
- **Limitations:** the per-phone limit lets someone lock a specific user out
  for 15 minutes. Rate-limit counters are held in memory and reset on server
  restart; with multiple server instances each keeps its own counter.
- **Recommended follow-up:** encourage users to set a custom password through
  change-password. The 12-character policy applies only to custom passwords.

## Validation

`npm test` includes regression checks for role-gated admin routes, public
answer-key projections, result ownership, answer-key redaction, and password
limits. The DOB-rejection test was changed to match the accepted-risk
decision; re-run `npm test` after applying that change and record the result
here. The route inventory check confirmed all 118 original endpoints remain
registered; one admin-only user-password reset endpoint was added. `npm audit`
and `npm audit --omit=dev` report zero vulnerabilities.

## Review Scope and Limitations

The initial review covered backend routes, authentication middleware, the
server entry point, models, and dependency manifests. It was static; production
configuration, live database state, and deployed network controls were not
available, and no live penetration testing was performed. Regression tests use
mocked database queries and do not replace integration testing against the
production MongoDB configuration. Dependency advisories were noted during the
initial review, but no application-level exploitation path was established for
them, so they are not listed as confirmed findings here.

## Deployment Notes

- Configure `MONGO_URI`, a strong `JWT_SECRET`, and production `CORS_ORIGINS`.
- If the server runs behind a proxy (Render, Railway, Nginx), set
  `app.set("trust proxy", 1)` in `server.js` so rate limits count real client
  IPs.
- Admin login lowercases the submitted email; make sure stored admin emails are
  lowercase.
- Promote a superadmin only from a trusted host.