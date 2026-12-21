import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every page reads live data from Neon (force-dynamic), so no incremental
// cache is needed.
export default defineCloudflareConfig({});
