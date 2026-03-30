import crypto from "crypto";
import { getRedis } from "../lib/redisClient";
import { env } from "../lib/env";

export type RoomDifficulty = "easy" | "medium" | "hard";
export type RoomStatus = "waiting" | "playing" | "finished";

export type Room = {
  id: string;
  name: string;
  maxPlayers: number;
  status: RoomStatus;
  currentRound: number;
  totalRounds: number;
  difficulty: RoomDifficulty;
  ownerUserId: number;
  createdAt: number;
  drawerUserId: number | null;
  currentRoundId: string | null;
  hasPassword: boolean;
};

export type PlayerState = {
  userId: number;
  nickname: string;
  socketId: string | null;
  score: number;
  streak: number;
  bestStreak: number;
  achievements: string[];
  hasGuessed: boolean;
  joinedAt: number;
};

function roomKey(roomId: string) {
  return `room:${roomId}`;
}
function waitingRoomsKey() {
  return `rooms:waiting`;
}
function playerSetKey(roomId: string) {
  return `room:${roomId}:playerSet`;
}
function playerOrderKey(roomId: string) {
  return `room:${roomId}:playerOrder`;
}
function playerKey(roomId: string, userId: number) {
  return `room:${roomId}:player:${userId}`;
}

export function makeRoomId() {
  return crypto.randomBytes(10).toString("hex");
}

export async function createRoom(params: {
  ownerUserId: number;
  name?: string;
  maxPlayers: number;
  totalRounds: number;
  difficulty: RoomDifficulty;
  passwordHash?: string | null;
}) {
  const redis = getRedis();
  const roomId = makeRoomId();
  const now = Date.now();

  const name = params.name?.trim() || "Draw & Guess";
  const data: Record<string, string> = {
    id: roomId,
    name,
    maxPlayers: String(params.maxPlayers),
    status: "waiting",
    currentRound: "0",
    totalRounds: String(params.totalRounds),
    difficulty: params.difficulty,
    ownerUserId: String(params.ownerUserId),
    createdAt: String(now),
    drawerUserId: "",
    currentRoundId: "",
    hasPassword: params.passwordHash ? "1" : "0",
    passwordHash: params.passwordHash ?? "",
  };

  const multi = redis.multi();
  multi.hSet(roomKey(roomId), data as any);
  multi.sAdd(waitingRoomsKey(), roomId);
  multi.sAdd(playerSetKey(roomId), String(params.ownerUserId));
  multi.rPush(playerOrderKey(roomId), String(params.ownerUserId));
  multi.hSet(playerKey(roomId, params.ownerUserId), {
    userId: String(params.ownerUserId),
    nickname: "", // will be filled by join handler
    socketId: "",
    score: "0",
    streak: "0",
    bestStreak: "0",
    achievements: "[]",
    hasGuessed: "0",
    joinedAt: String(now),
  });
  await multi.exec();

  return { roomId };
}

export async function listWaitingRooms() {
  const redis = getRedis();
  const ids = (await redis.sMembers(waitingRoomsKey())) as any as string[];
  if (!ids || ids.length === 0) return [];
  const rooms: Room[] = [];
  for (const id of ids) {
    const r = await getRoom(String(id));
    if (r) rooms.push(r);
  }
  return rooms;
}

export async function getRoom(roomId: string): Promise<Room | null> {
  const redis = getRedis();
  const data = (await redis.hGetAll(roomKey(roomId))) as any as Record<string, string>;
  if (!data || Object.keys(data).length === 0) return null;

  const drawer = data.drawerUserId ? Number(data.drawerUserId) : null;
  const roundId = data.currentRoundId ? data.currentRoundId : null;

  return {
    id: data.id ?? roomId,
    name: data.name ?? "",
    maxPlayers: Number(data.maxPlayers ?? 0),
    status: (data.status as RoomStatus) ?? "waiting",
    currentRound: Number(data.currentRound ?? 0),
    totalRounds: Number(data.totalRounds ?? 0),
    difficulty: (data.difficulty as any) ?? "medium",
    ownerUserId: Number(data.ownerUserId ?? 0),
    createdAt: Number(data.createdAt ?? Date.now()),
    drawerUserId: drawer,
    currentRoundId: roundId,
    hasPassword: (data.hasPassword ? Number(data.hasPassword) : 0) === 1,
  };
}

export async function updateRoomStatus(roomId: string, status: RoomStatus) {
  const redis = getRedis();
  const multi = redis.multi();
  multi.hSet(roomKey(roomId), { status });
  if (status === "playing") multi.sRem(waitingRoomsKey(), roomId);
  if (status === "waiting") multi.sAdd(waitingRoomsKey(), roomId);
  if (status === "finished") multi.sRem(waitingRoomsKey(), roomId);
  await multi.exec();
}

export async function getRoomPlayerCount(roomId: string) {
  const redis = getRedis();
  return Number(await redis.sCard(playerSetKey(roomId)));
}

export async function isUserInRoom(roomId: string, userId: number) {
  const redis = getRedis();
  const r = await redis.sIsMember(playerSetKey(roomId), String(userId));
  return (r as any) === 1;
}

