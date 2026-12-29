# KNX Club Jordan — نادي KNX الأردني

Bilingual (Arabic-default, English-switchable) website for the Jordanian KNX
Club. Built with Next.js 15 (App Router) + React 19 + Tailwind CSS v4, with a
Neon serverless Postgres backend for membership signups. Hosted on Cloudflare
Workers through the OpenNext adapter (`@opennextjs/cloudflare`); the same code
still builds and runs on any Node host (Vercel, `next start`).

## Stack

- Next.js 15 (App Router, dynamic `[locale]` segment, Edge API)
- React 19
- Tailwind CSS v4 (CSS-first config via `@theme`, `rtl:` variants)
- `next/font` (Cairo for Arabic, Inter for English)
- `@neondatabase/serverless` (HTTP driver, edge-compatible)
- `aws4fetch` for R2 uploads (S3 API signed with Web Crypto)
- `@opennextjs/cloudflare` + `wrangler` for the Cloudflare build and deploy
- TypeScript 5

## i18n

- `/` → rewrites to `/ar` (Arabic, RTL) — default
- `/en` → English, LTR
- Language switcher in the header toggles between the two
- Strings live in `lib/i18n.ts`

## Brand identity

The club's digital identity — colors, typography, logo rules, voice, and asset
recipes — lives in one place:

- `brand/identity.json` — machine-readable source of truth. Import it
  (`import identity from "@/brand/identity.json"`) or hand it to any tool that
  generates something on-brand.
- `docs/BRAND_IDENTITY.md` — the human-readable guide behind it.

Design tokens are mirrored from `app/globals.css`; if you change one, change
both.

## Logo

Drop your official KNX logo at `public/knx-logo.svg`. It is referenced by:

- `app/[locale]/components/Logo.tsx`
- favicon (`icons.icon` in metadata)

A neutral placeholder is committed; replace it in place with the real asset.

## Local development

```bash
npm install
cp .env.example .env.local   # fill DATABASE_URL from Neon
npm run dev
```

Open http://localhost:3000 (auto-redirects to `/ar`).

## Database

The signup API auto-creates the `members` table on first call:

```sql
CREATE TABLE IF NOT EXISTS members (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL UNIQUE,
  role        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## Media storage (Cloudflare R2)

Images and videos uploaded from the admin (`/admin/content/news`,
`/admin/content/pictures`, `/admin/content/videos`) are stored in the R2
bucket `knx`. The public URL of each object (`R2_PUBLIC_BASE_URL` + key) is
what gets saved in the `image_url` / `url` columns and shown on the site.

On Cloudflare the Worker reaches the bucket through the `MEDIA` binding in
`wrangler.jsonc`, so it needs no R2 keys. Admin uploads go through the
Worker in 10 MB parts (`/api/admin/upload-part`) and R2 joins them.

Anywhere else (plain Node) `lib/r2.ts` falls back to R2's S3 API with
`R2_ACCOUNT_ID` (or `R2_ENDPOINT`), `R2_ACCESS_KEY_ID`,
`R2_SECRET_ACCESS_KEY`, `R2_BUCKET` and `R2_PUBLIC_BASE_URL`, and the browser
uploads straight to R2 with a presigned URL.

## Hosting (Cloudflare Workers)

How the site is set up and how to change it: `docs/CLOUDFLARE.md`.

The site is one Worker named `knx-jordan-club`, configured in
`wrangler.jsonc`. The data does not live in the Worker: members and the rest
stay in Neon, media stays in R2.

```bash
npm run preview   # build, then run the Worker locally in workerd
npm run deploy    # build, then upload to Cloudflare
```

Secrets are stored on the Worker, never in the repo:
`DATABASE_URL`, `ADMIN_PASSWORD`, `ADMIN_EMAIL`, `RESEND_API_KEY`
(optional: `EMAIL_LOGO_URL`). `NEXT_PUBLIC_SITE_URL`, `R2_PUBLIC_BASE_URL`
and `RESEND_FROM` are plain vars in `wrangler.jsonc`. For local
`npm run preview`, put test values in `.dev.vars` (git-ignored).

Nothing reads the disk at runtime (Workers have none): files in `public/` that
server code needs are read through `lib/public-file.ts`, which uses the
Worker's `ASSETS` binding and falls back to disk on Node.
