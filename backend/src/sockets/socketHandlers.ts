import { Server, Socket } from "socket.io";
import { z } from "zod";
import { SocketEvents, type DrawAction } from "../types/socketEvents";
import bcrypt from "bcrypt";
import { getRedis } from "../lib/redisClient";
import { getUserById } from "../db/usersRepo";
import {
  addOrUpdatePlayer,
  getRoom,
  getRoomPlayers,
  getRoomPlayerCount,
  isUserInRoom,
  updateRoomStatus,
  type RoomStatus,
} from "../store/roomStore";
import { startRound, endRound, chooseWordAndStartRound } from "../game/roundService";
import { areUsersFriendsAccepted, insertDirectMessage } from "../db/friendsRepo";

const joinRoomSchema = z.object({
  roomId: z.string().min(1),
  password: z.string().max(50).optional(),
});

const drawBatchSchema = z.object({
  roomId: z.string().min(1),
  roundId: z.string().min(1),
  actions: z.array(
    z.object({
      type: z.enum(["start", "move", "end", "clear", "fill"]),
      x: z.number().finite().optional(),
      y: z.number().finite().optional(),
      color: z.string().min(1).optional(),
      lineWidth: z.number().finite().optional(),
      mode: z.enum(["draw", "erase"]).optional(),
      timestamp: z.number().int().optional(),
    })
  ),
});

const submitGuessSchema = z.object({
  roomId: z.string().min(1),
  roundId: z.string().min(1),
  word: z.string().min(1).max(128),
});

const chooseWordSchema = z.object({
  roomId: z.string().min(1),
  roundId: z.string().min(1),
  optionId: z.string().min(1),
});

const syncCanvasSchema = z.object({
  roomId: z.string().min(1),
  roundId: z.string().min(1),
  fromActionIndex: z.number().int().min(0),
});

const chatSchema = z.object({
  roomId: z.string().min(1),
  content: z.string().trim().min(1).max(200),
});

const globalChatSchema = z.object({
  content: z.string().trim().min(1).max(200),
});

const dmSendSchema = z.object({
  toUserId: z.number().int().positive(),
  content: z.string().trim().min(1).max(200),
});

const inviteToRoomSchema = z.object({
  toUserId: z.number().int().positive(),
  roomId: z.string().min(1),
});

const GLOBAL_CHAT_RECENT_KEY = "chat:global:recent";
const GLOBAL_CHAT_RECENT_LIMIT = 100;
const GLOBAL_CHAT_RATE_WINDOW_MS = 5000;
const GLOBAL_CHAT_RATE_MAX_PER_WINDOW = 5;


const ONLINE_USERS_KEY = "presence:online_users";
const USER_CONN_COUNT_KEY = "presence:user_conn_count";
function userSocketsKey(uid: number) {
  return `presence:user_sockets:${uid}`;
}

function roomActionsKey(roomId: string, roundId: string) {
  return `room:${roomId}:round:${roundId}:actions`;
}
function roundSecretKey(roomId: string, roundId: string) {
  return `room:${roomId}:round:${roundId}`;
}
function guessedKey(roomId: string, roundId: string) {
  return `room:${roomId}:round:${roundId}:guessed`;
}
function roomPlayerScoreKey(roomId: string, userId: number) {
  return `room:${roomId}:player:${userId}`;
}

function computeWordMatch(guess: string, answer: string) {
  // MVP normalization: case-insensitive for latin; exact for Chinese typically.
  const g = guess.trim().toLowerCase();
  const a = answer.trim().toLowerCase();
  return g === a;
}

function parseAchievements(raw?: string) {
  if (!raw) return [] as string[];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [] as string[];
    return arr.filter((x) => typeof x === "string") as string[];
  } catch {
    return [] as string[];
  }
}

