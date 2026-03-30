import { Router } from "express";
import { getLeaderboard } from "../db/usersRepo";
import { getRedis } from "../lib/redisClient";
import { env } from "../lib/env";

export const leaderboardRoutes = Router();

leaderboardRoutes.get("/", async (req, res) => {
  const limitRaw = req.query.limit;
  const limit = Math.max(1, Math.min(200, Number(limitRaw ?? 50) || 50));
  const leaderboard = getLeaderboard(limit);

  // Attach online/offline status based on recent HTTP pings (best-effort).
  const now = Date.now();
  const windowMs = env.PRESENCE_WINDOW_SEC * 1000;
  let lastSeen = new Map<string, number>();
  try {
    const redis = getRedis();
    const zset = await redis.zRangeWithScores("presence:last_seen", 0, -1);
    for (const entry of zset as any[]) {
      lastSeen.set(String(entry.value), Number(entry.score));
    }
  } catch {
    // Keep all offline if presence unavailable.
  }

  return res.json({
    leaderboard: leaderboard.map((u) => ({
      ...u,
      online: lastSeen.has(String(u.id)) && now - (lastSeen.get(String(u.id)) ?? 0) <= windowMs,
    })),
  });
});

