# Sokal Belar Bazar - 24/7

A vanilla HTML, CSS and JavaScript storefront for fresh vegetables, ready baskets, deliveries and event/catering inquiries in Rampurhat, Birbhum. Public deployment: https://sokal-bela.vercel.app/

## Stack

- **Frontend:** Vanilla HTML5, CSS3 and JavaScript.
- **Backend (Vercel):** Node.js 24 serverless functions in `api/`.
- **Database:** Neon PostgreSQL. SQL files are in `db/`, applied by hand in the order schema, seed, phase2, phase5-operations, phase3, phase6, phase7, phase8, phase9.
- **Sign-in:** phone and password accounts stored in Neon.
- **Other services:** Cashfree payments, Resend email, WhatsApp link-based ordering.
- **Build:** `node build.js` copies public assets into `dist/`. Vercel uses `vercel.json`.

## Run

Requires Node.js 24 and npm.

\`\`\`bash
git clone https://github.com/yankeeDamn/Sokal-Bela.git
cd Sokal-Bela
npm install
cp .env.example .env
npm run lint
npm test
npm run build
npm start
\`\`\`

The storefront is at http://localhost:3000. The contact form needs `DATABASE_URL`; the other shop APIs run on Vercel.

Never commit `.env` or database URLs.

## Admin

`/admin` and `/neon-admin` are the dashboards. Messages from the contact form appear under Enquiries in `/neon-admin` (see [db/phase9.sql](db/phase9.sql)).

## Gatepass, scheduling and gifts

See [db/PHASE6.md](db/PHASE6.md). The live storefront reads its WhatsApp number from the `shop_phone` setting; `config/contact.mjs` covers the footer, info pages and share card.

## Store contact and delivery policy

Both stores use `SOKAL_BELA_PHONE` for calls and `SOKAL_BELA_WHATSAPP` for WhatsApp. The build also uses this config for the phone number on the social share card. The fresh store accepts orders of ₹200 or more and offers free delivery on ₹300+ within 5 km. The store handles inquiries 24/7 and confirms delivery timing individually. [Contact and delivery config](config/contact.mjs)

## Customer-facing pages

The main SPA \`index.html\` contains Home, Products, Cart/Checkout, My Orders, Order Confirmation, Payment Success/Failure (legacy), Bulk Orders, and Catering. Standalone pages are \`about.html\`, \`contact.html\`, \`faq.html\`, \`terms.html\`, \`privacy.html\`, \`refund-delivery.html\` and \`404.html\`.

## API routes

`/api/v2/*` serves the shop, accounts, orders, payments and admin. Also: `POST /api/inquiry` (contact form), `POST /api/cashfree-webhook` and `GET /api/health`. Other `/api/*` routes return 404.

## Deployment and security notes

- Test on a preview deployment before merging.
- Run any new file in `db/` on Neon before deploying the code that needs it.
- Keep database, email and payment secrets in Vercel environment variables, never in browser code.
- A noindex, unlinked URL is **not a security boundary**. Every sensitive operation is checked on the server.

## Fresh Bazar and Partner Store

The home page opens in Fresh Vegetables. On a Vercel Preview deployment, open the following paths on the **same origin**.

| Path | Expected behaviour |
| --- | --- |
| `/` in a new private window | Fresh store only while the public flag is false |
| `/?preview=true` | Unlocks the Partner Store tab on this browser. Start in Fresh, add a vegetable, switch to Partner, then switch back to check the saved cart. |
| `/?admin=sokal247` | Opens the local Quick Product Generator. Choose a department, confirm the item is non-electric, preview it, then use **Copy Updated partnerProducts.js Code**. |
| `/?preview=false` | Clears this browser’s preview unlock. Locally authored drafts are retained. |

The eight sample products span Beauty & Health, Home & Kitchen, and Other Everyday Items. Select Other Everyday Items to browse Sports & Fitness or Gardening. Sample prices, stock and delivery windows are illustrative. The Amazon and Flipkart sample links have no affiliate tracking. Before launch, check each listing, replace the samples with your products and approved affiliate links, and confirm who fulfills each Meesho item. Change `sample` to `false` on verified listings. Set `ENABLE_PARTNER_STORE_PUBLIC` in `config/commerce.mjs` to `true` in a separate release when ready.

Replace **`src/data/partnerProducts.js`** with the generator’s complete export and review the change in GitHub. Each row has one unique ID. The category and group filters reflect the products in the catalogue. Set `nonElectric: true` only after checking the item, and set `subcategory` to `Sports & Fitness` or `Gardening` for Other Everyday Items. Older device drafts can be reviewed in the generator before they appear in the shop. `tags` support both languages, `discountPercent` is derived, and `supplierCode` is private. The build writes only shopper fields to `dist/public/partner-catalog.json`. Once the deployed catalogue contains private references, an exact export also requires selecting the matching private source file in the generator. Local previews and copy do not update Firebase, GitHub or a deployment.

For acceptance, inspect a Meesho order draft in WhatsApp before sending it. Check the number, names, product ID, quantity and address. Check an Amazon or Flipkart link opens the matching retailer in a new tab. In the fresh drawer, try subtotals below ₹200, from ₹200 to ₹299.99, and at ₹300. Free delivery requires an address within 5 km. The store confirms distance and any other fee with the customer.

## Password reset
Customers can reset their password from the sign-in screen, and the owner can issue a one-time link from `/admin → Customers`. See `db/PHASE7.md` (run `db/phase7.sql` before deploying).
