"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerSocketHandlers = registerSocketHandlers;
const zod_1 = require("zod");
const socketEvents_1 = require("../types/socketEvents");
const redisClient_1 = require("../lib/redisClient");
const roomStore_1 = require("../store/roomStore");
const roundService_1 = require("../game/roundService");
const joinRoomSchema = zod_1.z.object({
    roomId: zod_1.z.string().min(1),
});
const drawBatchSchema = zod_1.z.object({
    roomId: zod_1.z.string().min(1),
    roundId: zod_1.z.string().min(1),
    actions: zod_1.z.array(zod_1.z.object({
        type: zod_1.z.enum(["start", "move", "end", "clear"]),
        x: zod_1.z.number().finite().optional(),
        y: zod_1.z.number().finite().optional(),
        color: zod_1.z.string().min(1).optional(),
        lineWidth: zod_1.z.number().finite().optional(),
        mode: zod_1.z.enum(["draw", "erase"]).optional(),
        timestamp: zod_1.z.number().int().optional(),
    })),
});
const submitGuessSchema = zod_1.z.object({
    roomId: zod_1.z.string().min(1),
    roundId: zod_1.z.string().min(1),
    word: zod_1.z.string().min(1).max(128),
});
const chooseWordSchema = zod_1.z.object({
    roomId: zod_1.z.string().min(1),
    roundId: zod_1.z.string().min(1),
    optionId: zod_1.z.string().min(1),
});
const syncCanvasSchema = zod_1.z.object({
    roomId: zod_1.z.string().min(1),
    roundId: zod_1.z.string().min(1),
    fromActionIndex: zod_1.z.number().int().min(0),
});
const chatSchema = zod_1.z.object({
    roomId: zod_1.z.string().min(1),
    content: zod_1.z.string().trim().min(1).max(200),
});
const ONLINE_USERS_KEY = "presence:online_users";
const USER_CONN_COUNT_KEY = "presence:user_conn_count";
function roomActionsKey(roomId, roundId) {
    return `room:${roomId}:round:${roundId}:actions`;
}
function roundSecretKey(roomId, roundId) {
    return `room:${roomId}:round:${roundId}`;
}
function guessedKey(roomId, roundId) {
    return `room:${roomId}:round:${roundId}:guessed`;
}
function roomPlayerScoreKey(roomId, userId) {
    return `room:${roomId}:player:${userId}`;
}
function computeWordMatch(guess, answer) {
    // MVP normalization: case-insensitive for latin; exact for Chinese typically.
    const g = guess.trim().toLowerCase();
    const a = answer.trim().toLowerCase();
    return g === a;
}
function parseAchievements(raw) {
    if (!raw)
        return [];
    try {
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr))
            return [];
        return arr.filter((x) => typeof x === "string");
    }
    catch {
        return [];
    }
}
function registerSocketHandlers(io, socket) {
    const userId = socket.data.userId;
    const nickname = socket.data.username;
    if (!userId) {
        socket.disconnect(true);
        return;
    }
    // Presence: support multi-tab with per-user connection counter.
    (async () => {
        try {
            const redis = (0, redisClient_1.getRedis)();
            const nextCount = await redis.hIncrBy(USER_CONN_COUNT_KEY, String(userId), 1);
            if (Number(nextCount) > 0) {
                await redis.sAdd(ONLINE_USERS_KEY, String(userId));
            }
        }
        catch {
            // Presence failure should not break gameplay.
        }
    })();
    socket.on(socketEvents_1.SocketEvents.JOIN_ROOM, async (payload) => {
        const parsed = joinRoomSchema.safeParse(payload);
        if (!parsed.success) {
            socket.emit(socketEvents_1.SocketEvents.ERROR, { message: "Invalid JOIN_ROOM payload" });
            return;
        }
        const { roomId } = parsed.data;
        const room = await (0, roomStore_1.getRoom)(roomId);
        if (!room) {
            socket.emit(socketEvents_1.SocketEvents.ERROR, { message: "Room not found" });
            return;
        }
        if (room.status === "finished") {
            socket.emit(socketEvents_1.SocketEvents.ERROR, { message: "Room has finished" });
            return;
        }
        const playerCount = await (0, roomStore_1.getRoomPlayerCount)(roomId);
        const alreadyIn = await (0, roomStore_1.isUserInRoom)(roomId, userId);
        if (!alreadyIn && playerCount >= room.maxPlayers) {
            socket.emit(socketEvents_1.SocketEvents.ERROR, { message: "Room is full" });
            return;
        }
        // Add player with current socketId.
        await (0, roomStore_1.addOrUpdatePlayer)({
            roomId,
            userId,
            nickname: nickname ?? `user_${userId}`,
            socketId: socket.id,
        });
        socket.join(roomId);
        const players = await (0, roomStore_1.getRoomPlayers)(roomId);
        // If game is already playing, send current round hint + timer for reconnect UX.
        const redis = (0, redisClient_1.getRedis)();
        let currentRound = null;
        if (room.status === "playing" && room.currentRoundId) {
            const round = (await redis.hGetAll(`room:${roomId}:round:${room.currentRoundId}`));
            const roundEndAt = Number(round.roundEndAt ?? 0);
            currentRound = {
                roundId: room.currentRoundId,
                wordHint: round.wordHint ?? "",
                timeRemaining: Math.max(0, roundEndAt - Date.now()),
            };
        }
        io.to(roomId).emit(socketEvents_1.SocketEvents.ROOM_UPDATED, {
            room: { ...room, drawerUserId: room.drawerUserId, currentRound: room.currentRound },
            players: players.map((p) => ({
                userId: p.userId,
                nickname: p.nickname,
                score: p.score,
                streak: p.streak,
                bestStreak: p.bestStreak,
                achievements: p.achievements,
                socketId: p.socketId,
            })),
        });
        socket.emit(socketEvents_1.SocketEvents.JOINED_ROOM, {
            roomId,
            room: { ...room, drawerUserId: room.drawerUserId, currentRound: room.currentRound },
            players,
            currentRound,
        });
    });
    socket.on(socketEvents_1.SocketEvents.START_GAME, async (roomId) => {
        const room = await (0, roomStore_1.getRoom)(roomId);
        if (!room)
            return;
        if (room.status !== "waiting") {
            socket.emit(socketEvents_1.SocketEvents.ERROR, { message: "Game already started" });
            return;
        }
        // Only owner can start.
        if (room.ownerUserId !== userId) {
            socket.emit(socketEvents_1.SocketEvents.ERROR, { message: "Only room owner can start" });
            return;
        }
        await (0, roomStore_1.updateRoomStatus)(roomId, "playing");
        await (0, roundService_1.startRound)(io, roomId);
    });
    // Canvas sync: drawer sends batched drawing actions (server re-broadcasts to others).
    socket.on(socketEvents_1.SocketEvents.DRAW_BATCH, async (payload) => {
        const parsed = drawBatchSchema.safeParse(payload);
        if (!parsed.success)
            return;
        const { roomId, roundId, actions } = parsed.data;
        const room = await (0, roomStore_1.getRoom)(roomId);
        if (!room)
            return;
        if (room.currentRoundId !== roundId)
            return;
        if (room.status !== "playing")
            return;
        // Drawer only.
        if (room.drawerUserId !== userId)
            return;
        // Block drawing until drawer has chosen the word.
        const secret = (await (0, redisClient_1.getRedis)().hGetAll(roundSecretKey(roomId, roundId)));
        if (secret.wordChosen !== "1")
            return;
        // Lightweight action validation + cap.
        const safeActions = actions.slice(0, 500).map((a) => ({
            type: a.type,
            x: typeof a.x === "number" ? a.x : undefined,
            y: typeof a.y === "number" ? a.y : undefined,
            color: a.color,
            lineWidth: typeof a.lineWidth === "number" ? a.lineWidth : undefined,
            mode: a.mode,
            timestamp: typeof a.timestamp === "number" ? a.timestamp : Date.now(),
        }));
        const redis = (0, redisClient_1.getRedis)();
        // Append to server-side history for reconnect sync.
        const multi = redis.multi();
        for (const act of safeActions) {
            multi.rPush(roomActionsKey(roomId, roundId), JSON.stringify(act));
        }
        await multi.exec();
        // Broadcast to others. Drawer already has local state; but we can still broadcast for simplicity.
        socket.to(roomId).emit(socketEvents_1.SocketEvents.DRAW_BATCH, {
            roomId,
            roundId,
            actions: safeActions,
        });
    });
    socket.on(socketEvents_1.SocketEvents.SUBMIT_GUESS, async (payload) => {
        const parsed = submitGuessSchema.safeParse(payload);
        if (!parsed.success)
            return;
        const { roomId, roundId, word } = parsed.data;
        const room = await (0, roomStore_1.getRoom)(roomId);
        if (!room)
            return;
        if (room.currentRoundId !== roundId)
            return;
        if (room.status !== "playing")
            return;
        // Drawer can't guess.
        if (room.drawerUserId === userId)
            return;
        const redis = (0, redisClient_1.getRedis)();
        const secret = (await redis.hGetAll(roundSecretKey(roomId, roundId)));
        if (secret.wordChosen !== "1")
            return;
        // Ensure guessed dedupe (set-based).
        const keyGuessed = guessedKey(roomId, roundId);
        const already = await redis.sIsMember(keyGuessed, String(userId));
        if (already === 1)
            return;
        const answer = secret.word ?? "";
        if (!answer)
            return;
        const correct = computeWordMatch(word, answer);
        if (!correct) {
            // Wrong guess: emit guess_result + also push to chat (as per spec).
            io.to(roomId).emit(socketEvents_1.SocketEvents.GUESS_RESULT, {
                roomId,
                roundId,
                playerId: userId,
                correct: false,
                points: 0,
                word,
            });
            io.to(roomId).emit(socketEvents_1.SocketEvents.CHAT_MESSAGE, {
                type: "guess",
                playerId: userId,
                nickname: nickname ?? `user_${userId}`,
                content: word,
                correct: false,
            });
            return;
        }
        const elapsedMs = Date.now() - Number(secret.roundStartAt ?? 0);
        const points = Math.max(100, 500 - Math.floor(elapsedMs / 1000) * 10);
        // Update scores: guesser gets points; drawer gets points/2.
        const drawerUserId = room.drawerUserId;
        const guesserUserId = userId;
        // Streak + achievements
        const playerData = (await redis.hGetAll(`room:${roomId}:player:${guesserUserId}`));
        const prevStreak = Number(playerData.streak ?? 0);
        const newStreak = prevStreak + 1;
        const prevBest = Number(playerData.bestStreak ?? 0);
        const newBest = Math.max(prevBest, newStreak);
        const guessedCountBefore = Number(await redis.sCard(keyGuessed));
        const achievements = new Set(parseAchievements(playerData.achievements));
        achievements.add("first_correct"); // first correct ever (idempotent)
        if (guessedCountBefore === 0)
            achievements.add("first_blood_round");
        if (elapsedMs <= 10000)
            achievements.add("speed_guess_10s");
        if (newStreak >= 3)
            achievements.add("hot_streak_3");
        if (newStreak >= 5)
            achievements.add("hot_streak_5");
        const multi = redis.multi();
        multi.sAdd(keyGuessed, String(guesserUserId));
        multi.hSet(`room:${roomId}:player:${guesserUserId}`, {
            hasGuessed: "1",
            streak: String(newStreak),
            bestStreak: String(newBest),
            achievements: JSON.stringify([...achievements]),
        });
        multi.hIncrBy(`room:${roomId}:player:${guesserUserId}`, "score", points);
        if (typeof drawerUserId === "number") {
            multi.hIncrBy(`room:${roomId}:player:${drawerUserId}`, "score", Math.floor(points / 2));
        }
        await multi.exec();
        io.to(roomId).emit(socketEvents_1.SocketEvents.GUESS_RESULT, {
            roomId,
            roundId,
            playerId: guesserUserId,
            correct: true,
            points,
        });
        // Early round end: all guessers have guessed.
        const players = await (0, roomStore_1.getRoomPlayers)(roomId);
        const guessers = players.filter((p) => p.userId !== drawerUserId);
        const guessedCount = Number(await redis.sCard(keyGuessed));
        if (guessers.length > 0 && guessedCount >= guessers.length) {
            await (0, roundService_1.endRound)(io, roomId, roundId, "all_guessed");
        }
    });
    socket.on(socketEvents_1.SocketEvents.SYNC_CANVAS_REQUEST, async (payload) => {
        const parsed = syncCanvasSchema.safeParse(payload);
        if (!parsed.success)
            return;
        const { roomId, roundId, fromActionIndex } = parsed.data;
        const room = await (0, roomStore_1.getRoom)(roomId);
        if (!room)
            return;
        if (room.currentRoundId !== roundId)
            return;
        if (room.status !== "playing")
            return;
        const redis = (0, redisClient_1.getRedis)();
        const actions = (await redis.lRange(roomActionsKey(roomId, roundId), fromActionIndex, -1));
        const parsedActions = actions.map((a) => {
            try {
                return JSON.parse(a);
            }
            catch {
                return null;
            }
        }).filter(Boolean);
        const secret = (await redis.hGetAll(roundSecretKey(roomId, roundId)));
        const roundEndAt = Number(secret.roundEndAt ?? 0);
        const timeRemaining = Math.max(0, roundEndAt - Date.now());
        socket.emit(socketEvents_1.SocketEvents.SYNC_CANVAS_RESPONSE, {
            roomId,
            roundId,
            fromActionIndex,
            actions: parsedActions,
            timeRemaining,
        });
    });
    // Drawer selects the word option; after that server broadcasts ROUND_START.
    socket.on(socketEvents_1.SocketEvents.DRAWER_CHOOSE_WORD, async (payload) => {
        const parsed = chooseWordSchema.safeParse(payload);
        if (!parsed.success)
            return;
        const { roomId, roundId, optionId } = parsed.data;
        const room = await (0, roomStore_1.getRoom)(roomId);
        if (!room)
            return;
        if (room.status !== "playing")
            return;
        if (room.currentRoundId !== roundId)
            return;
        if (room.drawerUserId !== userId)
            return;
        await (0, roundService_1.chooseWordAndStartRound)(io, roomId, roundId, optionId);
    });
    socket.on(socketEvents_1.SocketEvents.CHAT_MESSAGE, async (payload) => {
        const parsed = chatSchema.safeParse(payload);
        if (!parsed.success)
            return;
        const { roomId, content } = parsed.data;
        const room = await (0, roomStore_1.getRoom)(roomId);
        if (!room)
            return;
        if (room.status === "finished")
            return;
        io.to(roomId).emit(socketEvents_1.SocketEvents.CHAT_MESSAGE, {
            type: "chat",
            playerId: userId,
            nickname: nickname ?? `user_${userId}`,
            content,
            correct: true,
        });
    });
    socket.on("disconnect", async () => {
        // Presence off: decrement active connections; clear online when zero.
        try {
            const redis = (0, redisClient_1.getRedis)();
            const nextCount = Number(await redis.hIncrBy(USER_CONN_COUNT_KEY, String(userId), -1));
            if (nextCount <= 0) {
                await redis
                    .multi()
                    .hDel(USER_CONN_COUNT_KEY, String(userId))
                    .sRem(ONLINE_USERS_KEY, String(userId))
                    .exec();
            }
        }
        catch {
            // no-op
        }
    });
}
