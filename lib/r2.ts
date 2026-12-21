import { AwsClient } from "aws4fetch";

// R2 is reached through its S3-compatible API, signed with aws4fetch: plain
// fetch + Web Crypto, so the same code runs on Cloudflare Workers, on Node and
// in the browser-style runtimes without the weight of the AWS SDK.

type R2Config = {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl: string;
};

let cached: { config: R2Config; client: AwsClient } | null = null;

function deriveEndpoint(): string | undefined {
  const explicit = process.env.R2_ENDPOINT;
  if (explicit) return explicit.replace(/\/+$/, "");
  const accountId = process.env.R2_ACCOUNT_ID;
  if (accountId) return `https://${accountId}.r2.cloudflarestorage.com`;
  return undefined;
}

function readConfig(): R2Config {
  const endpoint = deriveEndpoint();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET || process.env.R2_BUCKET_NAME;
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL;

  const missing = [
    ["R2_ENDPOINT (or R2_ACCOUNT_ID)", endpoint],
    ["R2_ACCESS_KEY_ID", accessKeyId],
    ["R2_SECRET_ACCESS_KEY", secretAccessKey],
    ["R2_BUCKET (or R2_BUCKET_NAME)", bucket],
    ["R2_PUBLIC_BASE_URL", publicBaseUrl],
  ]
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) {
    throw new Error(`R2 env vars missing: ${missing.join(", ")}`);
  }
  return {
    endpoint: endpoint!,
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    bucket: bucket!,
    publicBaseUrl: publicBaseUrl!.replace(/\/+$/, ""),
  };
}

function getClient() {
  if (cached) return cached;
  const config = readConfig();
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  cached = { config, client };
  return cached;
}

/** Path-style object URL: <endpoint>/<bucket>/<key>, each key segment escaped. */
function objectUrl(config: R2Config, key: string): string {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return `${config.endpoint}/${encodeURIComponent(config.bucket)}/${path}`;
}

async function failure(action: string, res: Response): Promise<Error> {
  const detail = (await res.text().catch(() => "")).slice(0, 300);
  return new Error(`R2 ${action} failed (${res.status})${detail ? `: ${detail}` : ""}`);
}

export type UploadKind = "image" | "video" | "file";

const KIND_PREFIX: Record<UploadKind, string> = {
  image: "images",
  video: "videos",
  file: "files",
};

function safeBaseName(name: string): string {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  const base = (name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  const cleanExt = ext.replace(/[^a-z0-9]/g, "").slice(0, 10);
  return cleanExt ? `${base || "file"}.${cleanExt}` : base || "file";
}

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  }
  return Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

export function buildObjectKey(kind: UploadKind, originalName: string): string {
  const date = new Date();
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${KIND_PREFIX[kind]}/${yyyy}/${mm}/${randomId()}-${safeBaseName(originalName)}`;
}

export async function uploadToR2(args: {
  kind: UploadKind;
  filename: string;
  contentType: string;
  body: Buffer | Uint8Array;
}): Promise<{ key: string; url: string }> {
  const { config, client } = getClient();
  const key = buildObjectKey(args.kind, args.filename);
  const res = await client.fetch(objectUrl(config, key), {
    method: "PUT",
    body: args.body as unknown as BodyInit,
    headers: {
      "Content-Type": args.contentType || "application/octet-stream",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
  if (!res.ok) throw await failure("upload", res);
  return { key, url: `${config.publicBaseUrl}/${key}` };
}

export async function deleteFromR2(key: string): Promise<void> {
  const { config, client } = getClient();
  const res = await client.fetch(objectUrl(config, key), { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw await failure("delete", res);
}

export async function getPresignedUploadUrl(args: {
  kind: UploadKind;
  filename: string;
  contentType: string;
}): Promise<{ key: string; uploadUrl: string; publicUrl: string }> {
  const { config, client } = getClient();
  const key = buildObjectKey(args.kind, args.filename);
  // A query-signed PUT the browser can use directly for ten minutes. The
  // browser sends its own Content-Type, which R2 stores on the object.
  const url = new URL(objectUrl(config, key));
  url.searchParams.set("X-Amz-Expires", String(60 * 10));
  const signed = await client.sign(url.toString(), {
    method: "PUT",
    aws: { signQuery: true },
  });
  return { key, uploadUrl: signed.url, publicUrl: `${config.publicBaseUrl}/${key}` };
}

export function r2ConfigError(): string | null {
  try {
    readConfig();
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "R2 not configured";
  }
}

export function isR2Configured(): boolean {
  return r2ConfigError() === null;
}
