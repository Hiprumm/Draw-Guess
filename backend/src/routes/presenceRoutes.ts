import { Router } from "express";
import { requireAuth } from "../middleware/authHttp";
import { getRedis } from "../lib/redisClient";
import { env } from "../lib/env";

export const presenceRoutes = Router();

const ZSET_KEY = "presence:last_seen";

presenceRoutes.post("/ping", requireAuth, async (req, res) => {
  const user = (req as any).user as { userId: number };
  const userId = user?.userId;
  if (!userId) return res.status(401).json({ message: "Unauthorized" });

  const now = Date.now();
  const windowMs = env.PRESENCE_WINDOW_SEC * 1000;
  const cutoff = now - windowMs;

  const redis = getRedis();
  // Update last-seen and prune old entries (best-effort).
  await redis
    .multi()
    .zAdd(ZSET_KEY, [{ score: now, value: String(userId) }])
    .zRemRangeByScore(ZSET_KEY, 0, cutoff)
    .exec();

  return res.json({ ok: true, now, windowSec: env.PRESENCE_WINDOW_SEC });
});

