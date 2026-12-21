# Moving the site to Cloudflare

The site moves from Vercel to a **Cloudflare Worker**. Cloudflare builds it
from GitHub on every push to `main`, as Vercel did.

The data does not move and is not touched:

| What | Where it lives | After the move |
|---|---|---|
| Members, news, events, webinars, messages, visitors | Neon database | Same database |
| Photos and videos | Cloudflare R2 bucket | Same bucket |
| Email sending | Resend | Same account |

You need no passwords: in step 3 the Vercel site sends its own settings to
Cloudflare.

## 1. Merge and connect

1. Merge the Cloudflare pull request into `main`. Vercel keeps serving the
   site: the code runs on both until the move is done.
2. Cloudflare dashboard > **Workers & Pages** > **Create** > **Import a
   repository** > choose `eeya7ya/KNX-trial-2`.
3. Project name: `knx-jordan-club` (it must match `name` in `wrangler.jsonc`).
4. Build command: `npx opennextjs-cloudflare build`
5. Deploy command: `npx opennextjs-cloudflare deploy`
6. Non-production branch deploy command: `npx opennextjs-cloudflare upload`
7. Save. The first build creates the Worker `knx-jordan-club`.

The `workers.dev` link shows empty pages until step 3. That is expected: it
has no settings yet.

## 2. Give Vercel a Cloudflare key

1. Cloudflare: **My Profile** > **API Tokens** > **Create Token** > **Custom
   token**. Permission: **Account > Workers Scripts > Edit**. Account
   resources: your account. Create it and copy it.
2. Cloudflare: **Workers & Pages**, on the right: copy the **Account ID**.
3. Vercel: project `knx-trial-2` > **Settings** > **Environment Variables**.
   Add, for **Production**:
   - `CLOUDFLARE_API_TOKEN` = the token from 1
   - `CLOUDFLARE_ACCOUNT_ID` = the ID from 2
4. Vercel: **Deployments** > latest production deployment > **Redeploy**.

## 3. Copy the settings

1. Open `www.knx-jordan-club.com/admin` and log in.
2. At the bottom of the Dashboard, in **Move settings to Cloudflare**, press
   **Copy settings to Cloudflare**. Every setting Vercel has gets a green
   tick.
3. Clean up: delete `CLOUDFLARE_API_TOKEN` from Vercel, and delete the token
   in Cloudflare (My Profile > API Tokens).

## 4. Test on the workers.dev link

Cloudflare shows a link like `knx-jordan-club.<your-name>.workers.dev`.

1. Home, News, Events, Gallery and Members pages show your real content.
2. `/admin` login works with the same password as today.
3. Send the contact form: the auto-reply and the admin email arrive.

## 5. Add the domain to Cloudflare

1. Cloudflare dashboard > **Add a domain** > `knx-jordan-club.com` > **Free**
   plan.
2. Cloudflare reads the current DNS records. Check that these 5 email records
   are in the list, and add any that are missing:

| Type | Name | Content | Priority |
|---|---|---|---|
| TXT | `@` | `zoho-verification=zb15059826.zmverify.zoho.com` | |
| MX | `support` | `inbound-smtp.ap-northeast-1.amazonaws.com` | 10 |
| MX | `send.support` | `feedback-smtp.ap-northeast-1.amazonses.com` | 10 |
| TXT | `send.support` | `v=spf1 include:amazonses.com ~all` | |
| TXT | `resend._domainkey.support` | the long `p=MIGf...` value below* | |

3. For the records named `@` and `www` that point to Vercel: keep them, and
   set each to **DNS only** (grey cloud). The site stays on Vercel while the
   domain moves.
4. Delete the 3 **CAA** records if they were imported (they were Vercel's).
5. Cloudflare then shows **2 nameservers**. Copy them.

## 6. Point the domain to Cloudflare

The domain was bought through Vercel, so the change is made there.

1. Vercel > **Domains** > `knx-jordan-club.com` > **Nameservers** > **Edit**.
2. Replace the two Vercel nameservers with the 2 Cloudflare ones. Save.
3. Wait for Cloudflare's email "knx-jordan-club.com is now active" (minutes
   to a few hours). The site keeps working during the wait.

## 7. Switch the site to the Worker

1. Cloudflare > `knx-jordan-club.com` > **DNS**: delete the `@` and `www`
   records that point to Vercel.
2. **Workers & Pages** > `knx-jordan-club` > **Settings** > **Domains &
   Routes** > **Add** > **Custom domain**: `knx-jordan-club.com`. Then again
   for `www.knx-jordan-club.com`.
3. Open `www.knx-jordan-club.com`, log in to `/admin`, and upload one
   picture.

## 8. Keep Vercel for a week

Leave the Vercel project as it is for a week, then delete only the project.
Never delete the Neon database or the R2 bucket: the Cloudflare site uses
them.

## Working on the code

| Command | What it does |
|---|---|
| `npm run dev` | Local development, as before |
| `npm run build` | The plain Next.js build |
| `npm run preview` | Builds for Cloudflare and runs it locally in Cloudflare's runtime (reads `.dev.vars`) |
| `npm run deploy` | Builds and deploys from your computer (needs `npx wrangler login`) |

---

\* The `resend._domainkey.support` value (one line, no spaces):
`p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDei+XvA2bHet3g8m4ytDp2uUkanQxmVEKgiy7XIW9fm8TobOhqvv5m32X8tkXqaf3KSH81P9a+1Sq/T8FZ8vvErgDATOm8UXIoEMemrCnc5NUgX++41S6dADBmFBG7g48QRz4EfHTz0D6f5VCZ8e03gfITQR/mqsNdmvfdIbbuNQIDAQAB`

\** The Worker is about 2 MB compressed, inside even the free plan's 3 MB.
The free plan gives each visit only 10 ms of computing, though, which a page
built from the database can pass. Use the **Workers Paid** plan (5 USD a
month).

\*** In step 4, admin uploads of photos and videos may be refused on the
`workers.dev` link: the browser sends files straight to R2, and the bucket's
CORS rules likely allow only the real domain. They work after step 7.

\**** The copy keeps `ADMIN_PASSWORD` the same on purpose: it also signs the
Proceed / Cancel links in welcome emails already sent, so those links keep
working.

\***** `knx-jordan-club.com` still redirects to `www.knx-jordan-club.com`, as
on Vercel (`middleware.ts`).
