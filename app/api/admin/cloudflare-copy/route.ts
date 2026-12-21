import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  COPY_NAMES,
  collectSettings,
  copyConfig,
  copyToWorker,
  defaultWorkerName,
  listWorkerSecrets,
  onWorkers,
} from "@/lib/cloudflare-copy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * /api/admin/cloudflare-copy - the one-time move of the site's settings from
 * Vercel to the Cloudflare Worker (lib/cloudflare-copy.ts). Admin only, and
 * only on the Vercel site. Answers with names, never values.
 *
 * GET  - what is set here, what the Worker already has, and whether the
 *        Cloudflare token is in place.
 * POST - sends the settings to the Worker.
 */

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (onWorkers) {
    // Already on Cloudflare: nothing to copy from here.
    return NextResponse.json({ show: false });
  }

  const cfg = copyConfig();
  const { values } = collectSettings();
  let onCloudflare: string[] | null = null;
  let cloudflareError: string | null = null;
  if (cfg) {
    const list = await listWorkerSecrets(cfg);
    if (list.ok) onCloudflare = list.result;
    else cloudflareError = list.error;
  }

  return NextResponse.json(
    {
      show: true,
      ready: !!cfg,
      worker: cfg?.worker ?? defaultWorkerName(),
      settings: [...COPY_NAMES].map((name) => ({
        name,
        setHere: name in values,
        onCloudflare: onCloudflare ? onCloudflare.includes(name) : null,
      })),
      cloudflareError,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Only this site's own admin page may start the copy.
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  let sameSite = false;
  try {
    sameSite = !!origin && !!host && new URL(origin).host === host;
  } catch {
    sameSite = false;
  }
  if (!sameSite) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (onWorkers) {
    return NextResponse.json(
      { error: "This site already runs on Cloudflare. Start the copy from the Vercel site." },
      { status: 400 },
    );
  }
  const cfg = copyConfig();
  if (!cfg) {
    return NextResponse.json(
      {
        error:
          "Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in Vercel (Settings > Environment Variables, Production), redeploy, then try again.",
      },
      { status: 400 },
    );
  }

  const { values, notSet } = collectSettings();
  const { copied, failed } = await copyToWorker(cfg, values);
  return NextResponse.json(
    { ok: failed.length === 0, worker: cfg.worker, copied, failed, notSet },
    { status: failed.length === 0 ? 200 : 502 },
  );
}
