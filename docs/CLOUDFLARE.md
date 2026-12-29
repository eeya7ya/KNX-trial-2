# Hosting on Cloudflare

The site moved from Vercel to Cloudflare on 29 December 2026. This page says
how it is set up now and how to change it.

## What runs where

| Part | Where | Notes |
| --- | --- | --- |
| Website | Cloudflare Worker `knx-jordan-club` | Built with OpenNext from this repo |
| Address | `www.knx-jordan-club.com` | The bare `knx-jordan-club.com` sends visitors to www |
| DNS | Cloudflare (nameservers `emerson` / `hope`.ns.cloudflare.com) | The domain itself is still registered at Vercel |
| Database | Neon (Postgres) | Unchanged, nothing was moved |
| Photos and videos | R2 bucket `knx` | Unchanged; the Worker reaches it through the `MEDIA` binding |
| Email | Resend, domain `support.knx-jordan-club.com` | DNS records copied to Cloudflare as they were |
| Backup | R2 bucket `knx-backups` (private) | Full export of every table, taken before the move |

## How a change goes live

Cloudflare Workers Builds watches this GitHub repository:

- A push to `main` goes live (trigger "Deploy production"): Cloudflare runs
  `npx opennextjs-cloudflare build`, then `npx opennextjs-cloudflare deploy`.
- A push to any other branch only uploads a preview version with its own test
  link (trigger "Deploy non-production branches", `... upload`). The live site
  does not change.

You can see each build in the Cloudflare dashboard: Workers & Pages →
`knx-jordan-club` → Deployments. Node 22 comes from `.node-version`.

## Settings

Plain settings are in `wrangler.jsonc` (`vars`):
`NEXT_PUBLIC_SITE_URL`, `R2_PUBLIC_BASE_URL`, `RESEND_FROM`.

Secrets are stored on the Worker (dashboard: Workers & Pages →
`knx-jordan-club` → Settings → Variables and Secrets):

| Secret | What it is |
| --- | --- |
| `DATABASE_URL` | Neon connection string (copied from Vercel) |
| `ADMIN_PASSWORD` | Admin login; also signs the links in welcome emails (copied from Vercel) |
| `ADMIN_EMAIL` | Where admin notices go (copied from Vercel) |
| `RESEND_API_KEY` | Resend key for sending email. Vercel kept it hidden, so make a new one at resend.com → API Keys |

No R2 keys are needed on Cloudflare.

## DNS records

Cloudflare holds these records for `knx-jordan-club.com`:

- `knx-jordan-club.com` and `www`: Worker custom domains (made by Cloudflare)
- TXT `@`: Zoho verification
- MX `support` → `inbound-smtp.ap-northeast-1.amazonaws.com` (10)
- TXT `resend._domainkey.support`: Resend DKIM key
- TXT `send.support`: `v=spf1 include:amazonses.com ~all`
- MX `send.support` → `feedback-smtp.ap-northeast-1.amazonses.com` (10)

"Always use HTTPS" is on.

## Do not delete

- The Neon database and the `knx` and `knx-backups` buckets.
- The Vercel account, until the domain is moved away from it: the domain
  is registered there until 11 May 2027.

## Notes

* Large uploads: a request to a Worker can carry at most 100 MB, so the
admin sends files in 10 MB parts and R2 joins them into one file.

* The domain can be moved to Cloudflare Registrar later (it needs the
transfer code from Vercel). Until then, the nameservers at Vercel must
stay on Cloudflare's.
