"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.makeRoomId = makeRoomId;
exports.createRoom = createRoom;
exports.listWaitingRooms = listWaitingRooms;
exports.getRoom = getRoom;
exports.updateRoomStatus = updateRoomStatus;
exports.getRoomPlayerCount = getRoomPlayerCount;
exports.isUserInRoom = isUserInRoom;
exports.addOrUpdatePlayer = addOrUpdatePlayer;
exports.getRoomPlayers = getRoomPlayers;
exports.setDrawer = setDrawer;
exports.setCurrentRoundMeta = setCurrentRoundMeta;
exports.getCurrentRoundId = getCurrentRoundId;
exports.getRoundEndAt = getRoundEndAt;
exports.deleteRoom = deleteRoom;
exports.forceDeleteRoom = forceDeleteRoom;
const crypto_1 = __importDefault(require("crypto"));
const redisClient_1 = require("../lib/redisClient");
function roomKey(roomId) {
    return `room:${roomId}`;
}
function waitingRoomsKey() {
    return `rooms:waiting`;
}
function playerSetKey(roomId) {
    return `room:${roomId}:playerSet`;
}
function playerOrderKey(roomId) {
    return `room:${roomId}:playerOrder`;
}
function playerKey(roomId, userId) {
    return `room:${roomId}:player:${userId}`;
}
function makeRoomId() {
    return crypto_1.default.randomBytes(10).toString("hex");
}
async function createRoom(params) {
    const redis = (0, redisClient_1.getRedis)();
    const roomId = makeRoomId();
    const now = Date.now();
    const name = params.name?.trim() || "Draw & Guess";
    const data = {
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
    };
    const multi = redis.multi();
    multi.hSet(roomKey(roomId), data);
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
async function listWaitingRooms() {
    const redis = (0, redisClient_1.getRedis)();
    const ids = (await redis.sMembers(waitingRoomsKey()));
    if (!ids || ids.length === 0)
        return [];
    const rooms = [];
    for (const id of ids) {
        const r = await getRoom(String(id));
        if (r)
            rooms.push(r);
    }
    return rooms;
}
async function getRoom(roomId) {
    const redis = (0, redisClient_1.getRedis)();
    const data = (await redis.hGetAll(roomKey(roomId)));
    if (!data || Object.keys(data).length === 0)
        return null;
    const drawer = data.drawerUserId ? Number(data.drawerUserId) : null;
    const roundId = data.currentRoundId ? data.currentRoundId : null;
    return {
        id: data.id ?? roomId,
        name: data.name ?? "",
        maxPlayers: Number(data.maxPlayers ?? 0),
        status: data.status ?? "waiting",
        currentRound: Number(data.currentRound ?? 0),
        totalRounds: Number(data.totalRounds ?? 0),
        difficulty: data.difficulty ?? "medium",
        ownerUserId: Number(data.ownerUserId ?? 0),
        createdAt: Number(data.createdAt ?? Date.now()),
        drawerUserId: drawer,
        currentRoundId: roundId,
    };
}
async function updateRoomStatus(roomId, status) {
    const redis = (0, redisClient_1.getRedis)();
    const multi = redis.multi();
    multi.hSet(roomKey(roomId), { status });
    if (status === "playing")
        multi.sRem(waitingRoomsKey(), roomId);
    if (status === "waiting")
        multi.sAdd(waitingRoomsKey(), roomId);
    if (status === "finished")
        multi.sRem(waitingRoomsKey(), roomId);
    await multi.exec();
}
async function getRoomPlayerCount(roomId) {
    const redis = (0, redisClient_1.getRedis)();
    return Number(await redis.sCard(playerSetKey(roomId)));
}
async function isUserInRoom(roomId, userId) {
    const redis = (0, redisClient_1.getRedis)();
    const r = await redis.sIsMember(playerSetKey(roomId), String(userId));
    return r === 1;
}
async function addOrUpdatePlayer(params) {
    const redis = (0, redisClient_1.getRedis)();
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
    }
    else {
        multi.hSet(playerKey(roomId, userId), {
            nickname,
            socketId,
        });
    }
    await multi.exec();
}
async function getRoomPlayers(roomId) {
    const redis = (0, redisClient_1.getRedis)();
    const order = (await redis.lRange(playerOrderKey(roomId), 0, -1));
    if (!order || order.length === 0)
        return [];
    const players = [];
    for (const userIdStr of order) {
        const userId = Number(String(userIdStr));
        const data = (await redis.hGetAll(playerKey(roomId, userId)));
        if (!data || Object.keys(data).length === 0)
            continue;
        let achievements = [];
        try {
            achievements = JSON.parse(data.achievements ?? "[]");
            if (!Array.isArray(achievements))
                achievements = [];
        }
        catch {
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
async function setDrawer(roomId, drawerUserId) {
    const redis = (0, redisClient_1.getRedis)();
    await redis.hSet(roomKey(roomId), { drawerUserId: String(drawerUserId) });
}
async function setCurrentRoundMeta(params) {
    const redis = (0, redisClient_1.getRedis)();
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
async function getCurrentRoundId(roomId) {
    const room = await getRoom(roomId);
    return room?.currentRoundId ?? null;
}
async function getRoundEndAt(roomId, roundId) {
    const redis = (0, redisClient_1.getRedis)();
    const data = (await redis.hGetAll(`room:${roomId}:round:${roundId}`));
    if (!data || Object.keys(data).length === 0)
        return null;
    return Number(data.roundEndAt ?? 0);
}
async function deleteRoom(roomId, requesterUserId) {
    const redis = (0, redisClient_1.getRedis)();
    const room = await getRoom(roomId);
    if (!room)
        return { ok: false, message: "Room not found" };
    if (room.ownerUserId !== requesterUserId)
        return { ok: false, message: "Only owner can delete room" };
    if (room.status !== "waiting")
        return { ok: false, message: "Room can only be deleted in waiting state" };
    const order = (await redis.lRange(playerOrderKey(roomId), 0, -1));
    const multi = redis.multi();
    multi.del(roomKey(roomId));
    multi.sRem(waitingRoomsKey(), roomId);
    multi.del(playerSetKey(roomId));
    multi.del(playerOrderKey(roomId));
    for (const userIdStr of order) {
        const uid = Number(String(userIdStr));
        if (Number.isFinite(uid))
            multi.del(playerKey(roomId, uid));
    }
    await multi.exec();
    return { ok: true };
}
async function forceDeleteRoom(roomId) {
    const redis = (0, redisClient_1.getRedis)();
    const room = await getRoom(roomId);
    if (!room)
        return { ok: false, message: "Room not found" };
    const order = (await redis.lRange(playerOrderKey(roomId), 0, -1));
    const keysToDelete = [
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
        if (Number.isFinite(uid))
            keysToDelete.push(playerKey(roomId, uid));
    }
    // Execute cleanup.
    const multi = redis.multi();
    multi.sRem(waitingRoomsKey(), roomId);
    for (const k of keysToDelete) {
        if (k === waitingRoomsKey())
            continue;
        multi.del(k);
    }
    await multi.exec();
    return { ok: true };
}
