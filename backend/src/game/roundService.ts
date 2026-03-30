import { Server, Socket } from "socket.io";
import { getRedis } from "../lib/redisClient";
import { getRoom, getRoomPlayers, getRoomPlayerCount, setDrawer, updateRoomStatus } from "../store/roomStore";
import { getWordPool, getWordHint } from "./wordBank";
import { SocketEvents } from "../types/socketEvents";
import { applyRatingDeltas } from "../db/usersRepo";

const activeRoundTimers = new Map<string, NodeJS.Timeout>();
const activePickWordTimers = new Map<string, NodeJS.Timeout>();

function roundActionsKey(roomId: string, roundId: string) {
  return `room:${roomId}:round:${roundId}:actions`;
}
function roundSecretKey(roomId: string, roundId: string) {
  return `room:${roomId}:round:${roundId}`;
}
function guessedKey(roomId: string, roundId: string) {
  return `room:${roomId}:round:${roundId}:guessed`;
}
function usedWordsKey(roomId: string) {
  return `room:${roomId}:used_words`;
}

async function emitToUserInRoom(
  io: Server,
  roomId: string,
  userId: number,
  event: string,
  payload: any
) {
  // Avoid relying on Redis-stored socketId; use current socket connections instead.
  const sockets = await io.in(roomId).fetchSockets();
  for (const s of sockets) {
    const uid = (s.data as any)?.userId;
    if (uid === userId) {
      s.emit(event, payload);
    }
  }
}

export async function startRound(io: Server, roomId: string) {
  const room = await getRoom(roomId);
  if (!room) return;
  const players = await getRoomPlayers(roomId);
  if (players.length < 2) return;

  // Round number is 1-based for UI.
  const nextRoundNumber = room.currentRound + 1;
  const roundId = `r${nextRoundNumber}`;

  const drawerIndex = (nextRoundNumber - 1) % players.length;
  const drawer = players[drawerIndex];
  if (!drawer) return;

  const redis = getRedis();

  const now = Date.now();
  const timeLimitSec = 90;
  const pickWordTimeoutSec = 12;

  // Cancel any pending "end round" timer for this room.
  const existingRound = activeRoundTimers.get(roomId);
  if (existingRound) clearTimeout(existingRound);

  // Ensure "every round has different options": exclude words used in this room until pool exhausted.
  const allPool = getWordPool(room.difficulty);
  const usedWords = new Set((await redis.sMembers(usedWordsKey(roomId))) as any as string[]);

  let available = allPool.filter((w) => !usedWords.has(w.word));
  if (available.length < 5) {
    // Pool exhausted (or nearly exhausted) -> reset cycle and reuse from full pool.
    await redis.del(usedWordsKey(roomId));
    available = allPool;
  }

  // Shuffle and choose top 5.
  for (let i = available.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [available[i], available[j]] = [available[j], available[i]];
  }
  const picked = available.slice(0, Math.min(5, available.length));

  const candidates = picked.map((w, idx) => ({
    optionId: `o${idx}`,
    word: w.word,
    hint: getWordHint(w.word),
    category: w.category,
  }));

  // Persist pending round meta (word not chosen yet).
  const roundMetaKey = roundSecretKey(roomId, roundId);
  await redis
    .multi()
    .hSet(roundMetaKey, {
      roundId,
      drawerUserId: String(drawer.userId),
      wordChosen: "0",
      candidates: JSON.stringify(candidates),
      word: "",
      wordHint: "",
      roundStartAt: "",
      roundEndAt: "",
      timeLimitSec: String(timeLimitSec),
    })
    .hSet(`room:${roomId}`, {
      currentRound: String(nextRoundNumber),
      currentRoundId: roundId,
      drawerUserId: String(drawer.userId),
    })
    .del(guessedKey(roomId, roundId))
    .del(roundActionsKey(roomId, roundId))
    .rPush(roundActionsKey(roomId, roundId), JSON.stringify({ type: "clear", timestamp: now }))
    .exec();

  // Reset per-round guessed flags (only when the word is chosen, but resetting early is fine for MVP).
  const reset = redis.multi();
  for (const p of players) reset.hSet(`room:${roomId}:player:${p.userId}`, { hasGuessed: "0" });
  await reset.exec();

  await setDrawer(roomId, drawer.userId);
  await updateRoomStatus(roomId, "playing");

  await emitToUserInRoom(io, roomId, drawer.userId, SocketEvents.DRAWER_WORD_OPTIONS, {
    roomId,
    roundId,
    pickWordTimeoutSec,
    options: candidates.map((c) => ({
      optionId: c.optionId,
      word: c.word,
      hint: c.hint,
      category: c.category,
    })),
  });

  // Auto-pick on timeout (use the first option).
  const pickTimer = setTimeout(async () => {
    try {
      await chooseWordAndStartRound(io, roomId, roundId, candidates[0]?.optionId ?? "o0");
    } catch {
      // ignore
    }
  }, pickWordTimeoutSec * 1000);
  activePickWordTimers.set(roomId, pickTimer);
}