export function registerSocketHandlers(io: Server, socket: Socket) {
  const userId = (socket.data as any).userId as number | undefined;
  const nickname = (socket.data as any).username as string | undefined;
  if (!userId) {
    socket.disconnect(true);
    return;
  }

  // Presence: support multi-tab with per-user connection counter.
  (async () => {
    try {
      const redis = getRedis();
      const nextCount = await redis.hIncrBy(USER_CONN_COUNT_KEY, String(userId), 1);
      if (Number(nextCount) > 0) {
        await redis.sAdd(ONLINE_USERS_KEY, String(userId));
      }
      // Track active socket ids for per-user direct messaging.
      await redis.sAdd(userSocketsKey(userId), socket.id);
    } catch {
      // Presence failure should not break gameplay.
    }
  })();

  socket.on(SocketEvents.JOIN_ROOM, async (payload) => {
    const parsed = joinRoomSchema.safeParse(payload);
    if (!parsed.success) {
      socket.emit(SocketEvents.ERROR, { message: "Invalid JOIN_ROOM payload" });
      return;
    }
    const { roomId, password } = parsed.data as { roomId: string; password?: string };

    const room = await getRoom(roomId);
    if (!room) {
      socket.emit(SocketEvents.ERROR, { message: "Room not found" });
      return;
    }
    if (room.status === "finished") {
      socket.emit(SocketEvents.ERROR, { message: "Room has finished" });
      return;
    }

    const playerCount = await getRoomPlayerCount(roomId);
    const alreadyIn = await isUserInRoom(roomId, userId);
    if (!alreadyIn && playerCount >= room.maxPlayers) {
      socket.emit(SocketEvents.ERROR, { message: "Room is full" });
      return;
    }

    // Password check (if room has password and user not yet in room)
    if (!alreadyIn && room.hasPassword) {
      const redis = getRedis();
      const roomData = (await redis.hGetAll(`room:${roomId}`)) as any as Record<string, string>;
      const passwordHash = String(roomData.passwordHash ?? "");
      const ok = await bcrypt.compare(password ?? "", passwordHash);
      if (!ok) {
        socket.emit(SocketEvents.ERROR, { message: "房间密码错误" });
        return;
      }
    }

    // Add player with current socketId.
    await addOrUpdatePlayer({
      roomId,
      userId,
      nickname: nickname ?? `user_${userId}`,
      socketId: socket.id,
    });

    socket.join(roomId);

    const players = await getRoomPlayers(roomId);

    // If game is already playing, send current round hint + timer for reconnect UX.
    const redis = getRedis();
    let currentRound: null | { roundId: string; wordHint: string; timeRemaining: number } = null;
    if (room.status === "playing" && room.currentRoundId) {
      const round = (await redis.hGetAll(`room:${roomId}:round:${room.currentRoundId}`)) as any as Record<
        string,
        string
      >;
      const roundEndAt = Number(round.roundEndAt ?? 0);
      currentRound = {
        roundId: room.currentRoundId,
        wordHint: round.wordHint ?? "",
        timeRemaining: Math.max(0, roundEndAt - Date.now()),
      };
    }

    io.to(roomId).emit(SocketEvents.ROOM_UPDATED, {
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

    socket.emit(SocketEvents.JOINED_ROOM, {
      roomId,
      room: { ...room, drawerUserId: room.drawerUserId, currentRound: room.currentRound },
      players,
      currentRound,
    });
  });

  socket.on(SocketEvents.START_GAME, async (roomId) => {
    const room = await getRoom(roomId);
    if (!room) return;
    if (room.status !== "waiting") {
      socket.emit(SocketEvents.ERROR, { message: "Game already started" });
      return;
    }
    // Only owner can start.
    if (room.ownerUserId !== userId) {
      socket.emit(SocketEvents.ERROR, { message: "Only room owner can start" });
      return;
    }

    await updateRoomStatus(roomId, "playing");
    await startRound(io, roomId);
  });

  // Canvas sync: drawer sends batched drawing actions (server re-broadcasts to others).
  socket.on(SocketEvents.DRAW_BATCH, async (payload) => {
    const parsed = drawBatchSchema.safeParse(payload);
    if (!parsed.success) return;

    const { roomId, roundId, actions } = parsed.data;
    const room = await getRoom(roomId);
    if (!room) return;
    if (room.currentRoundId !== roundId) return;
    if (room.status !== "playing") return;

    // Drawer only.
    if (room.drawerUserId !== userId) return;

    // Block drawing until drawer has chosen the word.
    const secret = (await getRedis().hGetAll(roundSecretKey(roomId, roundId))) as any as Record<string, string>;
    if (secret.wordChosen !== "1") return;

    // Lightweight action validation + cap.
    const safeActions: DrawAction[] = actions.slice(0, 500).map((a) => ({
      type: a.type,
      x: typeof a.x === "number" ? a.x : undefined,
      y: typeof a.y === "number" ? a.y : undefined,
      color: a.color,
      lineWidth: typeof a.lineWidth === "number" ? a.lineWidth : undefined,
      mode: a.mode,
      timestamp: typeof a.timestamp === "number" ? a.timestamp : Date.now(),
    }));

    const redis = getRedis();
    // Append to server-side history for reconnect sync.
    const multi = redis.multi();
    for (const act of safeActions) {
      multi.rPush(roomActionsKey(roomId, roundId), JSON.stringify(act));
    }
    await multi.exec();

    // Broadcast to others. Drawer already has local state; but we can still broadcast for simplicity.
    socket.to(roomId).emit(SocketEvents.DRAW_BATCH, {
      roomId,
      roundId,
      actions: safeActions,
    });
  });

  socket.on(SocketEvents.SUBMIT_GUESS, async (payload) => {
    const parsed = submitGuessSchema.safeParse(payload);
    if (!parsed.success) return;

    const { roomId, roundId, word } = parsed.data;
    const room = await getRoom(roomId);
    if (!room) return;
    if (room.currentRoundId !== roundId) return;
    if (room.status !== "playing") return;

    // Drawer can't guess.
    if (room.drawerUserId === userId) return;

    const redis = getRedis();
    const secret = (await redis.hGetAll(roundSecretKey(roomId, roundId))) as any as Record<string, string>;
    if (secret.wordChosen !== "1") return;

    // Ensure guessed dedupe (set-based).
    const keyGuessed = guessedKey(roomId, roundId);
    const already = await redis.sIsMember(keyGuessed, String(userId));
    if (already === 1) return;

    const answer = secret.word ?? "";
    if (!answer) return;

    const correct = computeWordMatch(word, answer);
    if (!correct) {
      // Wrong guess: emit guess_result + also push to chat (as per spec).
      io.to(roomId).emit(SocketEvents.GUESS_RESULT, {
        roomId,
        roundId,
        playerId: userId,
        correct: false,
        points: 0,
        word,
      });
      io.to(roomId).emit(SocketEvents.CHAT_MESSAGE, {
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
    const playerData = (await redis.hGetAll(`room:${roomId}:player:${guesserUserId}`)) as any as Record<string, string>;
    const prevStreak = Number(playerData.streak ?? 0);
    const newStreak = prevStreak + 1;
    const prevBest = Number(playerData.bestStreak ?? 0);
    const newBest = Math.max(prevBest, newStreak);

    const guessedCountBefore = Number(await redis.sCard(keyGuessed));
    const achievements = new Set(parseAchievements(playerData.achievements));
    achievements.add("first_correct"); // first correct ever (idempotent)
    if (guessedCountBefore === 0) achievements.add("first_blood_round");
    if (elapsedMs <= 10000) achievements.add("speed_guess_10s");
    if (newStreak >= 3) achievements.add("hot_streak_3");
    if (newStreak >= 5) achievements.add("hot_streak_5");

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

    io.to(roomId).emit(SocketEvents.GUESS_RESULT, {
      roomId,
      roundId,
      playerId: guesserUserId,
      correct: true,
      points,
    });

    // Early round end: all guessers have guessed.
    const players = await getRoomPlayers(roomId);
    const guessers = players.filter((p) => p.userId !== drawerUserId);
    const guessedCount = Number(await redis.sCard(keyGuessed));
    if (guessers.length > 0 && guessedCount >= guessers.length) {
      await endRound(io, roomId, roundId, "all_guessed");
    }
  });

  socket.on(SocketEvents.SYNC_CANVAS_REQUEST, async (payload) => {
    const parsed = syncCanvasSchema.safeParse(payload);
    if (!parsed.success) return;
    const { roomId, roundId, fromActionIndex } = parsed.data;

    const room = await getRoom(roomId);
    if (!room) return;
    if (room.currentRoundId !== roundId) return;
    if (room.status !== "playing") return;

    const redis = getRedis();
    const actions = (await redis.lRange(roomActionsKey(roomId, roundId), fromActionIndex, -1)) as any;
    const parsedActions = (actions as string[]).map((a) => {
      try {
        return JSON.parse(a);
      } catch {
        return null;
      }
    }).filter(Boolean);

    const secret = (await redis.hGetAll(roundSecretKey(roomId, roundId))) as any as Record<string, string>;
    const roundEndAt = Number(secret.roundEndAt ?? 0);
    const timeRemaining = Math.max(0, roundEndAt - Date.now());

    socket.emit(SocketEvents.SYNC_CANVAS_RESPONSE, {
      roomId,
      roundId,
      fromActionIndex,
      actions: parsedActions,
      timeRemaining,
    });
  });

  // Drawer selects the word option; after that server broadcasts ROUND_START.
  socket.on(SocketEvents.DRAWER_CHOOSE_WORD, async (payload) => {
    const parsed = chooseWordSchema.safeParse(payload);
    if (!parsed.success) return;
    const { roomId, roundId, optionId } = parsed.data;

    const room = await getRoom(roomId);
    if (!room) return;
    if (room.status !== "playing") return;
    if (room.currentRoundId !== roundId) return;
    if (room.drawerUserId !== userId) return;

    await chooseWordAndStartRound(io, roomId, roundId, optionId);
  });

  socket.on(SocketEvents.CHAT_MESSAGE, async (payload) => {
    const parsed = chatSchema.safeParse(payload);
    if (!parsed.success) return;
    const { roomId, content } = parsed.data as any;
    if (typeof roomId !== "string" || roomId.trim().length === 0) return;

    const room = await getRoom(roomId);
    if (!room) return;
    if (room.status === "finished") return;

    io.to(roomId).emit(SocketEvents.CHAT_MESSAGE, {
      type: "chat",
      playerId: userId,
      nickname: nickname ?? `user_${userId}`,
      content,
      correct: true,
    });
  });

  socket.on(SocketEvents.GLOBAL_CHAT_MESSAGE_SEND, async (payload) => {
    const parsed = globalChatSchema.safeParse(payload);
    if (!parsed.success) return;

    const { content } = parsed.data;
    const redis = getRedis();

    // Simple per-user rate limiting using sorted set as sliding window.
    const rateKey = `chat:global:rate:${userId}`;
    const now = Date.now();
    const windowStart = now - GLOBAL_CHAT_RATE_WINDOW_MS;

    try {
      const multi = redis.multi();
      multi.zRemRangeByScore(rateKey, 0, windowStart);
      multi.zCard(rateKey);
      const [, countRaw] = (await multi.exec()) as [any, any];
      const count = typeof countRaw === "number" ? countRaw : Number(countRaw ?? 0);
      if (count >= GLOBAL_CHAT_RATE_MAX_PER_WINDOW) {
        socket.emit(SocketEvents.ERROR, { message: "发送过于频繁，请稍后再试" });
        return;
      }

      await redis
        .multi()
        .zAdd(rateKey, { score: now, value: String(now) })
        .expire(rateKey, Math.ceil(GLOBAL_CHAT_RATE_WINDOW_MS / 1000) * 2)
        .exec();
    } catch {
      // best-effort; on redis error we still allow message
    }

    const msg = {
      userId,
      nickname: nickname ?? `user_${userId}`,
      content,
      createdAt: now,
    };

    try {
      await redis
        .multi()
        .rPush(GLOBAL_CHAT_RECENT_KEY, JSON.stringify(msg))
        .lTrim(GLOBAL_CHAT_RECENT_KEY, -GLOBAL_CHAT_RECENT_LIMIT, -1)
        .exec();
    } catch {
      // ignore persistence failure
    }

    io.emit(SocketEvents.GLOBAL_CHAT_MESSAGE, msg);
  });

  // DM:好友之间私聊
  socket.on(SocketEvents.DM_SEND, async (payload) => {
    const parsed = dmSendSchema.safeParse(payload);
    if (!parsed.success) return;

    const { toUserId, content } = parsed.data;
    if (toUserId === userId) {
      socket.emit(SocketEvents.ERROR, { message: "不能给自己发送私聊" });
      return;
    }

    // Must be accepted friends.
    const okFriend = areUsersFriendsAccepted(userId, toUserId);
    if (!okFriend) {
      socket.emit(SocketEvents.ERROR, { message: "只能向好友发送私聊" });
      return;
    }

    try {
      insertDirectMessage({ fromUserId: userId, toUserId, content });
    } catch {
      // persistence failure should not crash; still try to deliver
    }

    const now = Date.now();
    const fromNickname = nickname ?? `user_${userId}`;
    const msg = {
      fromUserId: userId,
      fromNickname,
      toUserId,
      content,
      createdAt: now,
    };

    try {
      const redis = getRedis();
      const mySockets = (await redis.sMembers(userSocketsKey(userId))) as string[];
      const otherSockets = (await redis.sMembers(userSocketsKey(toUserId))) as string[];
      const unique = new Set<string>([...mySockets, ...otherSockets]);
      for (const sid of unique) {
        io.to(sid).emit(SocketEvents.DM_MESSAGE, msg);
      }
    } catch {
      // ignore delivery issues
    }
  });

  // 邀请好友进房间
  socket.on(SocketEvents.INVITE_TO_ROOM, async (payload) => {
    const parsed = inviteToRoomSchema.safeParse(payload);
    if (!parsed.success) return;

    const { toUserId, roomId } = parsed.data;
    const toUser = getUserById(toUserId);
    if (!toUser) {
      socket.emit(SocketEvents.ERROR, { message: "目标用户不存在" });
      return;
    }

    const room = await getRoom(roomId);
    if (!room) {
      socket.emit(SocketEvents.ERROR, { message: "房间不存在" });
      return;
    }
    if (room.status === "finished") {
      socket.emit(SocketEvents.ERROR, { message: "房间已结束" });
      return;
    }

    // Only room owner / members can invite.
    const canInvite = room.ownerUserId === userId || (await isUserInRoom(roomId, userId));
    if (!canInvite) {
      socket.emit(SocketEvents.ERROR, { message: "你无权邀请该房间" });
      return;
    }

    if (!areUsersFriendsAccepted(userId, toUserId)) {
      socket.emit(SocketEvents.ERROR, { message: "只能邀请好友进房间" });
      return;
    }

    try {
      const redis = getRedis();
      const toSockets = (await redis.sMembers(userSocketsKey(toUserId))) as string[];
      const invite = {
        roomId,
        roomName: room.name,
        fromUserId: userId,
        fromNickname: nickname ?? `user_${userId}`,
        hasPassword: room.hasPassword,
      };

      for (const sid of toSockets) {
        io.to(sid).emit(SocketEvents.ROOM_INVITE, invite);
      }
    } catch {
      // ignore delivery issues
    }
  });

  socket.on("disconnect", async () => {
    // Presence off: decrement active connections; clear online when zero.
    try {
      const redis = getRedis();
      await redis.sRem(userSocketsKey(userId), socket.id);
      const nextCount = Number(await redis.hIncrBy(USER_CONN_COUNT_KEY, String(userId), -1));
      if (nextCount <= 0) {
        await redis
          .multi()
          .hDel(USER_CONN_COUNT_KEY, String(userId))
          .sRem(ONLINE_USERS_KEY, String(userId))
          .exec();
      }
    } catch {
      // no-op
    }
  });
}

