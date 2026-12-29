"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type UploadKind = "image" | "video" | "file";
type Field = {
  name: string;
  label: string;
  type: "text" | "textarea" | "url" | "checkbox" | "datetime" | "date" | "time" | "select";
  required?: boolean;
  upload?: { kind: UploadKind; accept: string };
  options?: { value: string; label: string }[];
};

// Format a stored timestamp into the value a datetime-local input expects.
function toLocalInput(s: string): string {
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
type Row = {
  id: number;
  title: string;
  /** Overrides title in the list, e.g. to put an event's date in front. */
  label?: string;
  created_at: string;
  published: boolean;
  [k: string]: unknown;
};

export function ContentManager({
  table,
  fields,
  initialRows,
  reorderable = false,
}: {
  table: string;
  fields: Field[];
  initialRows: Row[];
  reorderable?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // Local copy of the list so reordering is reflected instantly; kept in sync
  // when the server data is refreshed after edits/deletes.
  const [rows, setRows] = useState<Row[]>(initialRows);
  useEffect(() => setRows(initialRows), [initialRows]);
  const [reordering, setReordering] = useState(false);
  const [err, setErr] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.name, ""])),
  );
  const [bools, setBools] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(fields.filter((f) => f.type === "checkbox").map((f) => [f.name, false])),
  );
  const [published, setPublished] = useState(true);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  function reset() {
    setEditingId(null);
    setValues(Object.fromEntries(fields.map((f) => [f.name, ""])));
    setBools(
      Object.fromEntries(fields.filter((f) => f.type === "checkbox").map((f) => [f.name, false])),
    );
    setPublished(true);
    setUploadProgress({});
    setErr("");
  }

  function startEdit(row: Row) {
    setEditingId(row.id);
    setValues(
      Object.fromEntries(
        fields
          .filter((f) => f.type !== "checkbox")
          .map((f) => {
            const raw = row[f.name] == null ? "" : String(row[f.name]);
            return [f.name, f.type === "datetime" && raw ? toLocalInput(raw) : raw];
          }),
      ),
    );
    setBools(
      Object.fromEntries(
        fields.filter((f) => f.type === "checkbox").map((f) => [f.name, Boolean(row[f.name])]),
      ),
    );
    setPublished(Boolean(row.published));
    setUploadProgress({});
    setErr("");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleUpload(field: Field, file: File) {
    if (!field.upload) return;
    setUploadingField(field.name);
    setErr("");
    setUploadProgress((p) => ({ ...p, [field.name]: 0 }));
    try {
      const url = await uploadWithProgress(file, field.upload.kind, (pct) =>
        setUploadProgress((p) => ({ ...p, [field.name]: pct })),
      );
      setValues((v) => ({ ...v, [field.name]: url }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploadingField(null);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const url =
        editingId == null
          ? `/api/admin/content/${table}`
          : `/api/admin/content/${table}/${editingId}`;
      const res = await fetch(url, {
        method: editingId == null ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, ...bools, published }),
      });
      const body = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) {
        setErr(body.error || "Failed to save");
        return;
      }
      reset();
      router.refresh();
    } catch {
      setErr("Network error");
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: number) {
    if (!confirm("Delete this entry?")) return;
    setBusy(true);
    try {
      await fetch(`/api/admin/content/${table}/${id}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  // Move a row up (dir = -1) or down (dir = +1) and persist the new order.
  async function move(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= rows.length || reordering) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    setRows(next);
    setReordering(true);
    setErr("");
    try {
      const res = await fetch(`/api/admin/content/${table}/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: next.map((r) => r.id) }),
      });
      const body = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) {
        setErr(body.error || "Failed to save order");
        setRows(rows); // revert
        return;
      }
      router.refresh();
    } catch {
      setErr("Network error");
      setRows(rows); // revert
    } finally {
      setReordering(false);
    }
  }

  return (
    <div className="mt-6 grid gap-8 md:grid-cols-[420px_1fr]">
      <form onSubmit={onSubmit} className="rounded-2xl border border-line bg-white p-5">
        <p className="text-sm font-semibold">{editingId == null ? "Add new" : "Edit entry"}</p>
        <div className="mt-4 grid gap-4">
          {fields.map((f) => (
            <label key={f.name} className="block">
              {f.type !== "checkbox" && (
                <span className="mb-1 block text-xs font-medium uppercase tracking-wider text-ink-muted">
                  {f.label}
                  {f.required && <span className="text-red-500"> *</span>}
                </span>
              )}
              {f.type === "checkbox" ? (
                <span className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={bools[f.name] ?? false}
                    onChange={(e) =>
                      setBools((b) => ({ ...b, [f.name]: e.target.checked }))
                    }
                  />
                  {f.label}
                </span>
              ) : f.type === "textarea" ? (
                <textarea
                  required={f.required}
                  rows={4}
                  value={values[f.name]}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, [f.name]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none transition focus:border-knx"
                />
              ) : f.type === "select" ? (
                <select
                  value={values[f.name]}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, [f.name]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none transition focus:border-knx"
                >
                  <option value="">— none —</option>
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.type === "datetime" || f.type === "date" || f.type === "time" ? (
                <input
                  type={f.type === "datetime" ? "datetime-local" : f.type}
                  required={f.required}
                  value={values[f.name]}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, [f.name]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none transition focus:border-knx"
                />
              ) : (
                <input
                  type={f.type === "url" ? "url" : "text"}
                  required={f.required}
                  value={values[f.name]}
                  onChange={(e) =>
                    setValues((v) => ({ ...v, [f.name]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none transition focus:border-knx"
                />
              )}
              {f.upload && (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <input
                    ref={(el) => {
                      fileInputs.current[f.name] = el;
                    }}
                    type="file"
                    accept={f.upload.accept}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleUpload(f, file);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputs.current[f.name]?.click()}
                    disabled={uploadingField === f.name || busy}
                    className="rounded-full border border-line px-3 py-1.5 font-medium text-ink transition hover:border-ink disabled:opacity-50"
                  >
                    {uploadingField === f.name
                      ? `Uploading… ${uploadProgress[f.name] ?? 0}%`
                      : `Upload ${f.upload.kind} to R2`}
                  </button>
                  <span className="text-ink-muted">
                    or paste a URL above
                  </span>
                </div>
              )}
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={published}
              onChange={(e) => setPublished(e.target.checked)}
            />
            Published
          </label>
        </div>
        {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
        <div className="mt-5 flex items-center gap-3">
          <button
            type="submit"
            disabled={busy}
            className="rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-knx-700 disabled:opacity-60"
          >
            {busy ? "Saving…" : editingId == null ? "Save" : "Update"}
          </button>
          {editingId != null && (
            <button
              type="button"
              onClick={reset}
              disabled={busy}
              className="rounded-full border border-line px-5 py-2.5 text-sm font-semibold text-ink-muted transition hover:border-ink hover:text-ink disabled:opacity-50"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="rounded-2xl border border-line bg-white">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <p className="text-sm font-semibold">Existing ({rows.length})</p>
          {reorderable && rows.length > 1 && (
            <p className="text-xs text-ink-muted">Use ↑ ↓ to set the order shown on the site</p>
          )}
        </div>
        <ul className="divide-y divide-line">
          {rows.map((r, i) => (
            <li
              key={r.id}
              className={`flex items-center justify-between gap-3 px-5 py-3 ${
                editingId === r.id ? "bg-knx-50" : ""
              }`}
            >
              {reorderable && (
                <div className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => move(i, -1)}
                    disabled={i === 0 || reordering || busy}
                    aria-label="Move up"
                    className="grid h-5 w-6 place-items-center rounded text-ink-muted transition hover:bg-knx-50 hover:text-ink disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(i, 1)}
                    disabled={i === rows.length - 1 || reordering || busy}
                    aria-label="Move down"
                    className="grid h-5 w-6 place-items-center rounded text-ink-muted transition hover:bg-knx-50 hover:text-ink disabled:opacity-30"
                  >
                    ↓
                  </button>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{r.label ?? r.title}</p>
                <p className="text-xs text-ink-muted" dir="ltr">
                  {new Date(r.created_at).toLocaleString()}
                  {!r.published && " · draft"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => startEdit(r)}
                  disabled={busy}
                  className="rounded-full border border-line px-3 py-1 text-xs text-ink-muted transition hover:border-ink hover:text-ink disabled:opacity-50"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(r.id)}
                  disabled={busy}
                  className="rounded-full border border-line px-3 py-1 text-xs text-ink-muted transition hover:border-red-400 hover:text-red-600 disabled:opacity-50"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
          {rows.length === 0 && (
            <li className="px-5 py-8 text-center text-sm text-ink-muted">No entries yet.</li>
          )}
        </ul>
      </div>
    </div>
  );
}

async function uploadWithProgress(
  file: File,
  kind: UploadKind,
  onProgress: (pct: number) => void,
): Promise<string> {
  const contentType = file.type || "application/octet-stream";
  const presignRes = await fetch("/api/admin/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: file.name || "upload", contentType, kind }),
  });
  const presign = (await presignRes.json()) as {
    ok?: boolean;
    mode?: "presign" | "chunked";
    uploadUrl?: string;
    publicUrl?: string;
    key?: string;
    uploadId?: string;
    chunkBytes?: number;
    error?: string;
  };
  if (!presignRes.ok || !presign.ok || !presign.publicUrl) {
    throw new Error(presign.error || `Could not prepare upload (${presignRes.status})`);
  }

  if (presign.mode === "chunked") {
    await uploadInChunks(file, presign.key!, presign.uploadId!, presign.chunkBytes!, onProgress);
    return presign.publicUrl;
  }
  if (!presign.uploadUrl) throw new Error("Could not prepare upload");

  await putWithProgress(presign.uploadUrl, file, contentType, (loaded) =>
    onProgress(Math.round((loaded / file.size) * 100)),
  );
  onProgress(100);
  return presign.publicUrl;
}

/** One PUT with upload progress; resolves with the response text. */
function putWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onLoaded: (bytes: number) => void,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    if (contentType) xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onLoaded(e.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
      else reject(new Error(`Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(body);
  });
}

/**
 * On Cloudflare the file goes through the site in equal pieces (a Worker
 * takes at most 100 MB per request), and R2 joins them back into one file.
 */
async function uploadInChunks(
  file: File,
  key: string,
  uploadId: string,
  chunkBytes: number,
  onProgress: (pct: number) => void,
): Promise<void> {
  const base = `/api/admin/upload-part?key=${encodeURIComponent(key)}&uploadId=${encodeURIComponent(uploadId)}`;
  const finish = (body: object) =>
    fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const total = Math.max(file.size, 1);
  const count = Math.max(1, Math.ceil(file.size / chunkBytes));
  const parts: { partNumber: number; etag: string }[] = [];
  try {
    for (let i = 0; i < count; i++) {
      const start = i * chunkBytes;
      const chunk = file.slice(start, Math.min(start + chunkBytes, file.size));
      const text = await putWithProgress(`${base}&part=${i + 1}`, chunk, null, (loaded) =>
        onProgress(Math.min(99, Math.round(((start + loaded) / total) * 100))),
      );
      const res = JSON.parse(text) as { ok?: boolean; partNumber?: number; etag?: string; error?: string };
      if (!res.ok || !res.etag) throw new Error(res.error || `Part ${i + 1} failed`);
      parts.push({ partNumber: i + 1, etag: res.etag });
    }
    const done = await finish({ action: "complete", parts });
    const result = (await done.json()) as { ok?: boolean; error?: string };
    if (!done.ok || !result.ok) throw new Error(result.error || "Could not finish the upload");
    onProgress(100);
  } catch (err) {
    await finish({ action: "abort" }).catch(() => {});
    throw err;
  }
}
