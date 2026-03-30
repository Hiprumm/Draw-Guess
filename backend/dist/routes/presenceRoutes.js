"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.presenceRoutes = void 0;
const express_1 = require("express");
const authHttp_1 = require("../middleware/authHttp");
const redisClient_1 = require("../lib/redisClient");
const env_1 = require("../lib/env");
exports.presenceRoutes = (0, express_1.Router)();
const ZSET_KEY = "presence:last_seen";
exports.presenceRoutes.post("/ping", authHttp_1.requireAuth, async (req, res) => {
    const user = req.user;
    const userId = user?.userId;
    if (!userId)
        return res.status(401).json({ message: "Unauthorized" });
    const now = Date.now();
    const windowMs = env_1.env.PRESENCE_WINDOW_SEC * 1000;
    const cutoff = now - windowMs;
    const redis = (0, redisClient_1.getRedis)();
    // Update last-seen and prune old entries (best-effort).
    await redis
        .multi()
        .zAdd(ZSET_KEY, [{ score: now, value: String(userId) }])
        .zRemRangeByScore(ZSET_KEY, 0, cutoff)
        .exec();
    return res.json({ ok: true, now, windowSec: env_1.env.PRESENCE_WINDOW_SEC });
});
