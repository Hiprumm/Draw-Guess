import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/authHttp";
import { requireAdmin } from "../middleware/adminHttp";
import { createRoom, deleteRoom, forceDeleteRoom, listWaitingRooms, type RoomDifficulty } from "../store/roomStore";

export const roomsRoutes = Router();

const createRoomSchema = z.object({
  name: z.string().min(1).max(40).optional(),
  maxPlayers: z.number().int().min(2).max(8).default(4),
  totalRounds: z.number().int().min(1).max(10).default(5),
  difficulty: z.enum(["easy", "medium", "hard"]).default("medium"),
  password: z.string().min(1).max(50).optional(),
});

roomsRoutes.post("/", requireAuth, async (req, res) => {
  const parsed = createRoomSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });

  const user = (req as any).user as { userId: number };
  const ownerUserId = user.userId;

  const { name, maxPlayers, totalRounds, difficulty, password } = parsed.data;

  const passwordHash =
    typeof password === "string" && password.trim().length > 0
      ? await (await import("bcrypt")).hash(password, 10)
      : null;

  const { roomId } = await createRoom({
    ownerUserId,
    name,
    maxPlayers,
    totalRounds,
    difficulty: difficulty as RoomDifficulty,
    passwordHash,
  });

  return res.json({ roomId });
});

roomsRoutes.get("/", async (_req, res) => {
  const rooms = await listWaitingRooms();
  return res.json({ rooms });
});

roomsRoutes.delete("/:roomId", requireAuth, async (req, res) => {
  const roomId = String(req.params.roomId ?? "");
  if (roomId.length < 1) return res.status(400).json({ message: "Invalid roomId" });

  const user = (req as any).user as { userId: number };
  const result = await deleteRoom(roomId, user.userId);
  if (!result.ok) {
    const code = result.message === "Room not found" ? 404 : result.message?.includes("waiting") ? 409 : 403;
    return res.status(code).json({ message: result.message ?? "Delete room failed" });
  }
  return res.json({ ok: true });
});

// Admin only: force delete room regardless of status (including in-game).
roomsRoutes.delete("/admin/:roomId/force", requireAuth, requireAdmin, async (req, res) => {
  const roomId = String(req.params.roomId ?? "");
  if (roomId.length < 1) return res.status(400).json({ message: "Invalid roomId" });

  const result = await forceDeleteRoom(roomId);
  if (!result.ok) {
    const code = result.message === "Room not found" ? 404 : 400;
    return res.status(code).json({ message: result.message ?? "Force delete room failed" });
  }
  return res.json({ ok: true });
});

