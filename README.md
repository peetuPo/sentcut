<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/b5e85696-44a0-4dce-9e8e-b9bbd4722e66

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. In the [Inworld Portal](https://platform.inworld.ai/api-keys), open **Manage → API Keys**, create a **Standard** key, and copy its credential when prompted (it is only shown once). Add it to [.env.local](.env.local) as `INWORLD_API_KEY=your-copied-credential`. Use the copied Base64 credential as-is; do not encode it again. Voice generation uses Inworld TTS-2 only. Keep the key on the server and never add a `VITE_` prefix. See Inworld's [API key guide](https://docs.inworld.ai/portal/api-keys.md) and [TTS quickstart](https://docs.inworld.ai/quickstart-tts.md).
3. Run the app:
   `npm run dev`

Restart the server after changing environment variables.

## Deploying the static site to GitHub Pages

The repository includes a GitHub Actions workflow that builds the Vite frontend and deploys
`dist/` to Pages when changes are pushed to `main`. In **Settings → Pages**, set the build
and deployment source to **GitHub Actions**. If your default branch is not `main`, update the
branch in `.github/workflows/deploy-pages.yml`.

The build normally uses a repository subpath for project Pages URLs
(`owner.github.io/repository/`) and `/` for a `owner.github.io` user or organization site.
The Pages workflow explicitly sets `VITE_BASE_PATH` to `/` for the configured `www.sentcut.com`
custom domain; update that setting if you switch to a project Pages URL.

GitHub Pages only serves static files; it does not run this project's Express server.
Features that depend on server routes—including AI voice generation, Stripe billing, and
account deletion—will not work on Pages alone. Host the Express server separately, then set the
repository Actions variable `VITE_API_BASE_URL` to its public origin (for example,
`https://api.example.com`). The API server's `APP_BASE_URL` must be the frontend origin
(`https://www.sentcut.com`); the server uses it to allow browser API requests only from the site.
If a same-origin reverse proxy routes `/api/*` to Express, leave `VITE_API_BASE_URL` unset instead.

## Account setup and deletion

Configure the public account service URL and anonymous key as `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY`, and apply the SQL migrations in `supabase/migrations/` to that project.
For GitHub Pages, create repository Actions secrets named exactly `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY` under **Settings → Secrets and variables → Actions**; the Pages workflow
passes them to the frontend build and stops with a clear error if either is absent.
These `VITE_` values are included in the browser bundle, so only use the Supabase project URL and
public anon/publishable key here—never a service-role key. In Supabase Auth URL configuration, set
the Site URL to `https://www.sentcut.com` and add `https://www.sentcut.com/**` to the allowed
redirect URLs for sign-up email confirmation.
For production account deletion, also configure `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` on the server. The service-role key must remain server-only; never
prefix it with `VITE_` or expose it to the browser. The account deletion endpoint removes the
user's files from the configured storage buckets before deleting the account.

## TikTok integration (currently hidden in the app)

TikTok server routes and publishing code are retained, but the posting controls are not exposed in the current app interface. Re-enabling them requires a TikTok developer app with **Login Kit** and the **Content Posting API** products enabled. Enable the `video.publish` permission. To browse Commercial Music Library tracks, also enable `discovery.cml.read`. TikTok must approve the app and requested permissions; unaudited apps are restricted to private posts.

Configure these server-only environment variables (do not use a `VITE_` prefix):

- `TIKTOK_CLIENT_KEY` — the app's client key.
- `TIKTOK_CLIENT_SECRET` — the app's client secret.
- `TIKTOK_REDIRECT_URI` — the exact registered HTTPS callback URL, ending in `/api/tiktok/callback`.

For local development, expose the app through an HTTPS tunnel and register that public callback URL in the TikTok developer portal. The redirect URL in the portal and `TIKTOK_REDIRECT_URI` must match exactly. Restart the server after setting credentials.

The app stores encrypted TikTok account tokens in `.local-data/tiktok-tokens.enc`; that directory is ignored by Git. Keep the client secret and token file private, and do not share either. Music selection is limited to TikTok's Commercial Music Library tracks available to the app and region, not the entire consumer music catalog. TikTok may require app review and account eligibility before posting or catalog access is available.
