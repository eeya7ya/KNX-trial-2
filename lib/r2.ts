import { getCloudflareContext } from "@opennextjs/cloudflare";
import { AwsClient } from "aws4fetch";

/**
 * Media storage in R2, reached one of two ways:
 *
 * - On Cloudflare Workers, through the MEDIA bucket binding (wrangler.jsonc):
 *   no keys at all. Large browser uploads go through the Worker in parts
 *   (startChunkedUpload / uploadChunk / completeChunkedUpload), because one
 *   request to a Worker may carry at most 100 MB.
 * - Anywhere else (Node, Vercel), through R2's S3 API with R2_* keys, signed
 *   with aws4fetch; browsers then upload straight to R2 with a presigned URL.
 *
 * Either way the public URL of an object is R2_PUBLIC_BASE_URL + "/" + key.
 */

/** The parts of Cloudflare's R2Bucket binding this file uses. */
type R2Part = { partNumber: number; etag: string };
type R2Upload = {
  key: string;
  uploadId: string;
  uploadPart(partNumber: number, value: ArrayBuffer | Uint8Array): Promise<R2Part>;
  complete(parts: R2Part[]): Promise<unknown>;
  abort(): Promise<void>;
};
type R2PutOptions = { httpMetadata?: { contentType?: string; cacheControl?: string } };
type R2BucketBinding = {
  put(key: string, value: ArrayBuffer | Uint8Array, options?: R2PutOptions): Promise<unknown>;
  delete(key: string): Promise<void>;
  createMultipartUpload(key: string, options?: R2PutOptions): Promise<R2Upload>;
  resumeMultipartUpload(key: string, uploadId: string): R2Upload;
};

/** The MEDIA binding when running on Cloudflare Workers, else null. */
function mediaBinding(): R2BucketBinding | null {
  try {
    return (getCloudflareContext().env as { MEDIA?: R2BucketBinding }).MEDIA ?? null;
  } catch {
    return null;
  }
}

function publicBaseUrl(): string | null {
  const url = process.env.R2_PUBLIC_BASE_URL;
  return url ? url.replace(/\/+$/, "") : null;
}

const CACHE_CONTROL = "public, max-age=31536000, immutable";

// ---------------------------------------------------------------------------
// S3 API (keys)

type S3Config = {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl: string;
};

let cached: { config: S3Config; client: AwsClient } | null = null;

function deriveEndpoint(): string | undefined {
  const explicit = process.env.R2_ENDPOINT;
  if (explicit) return explicit.replace(/\/+$/, "");
  const accountId = process.env.R2_ACCOUNT_ID;
  if (accountId) return `https://${accountId}.r2.cloudflarestorage.com`;
  return undefined;
}

function readS3Config(): S3Config {
  const endpoint = deriveEndpoint();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET || process.env.R2_BUCKET_NAME;
  const base = publicBaseUrl();

  const missing = [
    ["R2_ENDPOINT (or R2_ACCOUNT_ID)", endpoint],
    ["R2_ACCESS_KEY_ID", accessKeyId],
    ["R2_SECRET_ACCESS_KEY", secretAccessKey],
    ["R2_BUCKET (or R2_BUCKET_NAME)", bucket],
    ["R2_PUBLIC_BASE_URL", base],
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
    publicBaseUrl: base!,
  };
}

