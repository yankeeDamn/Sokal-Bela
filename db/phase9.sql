-- Phase 9: /contact messages move from Firestore to Neon.
-- Run in the Neon SQL editor BEFORE deploying. Safe to run twice.
-- Messages are stored with bulk and catering enquiries, so they appear under
-- /neon-admin > Enquiries. A contact message may give only an email address.
BEGIN;
ALTER TABLE bulk_requests ADD COLUMN IF NOT EXISTS email VARCHAR(254) NOT NULL DEFAULT '';
ALTER TABLE bulk_requests ALTER COLUMN notes TYPE VARCHAR(2000);
ALTER TABLE bulk_requests DROP CONSTRAINT IF EXISTS bulk_requests_request_type_check;
ALTER TABLE bulk_requests ADD CONSTRAINT bulk_requests_request_type_check
  CHECK (request_type IN ('bulk','catering','contact'));
ALTER TABLE bulk_requests DROP CONSTRAINT IF EXISTS bulk_requests_phone_check;
ALTER TABLE bulk_requests ADD CONSTRAINT bulk_requests_phone_check
  CHECK (phone ~ '^[6-9][0-9]{9}$' OR (request_type = 'contact' AND phone = '' AND email <> ''));
COMMIT;