export async function chooseWordAndStartRound(
  io: Server,
  roomId: string,
  roundId: string,
  optionId: string
) {
  const room = await getRoom(roomId);
  if (!room) return;

  const redis = getRedis();
  const secret = (await redis.hGetAll(roundSecretKey(roomId, roundId))) as any as Record<string, string>;
  if (!secret || secret.wordChosen === "1") return;

  const drawerUserId = Number(secret.drawerUserId ?? 0);
  const candidatesRaw = secret.candidates ?? "[]";
  let candidates: Array<{ optionId: string; word: string; hint: string; category: string }> = [];
  try {
    candidates = JSON.parse(candidatesRaw);
  } catch {
    candidates = [];
  }
  const chosen = candidates.find((c) => c.optionId === optionId) ?? candidates[0];
  if (!chosen) return;

  const timeLimitSec = Number(secret.timeLimitSec ?? 90);
  const now = Date.now();
  const roundEndAt = now + timeLimitSec * 1000;

  // Clear previous pick timer if any.
  const pickTimer = activePickWordTimers.get(roomId);
  if (pickTimer) clearTimeout(pickTimer);
  activePickWordTimers.delete(roomId);

  // Persist final round meta.
  await redis
    .multi()
    .hSet(roundSecretKey(roomId, roundId), {
      wordChosen: "1",
      word: chosen.word,
      wordHint: chosen.hint,
      roundStartAt: String(now),
      roundEndAt: String(roundEndAt),
    })
    .sAdd(usedWordsKey(roomId), chosen.word)
    .exec();

  // Reset guessed flags to ensure per-round dedupe state is clean.
  const players = await getRoomPlayers(roomId);
  const reset = redis.multi();
  for (const p of players) reset.hSet(`room:${roomId}:player:${p.userId}`, { hasGuessed: "0" });
  reset.del(guessedKey(roomId, roundId));
  await reset.exec();

  // Get drawer info for UI.
  const drawer = players.find((p) => p.userId === drawerUserId);
  if (!drawer) return;

  // Broadcast hint to all.
  io.to(roomId).emit(SocketEvents.ROUND_START, {
    roomId,
    roundId,
    drawerUserId: drawer.userId,
    drawerName: drawer.nickname,
    round: room.currentRound,
    totalRounds: room.totalRounds,
    wordHint: chosen.hint,
    timeLimit: timeLimitSec,
  });

  await emitToUserInRoom(io, roomId, drawerUserId, SocketEvents.DRAWER_WORD, {
    roomId,
    roundId,
    word: chosen.word,
  });

  // Start end-round timer.
  const timer = setTimeout(() => endRound(io, roomId, roundId, "timeout"), timeLimitSec * 1000);
  activeRoundTimers.set(roomId, timer);
}

