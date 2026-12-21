/**
 * One-time move of the site's settings from Vercel to Cloudflare.
 *
 * The values live on Vercel and nobody needs to see them: the Vercel site
 * itself sends them to the Cloudflare Worker as encrypted secrets, through
 * Cloudflare's API. Only names ever come back, never values.
 *
 * Needs, on Vercel only (and only for the move):
 *   CLOUDFLARE_API_TOKEN   a token with "Workers Scripts: Edit" on the account
 *   CLOUDFLARE_ACCOUNT_ID  the Cloudflare account id
 *   CLOUDFLARE_WORKER_NAME optional, default "knx-jordan-club" (wrangler.jsonc)
 */

/** True when this code runs on Cloudflare Workers (not Node.js / Vercel). */
export const onWorkers =
  typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

/**
 * Every setting the site reads at run time. Nothing else is sent.
 * NEXT_PUBLIC_SITE_URL is not here: it is a plain var in wrangler.jsonc.
 */
export const COPY_NAMES = [
  // Database (members, news, events... all the data)
  "DATABASE_URL",
  // Admin login. Also signs the Proceed / Cancel links in welcome emails
  // already sent, so it must be the same value for those links to keep working.
  "ADMIN_PASSWORD",
  // Email (Resend)
  "RESEND_API_KEY",
  "RESEND_FROM",
  "ADMIN_EMAIL",
  "EMAIL_LOGO_URL",
  // Media storage (R2)
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "R2_BUCKET_NAME",
  "R2_ENDPOINT",
  "R2_PUBLIC_BASE_URL",
] as const;

const API = "https://api.cloudflare.com/client/v4";
const DEFAULT_WORKER = "knx-jordan-club";

export type CopyConfig = { token: string; accountId: string; worker: string };

/** The Cloudflare target, or null until both settings are on Vercel. */
export function copyConfig(): CopyConfig | null {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!token || !accountId) return null;
  return {
    token,
    accountId,
    worker: process.env.CLOUDFLARE_WORKER_NAME?.trim() || DEFAULT_WORKER,
  };
}

export function defaultWorkerName(): string {
  return process.env.CLOUDFLARE_WORKER_NAME?.trim() || DEFAULT_WORKER;
}

/** The values to send, by name, and the names Vercel does not have. */
export function collectSettings(): { values: Record<string, string>; notSet: string[] } {
  const values: Record<string, string> = {};
  const notSet: string[] = [];
  for (const name of COPY_NAMES) {
    const value = process.env[name];
    if (value) values[name] = value;
    else notSet.push(name);
  }
  return { values, notSet };
}

/** Removes any of the values from a message, in case an error echoes one. */
function hideValues(message: string, values: Record<string, string>): string {
  let out = message;
  for (const value of Object.values(values)) {
    if (value.length >= 4) out = out.split(value).join("[hidden]");
  }
  return out;
}

type CfResult<T> = { ok: true; result: T } | { ok: false; status: number; error: string };

async function cloudflare<T>(
  cfg: CopyConfig,
  path: string,
  init: RequestInit = {},
): Promise<CfResult<T>> {
  let res: Response;
  try {
    res = await fetch(`${API}/accounts/${encodeURIComponent(cfg.accountId)}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      cache: "no-store",
    });
  } catch (e) {
    return { ok: false, status: 0, error: `Could not reach Cloudflare: ${(e as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as {
    success?: boolean;
    result?: T;
    errors?: { code?: number; message?: string }[];
  } | null;
  if (res.ok && body?.success) return { ok: true, result: body.result as T };
  const error =
    body?.errors?.map((e) => `${e.message ?? "error"}${e.code ? ` (${e.code})` : ""}`).join("; ") ||
    `HTTP ${res.status}`;
  return { ok: false, status: res.status, error: explain(res.status, error, cfg) };
}

function explain(status: number, error: string, cfg: CopyConfig): string {
  if (status === 404 || /\(10007\)|script_not_found/i.test(error)) {
    return `Cloudflare has no Worker named "${cfg.worker}" in this account. Let Cloudflare build the site once first (Workers & Pages > Import a repository), then try again. (${error})`;
  }
  // 9106 / 9109 / 10000: Cloudflare's codes for a missing, malformed or
  // under-privileged token.
  if (status === 401 || status === 403 || /\((9106|9109|10000)\)/.test(error)) {
    return `Cloudflare refused the token. It needs the permission "Workers Scripts: Edit" on this account, and CLOUDFLARE_ACCOUNT_ID must be that account. (${error})`;
  }
  return error;
}

const workerPath = (cfg: CopyConfig) => `/workers/scripts/${encodeURIComponent(cfg.worker)}`;

/** Names of the secrets the Worker has now (Cloudflare never returns values). */
export async function listWorkerSecrets(cfg: CopyConfig): Promise<CfResult<string[]>> {
  const res = await cloudflare<{ name: string }[]>(cfg, `${workerPath(cfg)}/secrets`);
  return res.ok ? { ok: true, result: res.result.map((s) => s.name).sort() } : res;
}

/**
 * Sends the values to the Worker as secrets. Tries Cloudflare's bulk call
 * first (one new Worker version for all of them); if that fails, sends them
 * one by one so each failure is reported by name.
 */
export async function copyToWorker(
  cfg: CopyConfig,
  values: Record<string, string>,
): Promise<{ copied: string[]; failed: { name: string; error: string }[] }> {
  const names = Object.keys(values).sort();
  const secrets = Object.fromEntries(
    names.map((name) => [name, { name, text: values[name], type: "secret_text" as const }]),
  );

  const bulk = await cloudflare<unknown>(cfg, `${workerPath(cfg)}/secrets-bulk`, {
    method: "PATCH",
    body: JSON.stringify({ secrets }),
  });
  if (bulk.ok) return { copied: names, failed: [] };

  // A missing Worker or a refused token would fail the same way one by one:
  // report that once, for every name.
  const reachable = await listWorkerSecrets(cfg);
  if (!reachable.ok) {
    return {
      copied: [],
      failed: names.map((name) => ({ name, error: hideValues(reachable.error, values) })),
    };
  }

  const copied: string[] = [];
  const failed: { name: string; error: string }[] = [];
  for (const name of names) {
    const one = await cloudflare<unknown>(cfg, `${workerPath(cfg)}/secrets`, {
      method: "PUT",
      body: JSON.stringify(secrets[name]),
    });
    if (one.ok) copied.push(name);
    else failed.push({ name, error: hideValues(one.error, values) });
  }
  return { copied, failed };
}
