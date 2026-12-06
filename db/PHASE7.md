# Phase 7: password reset

## Release order
1. Run `db/phase7.sql` on the production database **before** deploying this code (safe to run twice). It adds the `password_resets` table and one extra sign-in log event.
2. Deploy. Nothing else changes for existing customers, orders or passes.

## How it works
- **Sign in → "Forgot your password?"** The customer enters their mobile number. If the account has an email, a one-time link goes there (valid 1 hour, max 3 per phone per hour). The page always shows the same message, so nobody can test which numbers have accounts.
- **No email on the account?** The same screen offers "Ask the shop on WhatsApp". In **/admin → Customers**, tap **Reset password** next to the customer. You get a one-time link (valid 2 hours) with a **Send on WhatsApp** button and a copy button. A newer link cancels the older one.
- **Admin accounts** use the emailed flow (add an email in the account profile first). The admin screen does not reset other admins. Last resort: `NEW_PASSWORD=... node scripts/reset-password.js <phone>`.
- A reset link works once, and only a hash of it is stored. Using it changes the password and signs the account out of every device. The customer is then asked to sign in again.

## Settings
Emails use the existing `RESEND_API_KEY` and `EMAIL_FROM`. Set `SITE_URL` (for example `https://sokal-bela.vercel.app`) in Vercel so links point at your real address. Without `RESEND_API_KEY`/`EMAIL_FROM` the emailed flow is off and only the admin-issued link works.
