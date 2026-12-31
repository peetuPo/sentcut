# Stripe subscription setup

Sentcut uses a recurring Stripe Price for its subscription. The app reads the amount, currency and
billing interval from Stripe, offers a seven-day trial to a customer's first
subscription, and grants cloud editor access only while the subscription is `trialing` or `active`.
Canceling in the Stripe customer portal ends access immediately.

## 1. Create the product and recurring price

1. In Stripe Dashboard, use **Test mode** while setting up.
2. Open **Product catalog** and create a product.
3. Add one recurring price. Choose the amount, currency, and billing interval you want to sell.
4. Save the price and copy its Price ID (it starts with `price_`). The app reads the current price
   details directly from this Stripe Price; do not use a Payment Link URL here.
5. To offer discounts, create a coupon and one or more promotion codes for it in Stripe. Checkout
   will show customers a field to enter an eligible code. Create and activate codes separately in
   test and live mode as needed.

## 2. Configure the customer portal

1. In Stripe Dashboard, open **Settings → Billing → Customer portal**.
2. Activate the portal and allow customers to update payment methods and view invoices.
3. Enable subscription cancellation and set cancellation to take effect **immediately**.
4. Save the configuration. Sentcut creates portal sessions for signed-in customers.

## 3. Apply the Supabase migration

In the Supabase SQL Editor, apply `supabase/migrations/0004_stripe_billing.sql`, then
`supabase/migrations/0005_service_role_billing_sync.sql`. For a new Supabase project, apply
migrations `0001` through `0005` in order. The latest migration checks the verified JWT role using
Supabase's `auth.role()` helper, allowing the server's service-role client to sync billing fields
while keeping those fields protected from user sessions.

## 4. Configure server environment variables

Add these to the server's private environment (for local development, `.env.local`):

```dotenv
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PRICE_ID=price_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_TRIAL_DAYS=7
APP_BASE_URL=http://localhost:3000
```

The server also needs `SUPABASE_URL` (or `VITE_SUPABASE_URL`), `SUPABASE_ANON_KEY` (or
`VITE_SUPABASE_ANON_KEY`), and `SUPABASE_SERVICE_ROLE_KEY`. The service-role key must remain on the
server. Never put Stripe secret keys, webhook secrets, or the Supabase service-role key in a
`VITE_` variable or browser code.

Sentcut's Express server must be publicly reachable in production; the Stripe webhook cannot be
handled by a static-only deployment. Set `APP_BASE_URL` on the Express server to the exact public
frontend origin, such as `https://www.sentcut.com`. If the server is hosted on a different origin
from the GitHub Pages frontend, add a repository Actions variable named `VITE_API_BASE_URL` with
the Express server's public origin, such as `https://api.example.com`. The frontend sends its
`/api/*` requests there, and the server permits cross-origin requests only from `APP_BASE_URL`.
For a same-origin reverse proxy, leave `VITE_API_BASE_URL` unset.

## 5. Forward test webhooks locally

1. Install and authenticate the [Stripe CLI](https://docs.stripe.com/stripe-cli).
2. Start Sentcut with `npm run dev`.
3. In another terminal, run:

   ```powershell
   stripe listen --forward-to localhost:3000/api/billing/webhook
   ```

4. Copy the CLI's `whsec_...` signing secret into `STRIPE_WEBHOOK_SECRET`, then restart Sentcut.

For the production webhook, create an endpoint in Stripe Dashboard pointing to
`https://YOUR_DOMAIN/api/billing/webhook`. Subscribe it to:

- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `customer.subscription.paused`
- `customer.subscription.resumed`

Use the endpoint's signing secret as the production `STRIPE_WEBHOOK_SECRET`. Test and live mode
have different secret keys, Price IDs, and webhook signing secrets; keep each environment matched.

## 6. Test the subscription flow

1. Restart the server after setting environment variables.
2. Create or sign in to a Sentcut account. New cloud accounts see the Stripe subscription screen.
3. Start the trial. Stripe Checkout collects a payment method and applies the configured seven-day
   trial. In Test mode, use Stripe's test card `4242 4242 4242 4242`, any future expiry date, and
   any CVC/postal code.
4. Confirm the account returns to the editor and the subscription appears in Account settings.
5. Use **Manage subscription** to test immediate cancellation. Returning to Sentcut should remove
   paid editor access.
6. Also test abandoning Checkout, payment failure, and returning to the app after successful
   Checkout. The Stripe webhook updates Supabase; the success return also verifies the Checkout
   session directly.

Local workspace accounts remain browser-only and do not use Stripe billing.

## 7. Go live

Before accepting real payments, complete Stripe account/business verification and configure any
tax, invoice, refund, and consumer-law requirements that apply to your business. Then create the
live-mode product/recurring price, set the live `sk_live_...` key and live `price_...` ID on the
server, add the production webhook and its `whsec_...` secret, set the production `APP_BASE_URL`,
and redeploy. Never reuse Test-mode identifiers in production.
