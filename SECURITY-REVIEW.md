# Security Review

## Summary

Static review of the backend found two critical, two high, and one medium
severity security issues. The most serious issues allow unauthenticated admin
account creation and administrative actions by callers with ordinary valid
user tokens.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🔴 CRITICAL | `routes/api.js` | 35-67 | Public admin registration creates active admin accounts, allowing an unauthenticated caller to gain admin privileges. | 10/10 |
| 2 | 🔴 CRITICAL | `middleware/authMiddleware.js`; `routes/api.js` | 7-27; 544-632, 880-1049 | Many administrative routes validate only the JWT and do not verify the caller's admin role; a normal user token can access administrative actions. | 10/10 |
| 3 | 🟠 HIGH | `routes/api.js` | 1286-1304 | Public question list and detail responses include `correctAnswer`, exposing answer keys. | 10/10 |
| 4 | 🟠 HIGH | `routes/api.js` | 1385-1487 | Exam submission trusts a caller-supplied `userId`, allowing a valid token holder to submit a result under another user's identity. | 10/10 |
| 5 | 🟡 MEDIUM | `routes/api.js` | 350-379 | Login accepts date of birth in `ddmmyyyy` format as a fallback password when no password is set. | 8/10 |

## Findings and Recommendations

### 1. Public administrator registration

**Impact:** Anyone able to reach the API can register an active administrator
account and then authenticate as an administrator.

**Recommendation:** Remove public administrator registration or protect it
with an existing superadmin-only authorization check. Never allow an
unauthenticated request to assign an elevated role.

### 2. Missing administrator authorization on administrative routes

**Impact:** Routes that only require a valid JWT may allow ordinary users to
create, update, delete, or inspect administrative resources.

**Recommendation:** Require an explicit administrator authorization check on
every administrative route. Test that ordinary user tokens are denied and
administrator tokens are allowed; where appropriate, derive current privileges
from the account record rather than relying only on token claims.

### 3. Public exposure of exam answer keys

**Impact:** Unauthenticated callers can retrieve `correctAnswer` through the
public question list and detail endpoints.

**Recommendation:** Use an explicit public response projection/schema that
omits correct answers. Return answer keys only through an authenticated,
authorized administrative endpoint.

### 4. Caller-controlled exam result identity

**Impact:** A valid token holder can submit an exam result using another
person's `userId`.

**Recommendation:** Set the result owner from the authenticated user's token
instead of accepting an identity from the request body. Validate that the
authenticated account is eligible to submit the result.

### 5. Date of birth used as fallback password

**Impact:** A predictable personal detail may be used to authenticate when an
account has no custom password.

**Recommendation:** Remove the date-of-birth password fallback. Require an
explicit password or a verified password-reset flow, and require a stronger
minimum password length.

## Review Scope and Limitations

The review covered the repository's backend routes, authentication middleware,
server entry point, models, and dependency manifests. It was a static code
review; production configuration, live database state, and deployed network
controls were not available, and no live penetration testing was performed.
Dependency advisories were noted during review, but no application-level
exploitation path was established for them, so they are not listed as
confirmed findings here.
