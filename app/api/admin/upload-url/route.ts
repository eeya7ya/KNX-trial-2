import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  browserUploadMode,
  CHUNK_BYTES,
  getPresignedUploadUrl,
  r2ConfigError,
  startChunkedUpload,
  type UploadKind,
} from "@/lib/r2";

export const runtime = "nodejs";

function pickKind(value: unknown, contentType: string): UploadKind {
  const explicit = typeof value === "string" ? value.toLowerCase() : "";
  if (explicit === "image" || explicit === "video" || explicit === "file") return explicit;
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return "file";
}

export async function POST(req: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const cfgErr = r2ConfigError();
  if (cfgErr) {
    return NextResponse.json({ ok: false, error: cfgErr }, { status: 500 });
  }

  let payload: { filename?: string; contentType?: string; kind?: string };
  try {
    payload = (await req.json()) as typeof payload;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const filename = (payload.filename || "").trim();
  const contentType = (payload.contentType || "").trim() || "application/octet-stream";
  if (!filename) {
    return NextResponse.json({ ok: false, error: "Missing filename" }, { status: 400 });
  }
  const kind = pickKind(payload.kind, contentType);

  try {
    // On Cloudflare (bucket binding, no keys) the browser sends the file to
    // /api/admin/upload-part in CHUNK_BYTES pieces; elsewhere it PUTs straight
    // to R2 with a presigned URL.
    if (browserUploadMode() === "chunked") {
      const { key, uploadId, publicUrl } = await startChunkedUpload({ kind, filename, contentType });
      return NextResponse.json({ ok: true, mode: "chunked", key, uploadId, publicUrl, chunkBytes: CHUNK_BYTES });
    }
    const { uploadUrl, publicUrl, key } = await getPresignedUploadUrl({
      kind,
      filename,
      contentType,
    });
    return NextResponse.json({ ok: true, mode: "presign", uploadUrl, publicUrl, key });
  } catch (err) {
    console.error("R2 upload start failed", err);
    const message = err instanceof Error ? err.message : "Failed to prepare the upload";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
