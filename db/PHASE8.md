# Phase 8: multi-vendor marketplace

Other local shops can now sell on Sokal Bela. Each shop lists its own products, sets its own delivery area and charges, and **delivers its own orders**. Sokal Bela becomes shop #1 (the "house" shop), and everything that already exists keeps working unchanged.

## How it works

| Who | Where | What they do |
|---|---|---|
| Customer | `/shops/` | Browse approved shops (filter by pincode), open a shop, add to basket, place a cash/UPI-on-delivery order |
| Seller | `/seller/` | Sign up or sign in (same customer account), register a shop, add products, manage orders, edit delivery settings |
| Platform admin | `/admin/` → **Partner shops** | Approve, reject, suspend or reactivate shops, set each shop's platform fee %, see each shop's orders and 30-day sales |

**Shop lifecycle:** `pending` → (admin approves) `active` → (admin can) `suspended` → reactivate. A `rejected` application goes back to `pending` when the seller edits and saves it.

- **Pending:** the seller can add products, but the shop is not public.
- **Suspended:** the shop is hidden and takes no new orders, but the seller can still finish open ones.

## Rules enforced on the server

- **One shop per order.** A basket that mixes shops is refused (`MIXED_SHOPS`), because each shop delivers its own orders.
- **The shop's own delivery rules:** pincodes, minimum order, delivery fee, and free-delivery amount (0 means never free).
- **Partner shops are cash/UPI on delivery only.** Online payments land in Sokal Bela's Cashfree account, so they stay house-only until split settlements are set up.
- **House-only flows:** cakes (gift flow), newspapers, and the Morning Pass. Sellers can list vegetables, dairy, eggs, chicken, mutton, grocery and other goods.
- **Platform fee:** `orders.commission_amount` = item subtotal × the shop's fee % when the order is placed. Admin and seller dashboards add it up over delivered orders.
- **Data isolation:** every seller query is scoped to `shop_id`. A seller cannot read or change another shop's products or orders (covered by tests).
- **Order alert emails** for a partner order go to the shop owner's account email, not to `ORDER_ALERT_EMAIL`.
- **The existing storefront** (`/api/v2/products` without `?shop=`) only ever returns Sokal Bela's own products.

## Deploy

1. Run `db/phase8.sql` on a Neon branch first, then on production. It is additive and safe to run twice.
2. Deploy the code. There are no new environment variables.
3. Approve shops at `/admin/#shops`.

## Not in this phase

- Automatic payouts or online payments for partner shops (needs Cashfree Easy Split / vendor onboarding)
- Collecting the platform fee (currently tracked only; invoice shops monthly)
- Seller staff accounts, more than one shop per account, and product image uploads
