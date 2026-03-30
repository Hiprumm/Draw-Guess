"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.leaderboardRoutes = void 0;
const express_1 = require("express");
const usersRepo_1 = require("../db/usersRepo");
const redisClient_1 = require("../lib/redisClient");
const env_1 = require("../lib/env");
exports.leaderboardRoutes = (0, express_1.Router)();
exports.leaderboardRoutes.get("/", async (req, res) => {
    const limitRaw = req.query.limit;
    const limit = Math.max(1, Math.min(200, Number(limitRaw ?? 50) || 50));
    const leaderboard = (0, usersRepo_1.getLeaderboard)(limit);
    // Attach online/offline status based on recent HTTP pings (best-effort).
    const now = Date.now();
    const windowMs = env_1.env.PRESENCE_WINDOW_SEC * 1000;
    let lastSeen = new Map();
    try {
        const redis = (0, redisClient_1.getRedis)();
        const zset = await redis.zRangeWithScores("presence:last_seen", 0, -1);
        for (const entry of zset) {
            lastSeen.set(String(entry.value), Number(entry.score));
        }
    }
    catch {
        // Keep all offline if presence unavailable.
    }
    return res.json({
        leaderboard: leaderboard.map((u) => ({
            ...u,
            online: lastSeen.has(String(u.id)) && now - (lastSeen.get(String(u.id)) ?? 0) <= windowMs,
        })),
    });
});
