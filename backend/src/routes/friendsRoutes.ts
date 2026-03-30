import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/authHttp";
import { getRedis } from "../lib/redisClient";
import { env } from "../lib/env";
import { getUserById } from "../db/usersRepo";
import { searchUsersByUsername } from "../db/usersRepo";
import {
  areUsersFriendsAccepted,
  acceptFriend,
  listAcceptedFriends,
  listDirectMessages,
  listIncomingPendingRequests,
  requestFriend,
} from "../db/friendsRepo";

export const friendsRoutes = Router();

function onlineByLastSeenMap(now: number, lastSeen: Map<string, number>, userId: number) {
  const t = lastSeen.get(String(userId));
  return t != null && now - t <= env.PRESENCE_WINDOW_SEC * 1000;
}

friendsRoutes.post("/request", requireAuth, async (req, res) => {
  const schema = z.object({
    toUserId: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });

  const me = (req as any).user as { userId: number };
  const { toUserId } = parsed.data;
  const result = requestFriend({ fromUserId: me.userId, toUserId });
  if (!result.ok) return res.status(400).json({ message: result.message });
  return res.json({ ok: true });
});

friendsRoutes.post("/accept", requireAuth, async (req, res) => {
  const schema = z.object({
    fromUserId: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });

  const me = (req as any).user as { userId: number };
  const { fromUserId } = parsed.data;
  const result = acceptFriend({ fromUserId, toUserId: me.userId });
  if (!result.ok) return res.status(400).json({ message: result.message });
  return res.json({ ok: true });
});

friendsRoutes.get("/list", requireAuth, async (req, res) => {
  const me = (req as any).user as { userId: number };
  const now = Date.now();

  let lastSeen = new Map<string, number>();
  try {
    const redis = getRedis();
    const zset = await redis.zRangeWithScores("presence:last_seen", 0, -1);
    for (const entry of zset as any[]) {
      lastSeen.set(String(entry.value), Number(entry.score));
    }
  } catch {
    // ignore; all offline
  }

  const friendUserIds = listAcceptedFriends(me.userId);
  const friends = friendUserIds
    .map((fid) => {
      const u = getUserById(fid);
      if (!u) return null;
      return { userId: fid, username: u.username, online: onlineByLastSeenMap(now, lastSeen, fid) };
    })
    .filter(Boolean);

  return res.json({ friends });
});

friendsRoutes.get("/dm/:friendUserId", requireAuth, async (req, res) => {
  const schema = z.object({ friendUserId: z.string() });
  const parsed = schema.safeParse({ friendUserId: String(req.params.friendUserId ?? "") });
  if (!parsed.success) return res.status(400).json({ message: "Invalid friendUserId" });

  const me = (req as any).user as { userId: number };
  const friendUserId = Number(parsed.data.friendUserId);
  if (!Number.isFinite(friendUserId) || friendUserId <= 0) return res.status(400).json({ message: "Invalid friendUserId" });

  if (!areUsersFriendsAccepted(me.userId, friendUserId)) {
    return res.status(403).json({ message: "只能查看好友的私聊记录" });
  }

  const limitRaw = req.query.limit;
  const limit = Math.max(1, Math.min(200, Number(limitRaw ?? 50) || 50));

  const messages = listDirectMessages({ userId: me.userId, friendUserId, limit });

  return res.json({ messages });
});

friendsRoutes.get("/search", requireAuth, async (req, res) => {
  const q = String(req.query.q ?? "").trim();
  if (q.length < 1) return res.json({ users: [] });
  if (q.length > 24) return res.status(400).json({ message: "query too long" });

  const me = (req as any).user as { userId: number };
  const users = searchUsersByUsername(q, 10)
    .filter((u) => u.id !== me.userId)
    .map((u) => ({ userId: u.id, username: u.username }));
  return res.json({ users });
});

friendsRoutes.get("/requests/incoming", requireAuth, async (req, res) => {
  const me = (req as any).user as { userId: number };
  const rows = listIncomingPendingRequests(me.userId);
  const requests = rows
    .map((r) => {
      const u = getUserById(r.fromUserId);
      if (!u) return null;
      return { fromUserId: r.fromUserId, username: u.username, createdAt: r.createdAt };
    })
    .filter(Boolean);
  return res.json({ requests });
});

