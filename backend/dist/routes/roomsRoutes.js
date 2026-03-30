"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.roomsRoutes = void 0;
const express_1 = require("express");
const zod_1 = require("zod");
const authHttp_1 = require("../middleware/authHttp");
const adminHttp_1 = require("../middleware/adminHttp");
const roomStore_1 = require("../store/roomStore");
exports.roomsRoutes = (0, express_1.Router)();
const createRoomSchema = zod_1.z.object({
    name: zod_1.z.string().min(1).max(40).optional(),
    maxPlayers: zod_1.z.number().int().min(2).max(8).default(4),
    totalRounds: zod_1.z.number().int().min(1).max(10).default(5),
    difficulty: zod_1.z.enum(["easy", "medium", "hard"]).default("medium"),
});
exports.roomsRoutes.post("/", authHttp_1.requireAuth, async (req, res) => {
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ message: parsed.error.flatten() });
    const user = req.user;
    const ownerUserId = user.userId;
    const { name, maxPlayers, totalRounds, difficulty } = parsed.data;
    const { roomId } = await (0, roomStore_1.createRoom)({
        ownerUserId,
        name,
        maxPlayers,
        totalRounds,
        difficulty: difficulty,
    });
    return res.json({ roomId });
});
exports.roomsRoutes.get("/", async (_req, res) => {
    const rooms = await (0, roomStore_1.listWaitingRooms)();
    return res.json({ rooms });
});
exports.roomsRoutes.delete("/:roomId", authHttp_1.requireAuth, async (req, res) => {
    const roomId = String(req.params.roomId ?? "");
    if (roomId.length < 1)
        return res.status(400).json({ message: "Invalid roomId" });
    const user = req.user;
    const result = await (0, roomStore_1.deleteRoom)(roomId, user.userId);
    if (!result.ok) {
        const code = result.message === "Room not found" ? 404 : result.message?.includes("waiting") ? 409 : 403;
        return res.status(code).json({ message: result.message ?? "Delete room failed" });
    }
    return res.json({ ok: true });
});
// Admin only: force delete room regardless of status (including in-game).
exports.roomsRoutes.delete("/admin/:roomId/force", authHttp_1.requireAuth, adminHttp_1.requireAdmin, async (req, res) => {
    const roomId = String(req.params.roomId ?? "");
    if (roomId.length < 1)
        return res.status(400).json({ message: "Invalid roomId" });
    const result = await (0, roomStore_1.forceDeleteRoom)(roomId);
    if (!result.ok) {
        const code = result.message === "Room not found" ? 404 : 400;
        return res.status(code).json({ message: result.message ?? "Force delete room failed" });
    }
    return res.json({ ok: true });
});