export async function endRound(
  io: Server,
  roomId: string,
  roundId: string,
  reason: "timeout" | "all_guessed"
) {
  const timer = activeRoundTimers.get(roomId);
  if (timer) clearTimeout(timer);
  activeRoundTimers.delete(roomId);

  const room = await getRoom(roomId);
  if (!room) return;
  const currentRoundId = room.currentRoundId;
  if (!currentRoundId || currentRoundId !== roundId) {
    // Stale timer / early end already advanced state.
    return;
  }

  const redis = getRedis();
  const secret = (await redis.hGetAll(roundSecretKey(roomId, roundId))) as any as Record<string, string>;
  if (!secret || secret.wordChosen !== "1") return;
  const word = secret.word ?? "";

  const players = await getRoomPlayers(roomId);
  const guessedMembers = new Set((await redis.sMembers(guessedKey(roomId, roundId))) as any as string[]);

  // Drawer achievement: everyone guessed correctly before timeout.
  if (reason === "all_guessed" && room.drawerUserId != null) {
    const drawerKey = `room:${roomId}:player:${room.drawerUserId}`;
    const drawerRaw = (await redis.hGetAll(drawerKey)) as any as Record<string, string>;
    let arr: string[] = [];
    try {
      const parsed = JSON.parse(drawerRaw.achievements ?? "[]");
      if (Array.isArray(parsed)) arr = parsed.filter((x) => typeof x === "string");
    } catch {
      arr = [];
    }
    if (!arr.includes("perfect_drawer")) {
      arr.push("perfect_drawer");
      await redis.hSet(drawerKey, { achievements: JSON.stringify(arr) });
    }
  }

  // Streak reset policy: players who didn't guess this round lose current streak.
  // Drawer streak is unaffected.
  const resetStreakMulti = redis.multi();
  for (const p of players) {
    if (p.userId === room.drawerUserId) continue;
    if (!guessedMembers.has(String(p.userId))) {
      resetStreakMulti.hSet(`room:${roomId}:player:${p.userId}`, { streak: "0" });
    }
  }
  await resetStreakMulti.exec();

  // Reload players after possible streak resets.
  const finalPlayers = await getRoomPlayers(roomId);
  // Sort players by score for winner calculation.
  const sorted = [...finalPlayers].sort((a, b) => b.score - a.score);
  const winner = sorted[0]?.userId ?? null;

  io.to(roomId).emit(SocketEvents.ROUND_END, {
    roomId,
    roundId,
    word,
    scores: sorted.map((p) => ({
      userId: p.userId,
      nickname: p.nickname,
      score: p.score,
      streak: p.streak,
      bestStreak: p.bestStreak,
      achievements: p.achievements,
    })),
    winnerUserId: winner,
    reason,
  });

  const finished = room.currentRound >= room.totalRounds;
  if (finished) {
    await updateRoomStatus(roomId, "finished");

    // Ranked rating update (>=0). Uses final game scores to assign deltas.
    // Simple placement-based system: higher score => higher delta, sum of deltas ~= 0.
    const N = sorted.length;
    const K = 20; // tuning knob
    const deltas: Array<{ userId: number; delta: number }> = [];
    if (N >= 2) {
      // Handle ties by score: tie group gets average delta of their rank range.
      let i = 0;
      while (i < N) {
        let j = i + 1;
        while (j < N && sorted[j].score === sorted[i].score) j++;

        // rank i..j-1, rank 0 is best
        const avgRank = (i + (j - 1)) / 2;
        const centered = ((N - 1) / 2) - avgRank; // top positive
        const delta = Math.round((centered / Math.max(1, (N - 1) / 2)) * K);
        for (let k = i; k < j; k++) deltas.push({ userId: sorted[k].userId, delta });
        i = j;
      }
    }
    const ratingChanges = deltas.length > 0 ? applyRatingDeltas(deltas) : [];

    // Game over: broadcast winner + final scores.
    io.to(roomId).emit(SocketEvents.GAME_OVER, {
      roomId,
      winnerUserId: winner,
      finalScores: sorted.map((p) => ({
        userId: p.userId,
        nickname: p.nickname,
        score: p.score,
        streak: p.streak,
        bestStreak: p.bestStreak,
        achievements: p.achievements,
      })),
      ratingChanges,
    });
    return;
  }

  // Next round after a short pause.
  const nextTimer = setTimeout(() => startRound(io, roomId), 3000);
  activeRoundTimers.set(roomId, nextTimer);
}

