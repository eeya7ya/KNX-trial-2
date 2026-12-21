import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Read a file from public/ on the server.
 *
 * On Cloudflare Workers there is no disk: public/ is served by the ASSETS
 * binding, so the file is fetched from there. Anywhere else (next dev, next
 * build, a Node host) the context lookup throws and the file is read from disk.
 */
export async function readPublicFile(name: string): Promise<Uint8Array> {
  let assets: { fetch: (input: string) => Promise<Response> } | undefined;
  try {
    assets = (getCloudflareContext().env as { ASSETS?: typeof assets }).ASSETS;
  } catch {
    assets = undefined;
  }

  if (assets) {
    const res = await assets.fetch(`https://assets.local/${name.replace(/^\/+/, "")}`);
    if (!res.ok) throw new Error(`public/${name} not found in assets (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  return new Uint8Array(await readFile(join(process.cwd(), "public", name)));
}

/** A public/ PNG as a data: URL, for next/og image rendering. */
export async function publicPngDataUrl(name: string): Promise<string> {
  const bytes = await readPublicFile(name);
  return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
}
