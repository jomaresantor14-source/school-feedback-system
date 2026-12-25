# Round 2 Critique Findings

> **Testing Disclaimer:** The findings below are based on the website's behavior during testing on December 25, 2026. The system may have been updated after this date. Therefore, a finding marked as FAIL only describes what happened during this testing session. It does not necessarily mean the issue still exists. The group should retest the findings on the current version to confirm whether they have been fixed.

---

### Finding R2-01: Terms of Service and Privacy Policy are not accessible

**Steps**
1. Open the public registration page.
2. Locate the "I agree to the Terms of Service and Privacy Policy" checkbox.
3. Click the "Terms of Service" text or link.
4. Return to the registration page.
5. Click the "Privacy Policy" text or link.

**Result**

Neither policy opened or displayed an accessible document during testing.

**Violates**

Users are asked to agree to the Terms of Service and Privacy Policy without being able to review the documents.

**Severity**

Minor

**Recommend**

Provide working links to the Terms of Service and Privacy Policy so users can read both documents before registering.

---

### Finding R2-02: Newly registered accounts cannot log in

**Steps**
1. Open the public registration page.
2. Register a new account using a valid email address and password.
3. Complete the registration.
4. Open the login page.
5. Enter the same email address and password used during registration.
6. Press the Login button.

**Result**

The login attempt is rejected. The website displays:

`This account requires a password reset by an administrator.`

**Violates**

The registration and login process does not work correctly together. Users who successfully register cannot access their newly created accounts.

**Severity**

High

**Recommend**

Hash passwords using bcrypt before saving newly registered accounts. Ensure the login process correctly verifies the stored password hash. Add a test to confirm that newly registered users can log in using their registered passwords.

**Root Cause (For Verification)**

The suspected cause is that `POST /auth/register` saves passwords as plaintext, while `POST /auth/login` expects bcrypt hashes. This should be confirmed by checking the current registration code and stored password format.

---

### Testing Notes

Only findings with observed failures are included. Tests that could not be completed or confirmed are excluded rather than presented as confirmed issues.
