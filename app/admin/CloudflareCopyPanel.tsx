"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Admin dashboard: the one-time copy of the site's settings from Vercel to
 * Cloudflare (/api/admin/cloudflare-copy). Shown only on the Vercel site.
 * Lists names only; the values go from server to server and are never shown.
 */

type Status = {
  show: boolean;
  ready?: boolean;
  worker?: string;
  settings?: { name: string; setHere: boolean; onCloudflare: boolean | null }[];
  cloudflareError?: string | null;
};

type CopyResult = {
  ok?: boolean;
  copied?: string[];
  failed?: { name: string; error: string }[];
  notSet?: string[];
  error?: string;
};

/** One line per reason, so a refused token is not repeated for every name. */
function groupByError(failed: { name: string; error: string }[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const f of failed) groups.set(f.error, [...(groups.get(f.error) ?? []), f.name]);
  return [...groups.entries()];
}

export function CloudflareCopyPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [copying, setCopying] = useState(false);
  const [result, setResult] = useState<CopyResult | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    fetch("/api/admin/cloudflare-copy", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { show: false }))
      .catch(() => ({ show: false }))
      .then((next: Status) => {
        setStatus(next);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!status?.show) return null;

  const copy = async () => {
    setCopying(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/cloudflare-copy", { method: "POST" });
      setResult(await res.json());
    } catch {
      setResult({ error: "Network error" });
    } finally {
      setCopying(false);
      load();
    }
  };

  const settings = status.settings ?? [];
  const setHere = settings.filter((s) => s.setHere).length;

  return (
    <section className="mt-10 rounded-2xl border border-line bg-white p-5 md:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Move settings to Cloudflare</h2>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">
            Sends this site&apos;s settings (database, email, media storage, admin password) from
            Vercel to the Cloudflare Worker{" "}
            <code className="rounded bg-neutral-100 px-1">{status.worker}</code> as encrypted
            secrets. The values go straight from server to server; this page shows names only.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="rounded-full border border-line px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:border-ink hover:text-ink disabled:opacity-50"
        >
          {loading ? "Checking..." : "Refresh"}
        </button>
      </div>

      {!status.ready && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          To turn this on, add <code>CLOUDFLARE_API_TOKEN</code> and{" "}
          <code>CLOUDFLARE_ACCOUNT_ID</code> in Vercel (Settings &gt; Environment Variables,
          Production) and redeploy. Steps are in docs/CLOUDFLARE.md.
        </p>
      )}

      {status.cloudflareError && (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {status.cloudflareError}
        </p>
      )}

      <ul className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {settings.map((s) => (
          <li key={s.name} className="flex items-center gap-2 text-xs">
            <span
              aria-hidden
              className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border ${
                s.onCloudflare
                  ? "border-knx bg-knx text-white"
                  : s.setHere
                    ? "border-ink"
                    : "border-line"
              }`}
            >
              {s.onCloudflare ? <span className="text-[9px] leading-none">✓</span> : null}
            </span>
            <span className={`font-mono ${s.setHere ? "text-ink" : "text-neutral-400"}`}>
              {s.name}
            </span>
            {!s.setHere && <span className="text-neutral-400">not set</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-neutral-500">
        Green tick: already on Cloudflare. Dark ring: set here, not yet copied. Grey: not set on
        Vercel, nothing to copy.
        {setHere > 0 && ` ${setHere} settings will be sent.`}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button
          type="button"
          onClick={copy}
          disabled={!status.ready || copying}
          className="rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-knx-700 disabled:opacity-60"
        >
          {copying ? "Copying..." : "Copy settings to Cloudflare"}
        </button>
        <span className="text-xs text-ink-muted">
          Safe to run again: it overwrites with the same values.
        </span>
      </div>

      {result && (
        <div className="mt-4 space-y-2 text-sm">
          {result.error && <p className="text-red-700">{result.error}</p>}
          {result.copied && result.copied.length > 0 && (
            <p className="text-knx-700">
              Copied {result.copied.length}: {result.copied.join(", ")}
            </p>
          )}
          {result.failed && result.failed.length > 0 && (
            <div className="text-red-700">
              <p>Not copied {result.failed.length}:</p>
              <ul className="ml-4 mt-1 space-y-1.5 text-xs">
                {groupByError(result.failed).map(([error, names]) => (
                  <li key={error}>
                    <span className="font-mono">{names.join(", ")}</span>: {error}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.ok && (
            <p className="text-xs text-ink-muted">
              Done. Now remove CLOUDFLARE_API_TOKEN from Vercel and delete the token in Cloudflare
              (My Profile &gt; API Tokens).
            </p>
          )}
        </div>
      )}
    </section>
  );
}
