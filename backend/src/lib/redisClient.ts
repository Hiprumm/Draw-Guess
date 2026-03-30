import { createClient } from "redis";
import { env } from "./env";

let client: ReturnType<typeof createClient> | null = null;

export function getRedis() {
  if (client) return client;
  client = createClient({
    url: env.REDIS_URL,
  });
  // connect is idempotent-ish; but we keep explicit connect in index.
  return client;
}

