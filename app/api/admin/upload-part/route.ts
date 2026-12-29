import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/admin-auth";
import {
  abortChunkedUpload,
  CHUNK_BYTES,
  completeChunkedUpload,
  isMediaKey,
  uploadChunk,
} from "@/lib/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Chunked browser uploads on Cloudflare (see lib/r2.ts), started by
 * /api/admin/upload-url with mode "chunked". Admin only.
 *
 * PUT  ?key=&uploadId=&part=N   body: the bytes of part N (1-based)
 * POST ?key=&uploadId=          body: { action: "complete", parts } or { action: "abort" }
 */

function target(req: Request): { key: string; uploadId: string } | null {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  const uploadId = url.searchParams.get("uploadId") || "";
  if (!isMediaKey(key) || !uploadId || uploadId.length > 1024) return null;
  return { key, uploadId };
}

export async function PUT(req: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const t = target(req);
  const part = Number(new URL(req.url).searchParams.get("part"));
  if (!t || !Number.isInteger(part) || part < 1 || part > 10000) {
    return NextResponse.json({ ok: false, error: "Bad upload part" }, { status: 400 });
  }
  const body = await req.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > CHUNK_BYTES) {
    return NextResponse.json({ ok: false, error: "Bad part size" }, { status: 400 });
  }
  try {
    const uploaded = await uploadChunk(t.key, t.uploadId, part, body);
    return NextResponse.json({ ok: true, ...uploaded });
  } catch (err) {
    console.error("R2 part upload failed", err);
    const message = err instanceof Error ? err.message : "Part upload failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!(await isAdminAuthenticated())) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const t = target(req);
  if (!t) return NextResponse.json({ ok: false, error: "Bad upload" }, { status: 400 });

  let body: { action?: string; parts?: { partNumber?: unknown; etag?: unknown }[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  try {
    if (body.action === "abort") {
      await abortChunkedUpload(t.key, t.uploadId);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "complete" && Array.isArray(body.parts) && body.parts.length > 0) {
      const parts = body.parts.map((p) => ({
        partNumber: Number(p.partNumber),
        etag: String(p.etag ?? ""),
      }));
      if (parts.some((p) => !Number.isInteger(p.partNumber) || !p.etag)) {
        return NextResponse.json({ ok: false, error: "Bad parts list" }, { status: 400 });
      }
      await completeChunkedUpload(t.key, t.uploadId, parts);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ ok: false, error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("R2 chunked upload finish failed", err);
    const message = err instanceof Error ? err.message : "Upload failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