function getS3() {
  if (cached) return cached;
  const config = readS3Config();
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
function objectUrl(config: S3Config, key: string): string {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return `${config.endpoint}/${encodeURIComponent(config.bucket)}/${path}`;
}

async function failure(action: string, res: Response): Promise<Error> {
  const detail = (await res.text().catch(() => "")).slice(0, 300);
  return new Error(`R2 ${action} failed (${res.status})${detail ? `: ${detail}` : ""}`);
}

function s3Configured(): boolean {
  try {
    readS3Config();
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Keys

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

/** True for keys this site makes (buildObjectKey), so a request can't name others. */
export function isMediaKey(key: string): boolean {
  return /^(images|videos|files)\/\d{4}\/\d{2}\/[A-Za-z0-9._-]{1,100}$/.test(key);
}

// ---------------------------------------------------------------------------
// Server-side upload and delete

export async function uploadToR2(args: {
  kind: UploadKind;
  filename: string;
  contentType: string;
  body: Buffer | Uint8Array;
}): Promise<{ key: string; url: string }> {
  const key = buildObjectKey(args.kind, args.filename);
  const contentType = args.contentType || "application/octet-stream";

  const bucket = mediaBinding();
  const base = publicBaseUrl();
  if (bucket && base) {
    await bucket.put(key, args.body, { httpMetadata: { contentType, cacheControl: CACHE_CONTROL } });
    return { key, url: `${base}/${key}` };
  }

  const { config, client } = getS3();
  const res = await client.fetch(objectUrl(config, key), {
    method: "PUT",
    body: args.body as unknown as BodyInit,
    headers: { "Content-Type": contentType, "Cache-Control": CACHE_CONTROL },
  });
  if (!res.ok) throw await failure("upload", res);
  return { key, url: `${config.publicBaseUrl}/${key}` };
}

export async function deleteFromR2(key: string): Promise<void> {
  const bucket = mediaBinding();
  if (bucket) {
    await bucket.delete(key);
    return;
  }
  const { config, client } = getS3();
  const res = await client.fetch(objectUrl(config, key), { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw await failure("delete", res);
}

// ---------------------------------------------------------------------------
// Browser uploads

/** Size of each part of a chunked upload. R2 wants equal parts of 5 MiB or more. */
export const CHUNK_BYTES = 10 * 1024 * 1024;

/** "presign" with S3 keys, "chunked" on Workers with the binding, null if neither. */
export function browserUploadMode(): "presign" | "chunked" | null {
  if (s3Configured()) return "presign";
  if (mediaBinding() && publicBaseUrl()) return "chunked";
  return null;
}

export async function getPresignedUploadUrl(args: {
  kind: UploadKind;
  filename: string;
  contentType: string;
}): Promise<{ key: string; uploadUrl: string; publicUrl: string }> {
  const { config, client } = getS3();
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

function requireBinding(): R2BucketBinding {
  const bucket = mediaBinding();
  if (!bucket) throw new Error("The MEDIA bucket binding is not available here.");
  return bucket;
}

export async function startChunkedUpload(args: {
  kind: UploadKind;
  filename: string;
  contentType: string;
}): Promise<{ key: string; uploadId: string; publicUrl: string }> {
  const bucket = requireBinding();
  const key = buildObjectKey(args.kind, args.filename);
  const upload = await bucket.createMultipartUpload(key, {
    httpMetadata: {
      contentType: args.contentType || "application/octet-stream",
      cacheControl: CACHE_CONTROL,
    },
  });
  return { key, uploadId: upload.uploadId, publicUrl: `${publicBaseUrl()}/${key}` };
}

export async function uploadChunk(
  key: string,
  uploadId: string,
  partNumber: number,
  body: ArrayBuffer,
): Promise<R2Part> {
  const part = await requireBinding()
    .resumeMultipartUpload(key, uploadId)
    .uploadPart(partNumber, body);
  return { partNumber: part.partNumber, etag: part.etag };
}

export async function completeChunkedUpload(
  key: string,
  uploadId: string,
  parts: R2Part[],
): Promise<void> {
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  await requireBinding().resumeMultipartUpload(key, uploadId).complete(sorted);
}

export async function abortChunkedUpload(key: string, uploadId: string): Promise<void> {
  await requireBinding().resumeMultipartUpload(key, uploadId).abort();
}

// ---------------------------------------------------------------------------
// Status

export function r2ConfigError(): string | null {
  if (mediaBinding() && publicBaseUrl()) return null;
  try {
    readS3Config();
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "R2 not configured";
  }
}

export function isR2Configured(): boolean {
  return r2ConfigError() === null;
}
