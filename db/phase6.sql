-- Phase 6: new categories, Gatepass subscription, delivery dates, weekday
-- plans, surprise cake gifts and the new shop number.
-- Additive. Existing products, orders, passes and payments are kept.
-- Run AFTER db/phase3.sql and BEFORE deploying the Phase 6 code.
-- Safe to run twice. Test on a Neon branch first.
BEGIN;

-- ---------- Product categories ----------
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid='products'::regclass AND contype='c'
             AND pg_get_constraintdef(oid) LIKE '%vegetable%dairy%' LOOP
    EXECUTE format('ALTER TABLE products DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE products ADD CONSTRAINT products_kind_allowed
    CHECK (kind IN ('vegetable','dairy','newspaper','eggs','chicken','mutton','cake'));
END $$;

-- Starter rows: INACTIVE, price 0, stock 0. Set real values in /admin.
INSERT INTO products (kind,name_en,name_bn,category,unit,pack_size,price,stock,emoji,active,sort_order) VALUES
('eggs','Chicken Eggs','মুরগির ডিম','Hen','pack','6 pcs',0,0,'🥚',FALSE,400),
('eggs','Chicken Eggs','মুরগির ডিম','Hen','pack','12 pcs',0,0,'🥚',FALSE,410),
('eggs','Duck Eggs','হাঁসের ডিম','Duck','pack','6 pcs',0,0,'🥚',FALSE,420),
('chicken','Chicken Curry Cut','মুরগির মাংস','Fresh cut','pack','500 g',0,0,'🍗',FALSE,500),
('chicken','Chicken Curry Cut','মুরগির মাংস','Fresh cut','pack','1 kg',0,0,'🍗',FALSE,510),
('chicken','Chicken Boneless','বোনলেস চিকেন','Boneless','pack','500 g',0,0,'🍗',FALSE,520),
('mutton','Mutton Curry Cut','খাসির মাংস','Fresh cut','pack','500 g',0,0,'🍖',FALSE,600),
('mutton','Mutton Curry Cut','খাসির মাংস','Fresh cut','pack','1 kg',0,0,'🍖',FALSE,610),
('cake','Birthday Cake','জন্মদিনের কেক','Birthday','pack','500 g',0,0,'🎂',FALSE,700),
('cake','Birthday Cake','জন্মদিনের কেক','Birthday','pack','1 kg',0,0,'🎂',FALSE,710),
('cake','Anniversary Cake','বিবাহবার্ষিকীর কেক','Anniversary','pack','1 kg',0,0,'🎂',FALSE,720),
('cake','Celebration Cake','উৎসবের কেক','Celebration','pack','500 g',0,0,'🍰',FALSE,730)
ON CONFLICT (kind,name_en,pack_size) DO NOTHING;

-- ---------- Gatepass ----------
CREATE TABLE IF NOT EXISTS gatepasses (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(10) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','failed','revoked')),
  payment_status VARCHAR(10) NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending','paid','failed','waived')),
  source VARCHAR(10) NOT NULL DEFAULT 'online' CHECK (source IN ('online','admin')),
  amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 366),
  starts_on DATE,
  expires_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (status <> 'active' OR (starts_on IS NOT NULL AND expires_on >= starts_on))
);
CREATE INDEX IF NOT EXISTS idx_gatepasses_user ON gatepasses(user_id, status, expires_on DESC);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS gatepass_id BIGINT REFERENCES gatepasses(id);
CREATE INDEX IF NOT EXISTS idx_payments_gatepass ON payments(gatepass_id);
-- A payment still belongs to exactly one thing: order, Morning Pass or Gatepass.
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid='payments'::regclass AND contype='c'
             AND pg_get_constraintdef(oid) LIKE '%subscription_id%' LOOP
    EXECUTE format('ALTER TABLE payments DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE payments ADD CONSTRAINT payments_one_target
    CHECK ((order_id IS NOT NULL)::int + (subscription_id IS NOT NULL)::int + (gatepass_id IS NOT NULL)::int = 1);
END $$;

-- The requirement starts OFF so ordering keeps working until the owner turns
-- it on in /admin (after payments or manual activation are ready).
INSERT INTO settings(key,value) VALUES
('gatepass_required','false'::jsonb),
('gatepass_fee','199'::jsonb),
('gatepass_days','30'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------- Orders: delivery date and surprise gifts ----------
-- For a gift, address/pincode hold the RECIPIENT (where the rider goes);
-- the buyer's own address is kept in gift_details.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_date DATE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_schedule JSONB;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_surprise_gift BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS gift_details JSONB;
CREATE INDEX IF NOT EXISTS idx_orders_delivery_date ON orders(delivery_date) WHERE delivery_date IS NOT NULL;

-- ---------- Morning Pass: chosen weekdays (0=Sunday .. 6=Saturday) ----------
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS weekdays SMALLINT[];
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid='subscriptions'::regclass AND contype='c'
             AND pg_get_constraintdef(oid) LIKE '%frequency%' LOOP
    EXECUTE format('ALTER TABLE subscriptions DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_frequency_allowed
    CHECK (frequency IN ('daily','mon_sat','weekly','custom'));
  ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_frequency_weekdays
    CHECK (frequency <> 'custom' OR COALESCE(cardinality(weekdays),0) BETWEEN 1 AND 7);
END $$;

-- ---------- New shop phone / WhatsApp number ----------
INSERT INTO settings(key,value) VALUES ('shop_phone', to_jsonb('9563948476'::text))
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
