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

## Your current workflow is unchanged

Partner shops never mix into Sokal Bela's own operations. Tests cover each point below.

- **Admin Overview:** orders, sales, open orders, the sales chart, status breakdown, recent orders and low stock count **Sokal Bela only**. Partner activity has its own tiles (partner shops, partner sales, platform fees).
- **Admin Orders** opens on Sokal Bela's queue. Use the shop picker to see "All shops" or one partner shop. Partner orders are tagged "shop delivers".
- **Deliveries** run sheet lists only Sokal Bela's dated orders.
- **Products & prices** shows Sokal Bela's catalogue. Partner catalogues are under Partner shops.
- **Owner console (`/neon-admin/`)** shows and edits only Sokal Bela orders and products. Its pending-alerts count is Sokal Bela-only.
- **Storefront, Morning Pass, cakes, Gatepass and online payment** behave as before.

## Super admin controls (Admin → Partner shops)

- Approve, reject, suspend or reactivate a shop (with a reason the owner sees), and set its platform fee.
- **📦 Products & stock:** the shop's full inventory, with inline price/stock/on-sale edits, add or remove stock, filters (low, out, off sale) and adding products to that shop.
- **✏️ Edit details:** correct the shop's name, phone, address, delivery pincodes, minimum order, fees and note.
- **🧺 Orders:** run the shop's orders (status, cancel with stock return), the same as your own.
- Every change is recorded in Sign-in logs as an admin action.

## Seller inventory (Seller console → Products)

- Summary tiles: products, on sale, low stock, out of stock, stock value.
- Filter by All, Low stock, Out of stock or Off sale, and search.
- Edit price, stock and on-sale in the table and press Save.
- **Add / remove** stock in units, for example +20 when goods arrive or -2 for damaged. This is atomic and never goes below zero.
- Selling reduces stock automatically, and cancelling an order puts it back.
- A seller can never change another shop's or Sokal Bela's products.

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
