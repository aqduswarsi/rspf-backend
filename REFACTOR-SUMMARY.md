# API Refactor and Security Change Summary

## Short answer: did the API change?

- **Existing endpoint paths and HTTP methods:** all 118 old method/path pairs
  are still registered. The route inventory was checked after the refactor.
- **One endpoint was added:** `PUT /api/users/:id/password`, available only to
  an authorized admin.
- **The implementation did change:** the old API file was reorganized into
  smaller route modules, and security-sensitive behavior was deliberately
  tightened. Therefore this is not a byte-for-byte or behavior-for-behavior
  identical API.
- **Login behavior is unchanged for users:** phone number plus either a custom
  password or the date-of-birth fallback (DDMMYYYY) still works exactly as
  before.

Security-related behavior changes include admin authorization, password
handling, exam ownership, answer-key visibility, and login rate limiting.
These are detailed below.

## Where the API used to live

Originally, nearly all API route definitions and handlers were in
[`routes/api.js`](./routes/api.js), about 3,415 lines long. [`server.js`](./server.js)
mounted that router at `/api`.

The current [`routes/api.js`](./routes/api.js) is a small aggregator that mounts
the public, user, and admin routers. `server.js` still mounts it at `/api`.
The handlers were moved into route modules; a separate `controllers/`
directory was not introduced.

## Where the old route handlers went

- **Public/login and public data routes:** [`routes/publicRoutes.js`](./routes/publicRoutes.js)
- **Admin routes:**
  - [`routes/admin/accounts.js`](./routes/admin/accounts.js) — admin accounts
    and account/password operations
  - [`routes/admin/operations.js`](./routes/admin/operations.js) — admin
    operational routes
  - [`routes/admin/content.js`](./routes/admin/content.js) — content management
  - [`routes/admin/education.js`](./routes/admin/education.js) — education and
    exam management
  - [`routes/admin/index.js`](./routes/admin/index.js) — admin router and
    shared admin authorization
- **User routes:**
  - [`routes/user/profile.js`](./routes/user/profile.js) — profile and password
    operations
  - [`routes/user/education.js`](./routes/user/education.js) — user education
    and exam routes
  - [`routes/user/support.js`](./routes/user/support.js) — support tickets
  - [`routes/user/gallery.js`](./routes/user/gallery.js) — user gallery routes
  - [`routes/user/feedback.js`](./routes/user/feedback.js) — user feedback
  - [`routes/user/index.js`](./routes/user/index.js) — user router and
    authorization
- **Shared feedback helpers:** [`routes/shared/feedback.js`](./routes/shared/feedback.js)

## Files changed

- [`routes/api.js`](./routes/api.js) — replaced the large inline route
  implementation with the router aggregator.
- [`routes/publicRoutes.js`](./routes/publicRoutes.js) — login routes with rate
  limiting; user login keeps the DOB fallback.
- [`server.js`](./server.js) — added a CORS origin allowlist, security
  response headers, and startup checks for MongoDB and JWT configuration.
- [`middleware/authMiddleware.js`](./middleware/authMiddleware.js) — added
  JWT algorithm/secret checks and database-backed user/admin role and account
  status verification.
- [`models/Admin.js`](./models/Admin.js) and
  [`models/BioData.js`](./models/BioData.js) — hide password fields from
  ordinary query results.
- [`package.json`](./package.json) and [`package-lock.json`](./package-lock.json)
  — updated dependencies (including `express-rate-limit`) and scripts;
  replaced the development watcher with Node's built-in watch mode.
- [`SECURITY-REVIEW.md`](./SECURITY-REVIEW.md) — recorded findings,
  remediation, validation, and deployment notes.

## New files

- [`.env.example`](./.env.example) — example configuration for MongoDB, JWT,
  port, and CORS.
- Admin route modules: [`routes/admin/index.js`](./routes/admin/index.js),
  [`routes/admin/accounts.js`](./routes/admin/accounts.js),
  [`routes/admin/operations.js`](./routes/admin/operations.js),
  [`routes/admin/content.js`](./routes/admin/content.js), and
  [`routes/admin/education.js`](./routes/admin/education.js).
- User route modules: [`routes/user/index.js`](./routes/user/index.js),
  [`routes/user/profile.js`](./routes/user/profile.js),
  [`routes/user/education.js`](./routes/user/education.js),
  [`routes/user/support.js`](./routes/user/support.js),
  [`routes/user/gallery.js`](./routes/user/gallery.js), and
  [`routes/user/feedback.js`](./routes/user/feedback.js).
- [`routes/shared/feedback.js`](./routes/shared/feedback.js) — shared
  feedback-related helper logic.
- [`utils/jwtSecret.js`](./utils/jwtSecret.js) and
  [`utils/passwordPolicy.js`](./utils/passwordPolicy.js) — JWT secret and
  password policy helpers.
- [`scripts/promoteSuperadmin.js`](./scripts/promoteSuperadmin.js) — trusted
  command-line workflow to promote an existing active admin.
- [`test/security.test.js`](./test/security.test.js) — security regression
  tests.
- [`REFACTOR-SUMMARY.md`](./REFACTOR-SUMMARY.md) — this file.

## Removed file

- `routes/auth.js.backup` — removed because it was a stale, unmounted backup
  implementation.

## Security behavior that intentionally changed

- Admin routes now require an active admin; superadmin-only operations,
  including admin registration, require a superadmin.
- User routes verify the authenticated user's active/verified account.
- User login rate limits: 30 requests per IP per 15 minutes, plus 5 failed
  attempts per phone number per 15 minutes. Admin login allows 10 failed
  attempts per IP per 15 minutes.
- User login checks blocked/unverified status only after the password is
  correct, and returns the same generic error for an unknown number and a
  wrong password.
- Exam submissions and support tickets use the authenticated user's identity,
  not a user ID supplied by the request.
- Public question responses and user exam results no longer expose
  `correctAnswer`.
- Newly set or reset custom passwords require at least 12 characters and must
  fit bcrypt's 72-byte input limit. Admins can set a user's password through
  the new password-reset endpoint.
- JWT verification only accepts HS256 and requires a secret of at least
  32 bytes. Production browser origins must be listed in `CORS_ORIGINS`.

## Accepted risk: date-of-birth login fallback

Users created without a custom password still log in with their mobile number
and date of birth (DDMMYYYY), as before. This is retained intentionally for
business reasons. A date of birth is guessable, so the risk is reduced, not
removed, by the per-phone and per-IP rate limits above. The 12-character
policy applies only when a custom password is set. Users can set a stronger
password at any time through change-password.

## Validation and deployment notes

- All 118 original method/path pairs were preserved; one admin-only endpoint
  was added.
- `npm audit` and `npm audit --omit=dev` reported zero vulnerabilities.
- JavaScript syntax checks and `git diff --check` passed.
- Tests use mocked database queries; live MongoDB/front-end integration and
  penetration testing were not performed.
- After changing the DOB test in `test/security.test.js`, re-run `npm test`
  and record the result here.
- Before deployment, configure `MONGO_URI`, a strong `JWT_SECRET`, and
  production `CORS_ORIGINS`. If the server runs behind a proxy (Render,
  Railway, Nginx), add `app.set("trust proxy", 1)` in `server.js` so rate
  limits count real client IPs. Promote a superadmin only from a trusted host.
- Confirm the admin's stored email is lowercase (admin login lowercases input).