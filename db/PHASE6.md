# Phase 6: new categories, Gatepass, delivery scheduling, surprise cakes

## Release order (do not skip)
1. Test on a Neon **branch** first: run `db/phase6.sql` there and check a Preview deployment.
2. Run `db/phase6.sql` on the production database **before** merging or deploying this code. The new code needs the new columns; the old code keeps working after the migration. The shop number in `settings` changes as soon as it runs.
3. Deploy.
4. `/admin → Products & prices`: set real price and stock, then switch items on. New eggs, chicken, mutton and cake rows start inactive at ₹0.
5. Only when ready, `/admin → Gatepass → Require Gatepass`. It starts **off**.

## Before requiring the Gatepass
- Online payment needs Cashfree keys and `online_payments_enabled` (see PHASE3.md). Without it, customers get a WhatsApp link and you activate them in `/admin → Gatepass`.
- Customers must sign in. Guest checkout is refused while the Gatepass is required.
- Add the fee, validity and refund rules to the terms and refund pages.

## Behaviour
| Topic | Rule |
| --- | --- |
| Gatepass | Fee ₹199, valid 30 days (both editable). Renewing adds to the days left. Revoking does not refund. |
| What it gates | New orders and new Morning Pass requests. Existing passes continue. Bulk and catering enquiries are open to all. |
| Chosen dates | 1 to 7 dates within 60 days. The whole cart is delivered on each, as one order per date. Minimum order and delivery fee apply per date. Stock is reserved for all dates at checkout. Several dates are pay-on-delivery only. |
| Weekly | Becomes a Morning Pass (vegetables, dairy, newspapers, eggs) on the chosen weekdays. The shop approves it, as before. |
| Surprise cake | Needs a cake in the cart and at least one day's notice. `orders.address` and `pincode` hold the recipient; the buyer's address is in `gift_details`. Cash-on-delivery gifts are not auto-marked paid. |
| API fields | `deliverySchedule {type:'dates',dates}`, `isSurpriseGift`, `giftDetails`, subscription `frequency:'custom'` with `weekdays` (0 = Sunday). |

## Check
`node --test --test-concurrency=1 tests/*.test.cjs` against a fresh database with schema, seed, phase2, phase5-operations, phase3 and phase6 applied.

## Where things live (storefront and admin)
- **Storefront tabs:** Vegetables · Morning Pass · Send a Cake · Kitchen. Dairy, Newspaper, Eggs, Chicken and Mutton are shelves inside **Morning Pass**. Dairy, newspapers and eggs can be added to a recurring pass; chicken and mutton go to the cart for a chosen date.
- **Cakes** are only sold as surprise gifts for a loved one, and a cake order cannot be mixed with other items (the server enforces both rules).
- **Admin console:** `https://<your-domain>/admin` (staff login: mobile number + password of a user whose `users.role='admin'`). Make an account admin with `UPDATE users SET role='admin' WHERE phone='YOUR_10_DIGIT_NUMBER';` or `DATABASE_URL=… node scripts/make-admin.js YOUR_NUMBER`, then sign out and in.
- **Products & prices** in the admin has three groups: Vegetables, Morning Pass (Milk & dairy, Newspapers, Eggs, Chicken, Mutton) and Cakes. Each lets you change price, stock and on/off, edit name, category, unit, pack size, emoji and image, and add or switch off items.
- `/neon-admin/` is the separate owner console (campaigns, enquiries, kitchen, shop settings).