export async function addOrUpdatePlayer(params: {
  roomId: string;
  userId: number;
  nickname: string;
  socketId: string;
}) {
  const redis = getRedis();
  const { roomId, userId, nickname, socketId } = params;
  const now = Date.now();

  const exists = await isUserInRoom(roomId, userId);
  const multi = redis.multi();

  if (!exists) {
    multi.sAdd(playerSetKey(roomId), String(userId));
    multi.rPush(playerOrderKey(roomId), String(userId));
    multi.hSet(playerKey(roomId, userId), {
      userId: String(userId),
      nickname,
      socketId,
      score: "0",
      streak: "0",
      bestStreak: "0",
      achievements: "[]",
      hasGuessed: "0",
      joinedAt: String(now),
    });
  } else {
    multi.hSet(playerKey(roomId, userId), {
      nickname,
      socketId,
    });
  }

  await multi.exec();
}

export async function getRoomPlayers(roomId: string): Promise<PlayerState[]> {
  const redis = getRedis();
  const order = (await redis.lRange(playerOrderKey(roomId), 0, -1)) as any as string[];
  if (!order || order.length === 0) return [];

  const players: PlayerState[] = [];
  for (const userIdStr of order) {
    const userId = Number(String(userIdStr));
    const data = (await redis.hGetAll(playerKey(roomId, userId))) as any as Record<string, string>;
    if (!data || Object.keys(data).length === 0) continue;
    let achievements: string[] = [];
    try {
      achievements = JSON.parse(data.achievements ?? "[]");
      if (!Array.isArray(achievements)) achievements = [];
    } catch {
      achievements = [];
    }
    players.push({
      userId,
      nickname: data.nickname ?? `user_${userId}`,
      socketId: data.socketId ? String(data.socketId) : null,
      score: Number(data.score ?? 0),
      streak: Number(data.streak ?? 0),
      bestStreak: Number(data.bestStreak ?? 0),
      achievements,
      hasGuessed: (data.hasGuessed ? Number(data.hasGuessed) : 0) === 1,
      joinedAt: Number(data.joinedAt ?? Date.now()),
    });
  }
  return players;
}

export async function setDrawer(roomId: string, drawerUserId: number) {
  const redis = getRedis();
  await redis.hSet(roomKey(roomId), { drawerUserId: String(drawerUserId) });
}

export async function setCurrentRoundMeta(params: {
  roomId: string;
  roundId: string;
  currentRoundNumber: number;
  drawerUserId: number;
  roundEndAt: number;
  wordHint: string;
}) {
  const redis = getRedis();
  const { roomId, roundId, currentRoundNumber, drawerUserId, roundEndAt, wordHint } = params;
  const roundKeyPrefix = `room:${roomId}:round:${roundId}`;

  await redis
    .multi()
    .hSet(roomKey(roomId), {
      currentRound: String(currentRoundNumber),
      currentRoundId: roundId,
      drawerUserId: String(drawerUserId),
    })
    .hSet(`${roundKeyPrefix}`, {
      roundId,
      drawerUserId: String(drawerUserId),
      roundEndAt: String(roundEndAt),
      wordHint,
    })
    .exec();
}

export async function getCurrentRoundId(roomId: string) {
  const room = await getRoom(roomId);
  return room?.currentRoundId ?? null;
}

export async function getRoundEndAt(roomId: string, roundId: string) {
  const redis = getRedis();
  const data = (await redis.hGetAll(`room:${roomId}:round:${roundId}`)) as any as Record<string, string>;
  if (!data || Object.keys(data).length === 0) return null;
  return Number(data.roundEndAt ?? 0);
}

export async function deleteRoom(roomId: string, requesterUserId: number): Promise<{ ok: boolean; message?: string }> {
  const redis = getRedis();
  const room = await getRoom(roomId);
  if (!room) return { ok: false, message: "Room not found" };
  if (room.ownerUserId !== requesterUserId) return { ok: false, message: "Only owner can delete room" };
  if (room.status !== "waiting") return { ok: false, message: "Room can only be deleted in waiting state" };

  const order = (await redis.lRange(playerOrderKey(roomId), 0, -1)) as any as string[];

  const multi = redis.multi();
  multi.del(roomKey(roomId));
  multi.sRem(waitingRoomsKey(), roomId);
  multi.del(playerSetKey(roomId));
  multi.del(playerOrderKey(roomId));

  for (const userIdStr of order) {
    const uid = Number(String(userIdStr));
    if (Number.isFinite(uid)) multi.del(playerKey(roomId, uid));
  }

  await multi.exec();
  return { ok: true };
}

export async function forceDeleteRoom(roomId: string): Promise<{ ok: boolean; message?: string }> {
  const redis = getRedis();
  const room = await getRoom(roomId);
  if (!room) return { ok: false, message: "Room not found" };

  const order = (await redis.lRange(playerOrderKey(roomId), 0, -1)) as any as string[];

  const keysToDelete: string[] = [
    roomKey(roomId),
    playerSetKey(roomId),
    playerOrderKey(roomId),
    waitingRoomsKey(), // remove member via sRem below
    `room:${roomId}:used_words`,
  ];

  // Delete all round scoped keys (round meta + actions + guessed set etc).
  for await (const key of redis.scanIterator({
    MATCH: `room:${roomId}:round:*`,
    COUNT: 200,
  })) {
    keysToDelete.push(String(key));
  }

  // Per-player hashes.
  for (const userIdStr of order) {
    const uid = Number(String(userIdStr));
    if (Number.isFinite(uid)) keysToDelete.push(playerKey(roomId, uid));
  }

  // Execute cleanup.
  const multi = redis.multi();
  multi.sRem(waitingRoomsKey(), roomId);
  for (const k of keysToDelete) {
    if (k === waitingRoomsKey()) continue;
    multi.del(k);
  }
  await multi.exec();

  return { ok: true };
}

