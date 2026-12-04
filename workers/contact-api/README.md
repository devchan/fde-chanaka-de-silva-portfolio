# Portfolio Contact API (Cloudflare Worker)

Handles `POST https://api.chanakadesilva.dev/contact` for the static GitHub Pages portfolio using **100% native Cloudflare services**:

- **Cloudflare Workers Custom Domain:** `api.chanakadesilva.dev` (keeps apex `chanakadesilva.dev` DNS-only for GitHub Pages SSL).
- **Cloudflare Turnstile:** Managed human-verification challenge + hidden honeypot (`website`).
- **Cloudflare Email Routing (`send_email` binding):** Delivers RFC 5322 email directly to `chanakadesilva31@gmail.com` with `Reply-To` set to the visitor's email (zero third-party email API keys).

## Local Tests

```bash
node --test workers/contact-api/test/index.test.mjs
```

## Manual Deploy via Wrangler (optional)

```bash
cd workers/contact-api
npx wrangler login
npx wrangler secret put TURNSTILE_SECRET_KEY
npx wrangler deploy
```

## GitHub Pages Build Configuration

The GitHub Pages workflow passes `NEXT_PUBLIC_CONTACT_ENDPOINT` (`https://api.chanakadesilva.dev/contact`) and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public site key) during static export, both overridable via GitHub repository variables.
