import { useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { createSocket } from "../lib/socket";
import { listFriends } from "../lib/api";
import { useAuthStore } from "../store/useAuthStore";
import { SocketEvents, type DrawAction } from "../lib/socketEvents";
import { CanvasBoard } from "./CanvasBoard";

type Player = {
  userId: number;
  nickname: string;
  score: number;
  streak: number;
  bestStreak: number;
  achievements: string[];
  socketId: string | null;
};

type Room = {
  id: string;
  name: string;
  maxPlayers: number;
  status: "waiting" | "playing" | "finished";
  currentRound: number;
  totalRounds: number;
  difficulty: "easy" | "medium" | "hard";
  ownerUserId: number;
  createdAt: number;
  drawerUserId: number | null;
  currentRoundId: string | null;
};

type RoundState = {
  roundId: string;
  wordHint: string;
  timeLimit: number; // seconds
  timeRemainingMs: number;
  drawerUserId: number;
  drawerName: string;
  roundNumber: number;
};

type GameRoomProps = {
  roomId: string;
  roomPassword?: string;
};

export function GameRoom({ roomId, roomPassword }: GameRoomProps) {
  const { token, user } = useAuthStore();
  const userId = user?.userId ?? null;
  const [socket, setSocket] = useState<Socket | null>(null);

  const [room, setRoom] = useState<Room | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);

  const [phase, setPhase] = useState<
    "waiting" | "selecting_word" | "playing" | "round_end" | "game_over"
  >("waiting");
  const [round, setRound] = useState<RoundState | null>(null);
  const [revealedWord, setRevealedWord] = useState<string | null>(null);
  const [winnerUserId, setWinnerUserId] = useState<number | null>(null);

  const [guessText, setGuessText] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const [drawActions, setDrawActions] = useState<DrawAction[]>([]);
  const [canvasResetKey, setCanvasResetKey] = useState(1);

  const [pendingRoundId, setPendingRoundId] = useState<string | null>(null);
  const [wordOptions, setWordOptions] = useState<
    Array<{ optionId: string; word: string; hint: string; category: string }>
  >([]);
  const [drawerWord, setDrawerWord] = useState<string | null>(null);
  const [wordChosen, setWordChosen] = useState(false);

  const [chatMessages, setChatMessages] = useState<
    Array<{ type: "chat" | "guess"; playerId: number; nickname: string; content: string; correct?: boolean }>
  >([]);
  const [chatText, setChatText] = useState("");

  const [friendsForInvite, setFriendsForInvite] = useState<Array<{ userId: number; username: string; online: boolean }>>(
    []
  );
  const [friendsForInviteLoading, setFriendsForInviteLoading] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const [toolMode, setToolMode] = useState<"draw" | "erase" | "bucket">("draw");
  const [brushColor, setBrushColor] = useState("#0ea5e9");
  const [brushPx, setBrushPx] = useState(4);
  const [eraserPx, setEraserPx] = useState(10);

  const countdownTimerRef = useRef<number | null>(null);
  const roundIdRef = useRef<string | null>(null);
  const isDrawerRef = useRef<boolean>(false);
  const drawerUserIdRef = useRef<number | null>(null);

  const isDrawer = useMemo(() => {
    if (!round || userId == null) return false;
    return round.drawerUserId === userId;
  }, [round, userId]);

  useEffect(() => {
    roundIdRef.current = round?.roundId ?? null;
    isDrawerRef.current = isDrawer;
  }, [round?.roundId, isDrawer]);

  useEffect(() => {
    drawerUserIdRef.current = room?.drawerUserId ?? null;
  }, [room?.drawerUserId]);

  function clearCountdown() {
    if (countdownTimerRef.current != null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }

  useEffect(() => {
    if (!token) return;
    const s = createSocket(token);
    setSocket(s);

    s.on("connect_error", (err) => {
      setMessage(`连接失败: ${String(err?.message ?? err)}`);
    });

    s.on("connect", () => {
      s.emit(SocketEvents.JOIN_ROOM, { roomId, password: roomPassword });
    });

    s.on(SocketEvents.JOINED_ROOM, (payload: any) => {
      const joinedRoom = payload?.room as Room | undefined;
      if (joinedRoom) {
        setRoom(joinedRoom);
      }
      if (Array.isArray(payload?.players)) {
        setPlayers(payload.players as Player[]);
      }
      if (payload?.currentRound) {
        // Reconnect UX: we have hint+timeRemaining, but need canvas sync.
        const cr = payload.currentRound as { roundId: string; wordHint: string; timeRemaining: number };
        setPendingRoundId(cr.roundId);
        setDrawerWord(null);
        setWordOptions([]);
        setWordChosen(false);
        setRevealedWord(null);
        setWinnerUserId(null);

        const timeRemainingMs = typeof cr.timeRemaining === "number" ? cr.timeRemaining : 0;
        const hasWordHint = typeof cr.wordHint === "string" && cr.wordHint.trim().length > 0;
        const isDrawerNow =
          joinedRoom?.drawerUserId != null && userId != null && joinedRoom.drawerUserId === userId;

        if (timeRemainingMs > 0 && hasWordHint) {
          setPhase("playing");
          setRound({
            roundId: cr.roundId,
            wordHint: cr.wordHint,
            timeLimit: Math.ceil(timeRemainingMs / 1000) || 90,
            timeRemainingMs,
            drawerUserId: joinedRoom?.drawerUserId ?? -1,
            drawerName: "",
            roundNumber: joinedRoom?.currentRound ?? 1,
          });
          setCanvasResetKey((k) => k + 1);
          setDrawActions([]);
          s.emit(SocketEvents.SYNC_CANVAS_REQUEST, { roomId, roundId: cr.roundId, fromActionIndex: 0 });
        } else {
          // Waiting for drawer to choose word.
          setPhase(isDrawerNow ? "selecting_word" : "waiting");
          setRound(null);
          setDrawActions([]);
          setCanvasResetKey((k) => k + 1);
        }
      }
    });

    s.on(SocketEvents.ROOM_UPDATED, (payload: any) => {
      if (payload?.room) setRoom(payload.room as Room);
      if (Array.isArray(payload?.players)) setPlayers(payload.players as Player[]);
    });

    s.on(SocketEvents.DRAWER_WORD_OPTIONS, (payload: any) => {
      if (payload?.roomId && roomId && payload.roomId !== roomId) return;
      const rid = payload?.roundId ? String(payload.roundId) : null;
      if (!rid) return;

      setPendingRoundId(rid);
      setWordOptions(
        Array.isArray(payload?.options)
          ? (payload.options as any[]).map((o) => ({
              optionId: String(o.optionId),
              word: String(o.word ?? ""),
              hint: String(o.hint ?? ""),
              category: String(o.category ?? ""),
            }))
          : []
      );
      setDrawerWord(null);
      setWordChosen(false);
      setRevealedWord(null);
      setWinnerUserId(null);
      // This event is sent only to the drawer socket, so switch to selecting UI unconditionally.
      setPhase("selecting_word");
      setDrawActions([]);
    });

    s.on(SocketEvents.DRAWER_WORD, (payload: any) => {
      if (payload?.roomId && roomId && payload.roomId !== roomId) return;
      const chosenWord = payload?.word ? String(payload.word) : null;
      if (!chosenWord) return;
      setDrawerWord(chosenWord);
      setWordChosen(true);
    });

    s.on(SocketEvents.ROUND_START, (payload: any) => {
      const nextRoundId = String(payload.roundId);
      setPendingRoundId(nextRoundId);
      setWordOptions([]);
      setDrawerWord(null);
      setWordChosen(true);
      roundIdRef.current = nextRoundId;
      isDrawerRef.current =
        userId != null && Number(payload.drawerUserId ?? -1) === userId;
      setPhase("playing");
      setRevealedWord(null);
      setWinnerUserId(null);
      clearCountdown();

      const timeLimit = Number(payload.timeLimit ?? 90);
      const roundStartAt = Date.now();
      const roundEndAt = roundStartAt + timeLimit * 1000;

      setRound({
        roundId: nextRoundId,
        drawerUserId: Number(payload.drawerUserId),
        drawerName: String(payload.drawerName ?? ""),
        wordHint: String(payload.wordHint ?? ""),
        timeLimit,
        timeRemainingMs: timeLimit * 1000,
        roundNumber: Number(payload.round ?? 1),
      });
      setCanvasResetKey((k) => k + 1);
      setDrawActions([]);
      setDrawActions([]);

      setChatMessages([]);

      // Non-drawer should sync from server action history.
      // Use refs to avoid stale closure for isDrawer.
      const willBeDrawerUserId = Number(payload.drawerUserId);
      const willBeDrawer = userId != null && willBeDrawerUserId === userId;
      if (!willBeDrawer) {
        s.emit(SocketEvents.SYNC_CANVAS_REQUEST, { roomId, roundId: nextRoundId, fromActionIndex: 0 });
      }

      countdownTimerRef.current = window.setInterval(() => {
        const remaining = Math.max(0, roundEndAt - Date.now());
        setRound((r) => (r ? { ...r, timeRemainingMs: remaining } : r));
        if (remaining <= 0) {
          clearCountdown();
        }
      }, 200);
    });

    s.on(SocketEvents.DRAW_BATCH, (payload: any) => {
      const curRoundId = roundIdRef.current;
      if (!curRoundId) return;
      if (payload?.roundId !== curRoundId) return;
      if (isDrawerRef.current) return;
      const actions = payload?.actions as DrawAction[] | undefined;
      if (!Array.isArray(actions) || actions.length === 0) return;
      // Append so CanvasBoard can replay the whole drawing history.
      setDrawActions((prev) => [...prev, ...actions]);
    });

    s.on(SocketEvents.SYNC_CANVAS_RESPONSE, (payload: any) => {
      const curRoundId = roundIdRef.current;
      if (!curRoundId) return;
      if (payload?.roundId !== curRoundId) return;
      const actions = payload?.actions as DrawAction[] | undefined;
      if (!Array.isArray(actions)) return;
      const fromActionIndex = Number(payload?.fromActionIndex ?? 0);
      if (fromActionIndex === 0) setDrawActions(actions);
      else setDrawActions((prev) => [...prev, ...actions]);
      const remaining = Number(payload?.timeRemaining ?? 0);
      setRound((r) => (r ? { ...r, timeRemainingMs: remaining } : r));
    });

    s.on(SocketEvents.GUESS_RESULT, (payload: any) => {
      if (!payload?.correct) {
        setMessage(`猜错了: ${String(payload?.word ?? "")}`);
        return;
      }
      setMessage(`猜对了！+${Number(payload.points ?? 0)} 分`);
      const guesser = Number(payload.playerId);
      const points = Number(payload.points ?? 0);
      setPlayers((prev) =>
        prev.map((p) => {
          if (p.userId === guesser) return { ...p, score: p.score + points };
          if (round?.drawerUserId != null && p.userId === round.drawerUserId) {
            return { ...p, score: p.score + Math.floor(points / 2) };
          }
          return p;
        })
      );
    });

    s.on(SocketEvents.ROUND_END, (payload: any) => {
      setPhase("round_end");
      setWordOptions([]);
      setDrawerWord(null);
      setWordChosen(false);
      clearCountdown();
      setRevealedWord(String(payload.word ?? ""));
      setMessage(null);

      if (Array.isArray(payload?.scores)) {
        const nextPlayers = (payload.scores as any[]).map((s) => ({
          userId: Number(s.userId),
          nickname: String(s.nickname ?? `user_${s.userId}`),
          score: Number(s.score ?? 0),
          streak: Number(s.streak ?? 0),
          bestStreak: Number(s.bestStreak ?? 0),
          achievements: Array.isArray(s.achievements) ? s.achievements.map((x: any) => String(x)) : [],
          socketId: null,
        }));
        setPlayers(nextPlayers);
      }
    });

    s.on(SocketEvents.GAME_OVER, (payload: any) => {
      setPhase("game_over");
      setWordOptions([]);
      setDrawerWord(null);
      setWordChosen(false);
      clearCountdown();
      setWinnerUserId(payload.winnerUserId != null ? Number(payload.winnerUserId) : null);
      setMessage(null);
      if (Array.isArray(payload?.finalScores)) {
        const nextPlayers = (payload.finalScores as any[]).map((s) => ({
          userId: Number(s.userId),
          nickname: String(s.nickname ?? `user_${s.userId}`),
          score: Number(s.score ?? 0),
          streak: Number(s.streak ?? 0),
          bestStreak: Number(s.bestStreak ?? 0),
          achievements: Array.isArray(s.achievements) ? s.achievements.map((x: any) => String(x)) : [],
          socketId: null,
        }));
        setPlayers(nextPlayers);
      }
    });

    s.on(SocketEvents.CHAT_MESSAGE, (payload: any) => {
      if (!payload) return;
      if (payload.roomId && roomId && payload.roomId !== roomId) return;
      const type = payload.type as "chat" | "guess";
      const nickname = String(payload.nickname ?? `user_${payload.playerId}`);
      const content = String(payload.content ?? "");
      if (!type || !content) return;
      setChatMessages((prev) => [
        ...prev,
        { type, playerId: Number(payload.playerId), nickname, content, correct: payload.correct },
      ]);
    });

    s.on(SocketEvents.ERROR, (payload: any) => {
      setMessage(String(payload?.message ?? "Unknown error"));
    });

    return () => {
      clearCountdown();
      s.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, roomId]);

  const ownerCanStart = useMemo(() => {
    if (!room || userId == null) return false;
    return room.ownerUserId === userId && room.status === "waiting";
  }, [room, userId]);

  const brushLineWidthNorm = useMemo(() => {
    // CanvasBoard interprets lineWidth as a relative factor of min(canvasW, canvasH).
    // Approximating with 520px base keeps UI stable across common viewport sizes.
    const activePx = toolMode === "erase" ? eraserPx : brushPx;
    const norm = activePx / 520;
    return Math.min(0.03, Math.max(0.002, norm));
  }, [brushPx, eraserPx, toolMode]);

  useEffect(() => {
    // Ensure guess is disabled when drawer/round changes.
    setGuessText("");
  }, [round?.roundId]);

  function submitGuess() {
    if (!socket || !room || !round) return;
    if (phase !== "playing") return;
    if (isDrawer) return;
    const word = guessText.trim();
    if (!word) return;
    socket.emit(SocketEvents.SUBMIT_GUESS, { roomId: room.id, roundId: round.roundId, word });
    setGuessText("");
  }

  function submitChat() {
    if (!socket || !room) return;
    const content = chatText.trim();
    if (!content) return;
    socket.emit(SocketEvents.CHAT_MESSAGE, { roomId: room.id, content });
    setChatText("");
  }

  async function openInviteModal() {
    if (!token || !room) return;
    setInviteOpen(true);
    setFriendsForInviteLoading(true);
    try {
      const d = await listFriends(token);
      setFriendsForInvite(d.friends ?? []);
    } finally {
      setFriendsForInviteLoading(false);
    }
  }

  function sendInvite(targetUserId: number) {
    if (!socket || !room) return;
    socket.emit(SocketEvents.INVITE_TO_ROOM, { toUserId: targetUserId, roomId: room.id });
    setInviteOpen(false);
  }

  function requestStartGame() {
    if (!socket || !room) return;
    socket.emit(SocketEvents.START_GAME, room.id);
    setMessage("开始中...");
  }

  function clearAllCanvas() {
    if (!socket || !room || !round) return;
    if (!isDrawer || phase !== "playing") return;
    socket.emit(SocketEvents.DRAW_BATCH, {
      roomId: room.id,
      roundId: round.roundId,
      actions: [{ type: "clear", timestamp: Date.now(), mode: "draw" }],
    });
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <div className="max-w-6xl mx-auto p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm text-neutral-400">房间</div>
            <div className="text-lg font-semibold">{room?.name ?? roomId}</div>
            <div className="text-sm text-neutral-400">
              玩家 {players.length}/{room?.maxPlayers ?? "?"} | 回合{" "}
              {round?.roundNumber ?? room?.currentRound ?? 0}/{room?.totalRounds ?? "?"}
            </div>
          </div>
          <div className="text-right">
            {ownerCanStart ? (
              <button
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white"
                onClick={requestStartGame}
              >
                开始游戏
              </button>
            ) : null}
            {phase === "game_over" && winnerUserId != null ? (
              <div className="mt-2 text-sm text-neutral-300">
                胜者: {players.find((p) => p.userId === winnerUserId)?.nickname ?? `user_${winnerUserId}`}
              </div>
            ) : null}
          </div>
        </div>

        {message ? <div className="mt-3 p-2 rounded-lg bg-white/5 border border-white/10 text-sm">{message}</div> : null}

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2">
            <CanvasBoard
              resetKey={canvasResetKey}
              isDrawer={phase === "playing" && isDrawer}
              incomingActions={drawActions}
              onDrawBatch={(actions) => {
                if (!socket || !room || !round) return;
                socket.emit(SocketEvents.DRAW_BATCH, { roomId: room.id, roundId: round.roundId, actions });
              }}
              color={brushColor}
              lineWidthNorm={brushLineWidthNorm}
              toolMode={toolMode}
            />
          </div>

          <div className="rounded-xl border border-white/10 bg-white/0 p-3">
            {phase === "selecting_word" ? (
              <>
                <div className="text-sm text-neutral-400">选择词</div>
                <div className="mt-1 font-mono text-base text-neutral-200">
                  从候选词中选择你要画的词
                </div>
                <div className="mt-3 space-y-2">
                  {wordOptions.length === 0 ? (
                    <div className="text-sm text-neutral-500">候选词加载中...</div>
                  ) : (
                    wordOptions.map((opt) => (
                      <button
                        key={opt.optionId}
                        className="w-full text-left rounded-lg px-3 py-2 border border-white/10 bg-white/0 hover:bg-white/5"
                        onClick={() => {
                          if (!socket || !room || !pendingRoundId) return;
                          socket.emit(SocketEvents.DRAWER_CHOOSE_WORD, {
                            roomId: room.id,
                            roundId: pendingRoundId,
                            optionId: opt.optionId,
                          });
                          setMessage("已选择词，等待开始...");
                          setWordOptions([]);
                          setWordChosen(true);
                          setPhase("waiting");
                        }}
                      >
                        <div className="font-semibold">{opt.word}</div>
                        <div className="text-xs text-neutral-500">{opt.category} | 提示: {opt.hint}</div>
                      </button>
                    ))
                  )}
                </div>
              </>
            ) : phase === "playing" ? (
              <>
                <div className="text-sm text-neutral-400">{isDrawer ? "你要画的词" : "提示"}</div>
                {isDrawer ? (
                  <div className="mt-1 font-mono text-xl">
                    {drawerWord ?? "(等待服务器发放词)"}{" "}
                  </div>
                ) : (
                  <div className="mt-1 font-mono text-xl">{round?.wordHint ?? ""}</div>
                )}
              </>
            ) : revealedWord ? (
              <>
                <div className="text-sm text-neutral-400">答案</div>
                <div className="mt-1 font-mono text-xl">{revealedWord}</div>
              </>
            ) : (
              <>
                <div className="text-sm text-neutral-400">提示</div>
                <div className="mt-1 font-mono text-xl">
                  {phase === "waiting" && pendingRoundId
                    ? wordChosen
                      ? "等待回合开始..."
                      : "等待画家选择词..."
                    : "等待回合开始"}
                </div>
              </>
            )}

            <div className="mt-4 flex items-center justify-between">
              <div className="text-sm text-neutral-400">倒计时</div>
              <div className="font-semibold">
                {phase === "playing" ? Math.ceil((round?.timeRemainingMs ?? 0) / 1000) : 0}s
              </div>
            </div>

            {phase === "playing" && isDrawer ? (
              <div className="mt-4 rounded-lg border border-white/10 bg-white/0 p-3 space-y-3">
                <div>
                  <div className="text-sm text-neutral-400">画笔颜色</div>
                  <div className="mt-2 flex items-center gap-3">
                    <input
                      type="color"
                      value={brushColor}
                      onChange={(e) => setBrushColor(e.target.value)}
                      className="w-10 h-10 p-0 border border-white/10 rounded"
                      aria-label="brush color"
                    />
                    <div className="text-xs text-neutral-500 font-mono">{brushColor}</div>
                  </div>
                </div>

                <div>
                  <div className="text-sm text-neutral-400">
                    {toolMode === "erase" ? "橡皮擦大小" : "画笔粗细"}
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <input
                      type="range"
                      min={2}
                      max={toolMode === "erase" ? 36 : 20}
                      value={toolMode === "erase" ? eraserPx : brushPx}
                      onChange={(e) =>
                        toolMode === "erase"
                          ? setEraserPx(Number(e.target.value))
                          : setBrushPx(Number(e.target.value))
                      }
                      className="w-full"
                    />
                    <div className="text-sm font-semibold tabular-nums">
                      {toolMode === "erase" ? eraserPx : brushPx}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="text-sm text-neutral-400">工具</div>
                  <div className="mt-2 flex gap-2">
                    <button
                      className={`px-3 py-2 rounded-lg border text-sm ${
                        toolMode === "draw"
                          ? "bg-blue-600/90 border-blue-500/60 text-white"
                          : "bg-white/0 border-white/10 text-neutral-100"
                      }`}
                      onClick={() => setToolMode("draw")}
                    >
                      画笔
                    </button>
                    <button
                      className={`px-3 py-2 rounded-lg border text-sm ${
                        toolMode === "erase"
                          ? "bg-rose-600/90 border-rose-500/60 text-white"
                          : "bg-white/0 border-white/10 text-neutral-100"
                      }`}
                      onClick={() => setToolMode("erase")}
                    >
                      橡皮擦
                    </button>
                    <button
                      className={`px-3 py-2 rounded-lg border text-sm ${
                        toolMode === "bucket"
                          ? "bg-amber-600/90 border-amber-500/60 text-white"
                          : "bg-white/0 border-white/10 text-neutral-100"
                      }`}
                      onClick={() => setToolMode("bucket")}
                    >
                      油漆桶
                    </button>
                    <button
                      className="px-3 py-2 rounded-lg border text-sm bg-white/0 border-white/10 text-neutral-100 hover:bg-white/10"
                      onClick={clearAllCanvas}
                    >
                      清屏
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="mt-4">
              <div className="text-sm text-neutral-400">猜词</div>
              <div className="mt-2 flex gap-2">
                <input
                  className="flex-1 px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
                  value={guessText}
                  onChange={(e) => setGuessText(e.target.value)}
                  placeholder={isDrawer ? "你是画家，不能猜" : "输入你的猜测..."}
                  disabled={isDrawer || phase !== "playing"}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitGuess();
                  }}
                />
                <button
                  className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                  onClick={submitGuess}
                  disabled={isDrawer || phase !== "playing" || guessText.trim().length === 0}
                >
                  发送
                </button>
              </div>
            </div>

            <div className="mt-4 border-t border-white/10 pt-3">
              <div className="text-sm text-neutral-400">玩家列表</div>
              <div className="mt-2 space-y-2">
                {players
                  .slice()
                  .sort((a, b) => b.score - a.score)
                  .map((p) => {
                    const mine = userId != null && p.userId === userId;
                    const isDrawerRow = round?.drawerUserId != null && p.userId === round.drawerUserId;
                    return (
                      <div
                        key={p.userId}
                        className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 border ${
                          mine
                            ? "border-blue-500/40 bg-blue-500/10"
                            : isDrawerRow
                              ? "border-sky-500/40 bg-sky-500/10"
                              : "border-white/10 bg-white/0"
                        }`}
                      >
                        <div className="text-sm min-w-0">
                          <div className="truncate">
                            {p.nickname}
                            {mine ? "（你）" : ""}
                            {isDrawerRow && !mine ? "（画家）" : ""}
                          </div>
                          <div className="text-xs text-neutral-500">
                            连胜 {p.streak ?? 0} | 最佳 {p.bestStreak ?? 0}
                          </div>
                          {Array.isArray(p.achievements) && p.achievements.length > 0 ? (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {p.achievements.slice(0, 3).map((a) => (
                                <span
                                  key={`${p.userId}-${a}`}
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 border border-white/10"
                                  title={a}
                                >
                                  {a}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                        <div className="font-semibold tabular-nums">{p.score}</div>
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm text-neutral-400">邀请好友进房间</div>
                <button
                  type="button"
                  className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-sm disabled:opacity-50"
                  onClick={openInviteModal}
                  disabled={!socket || room?.status === "finished"}
                >
                  邀请
                </button>
              </div>
            </div>

            <div className="mt-4 border-t border-white/10 pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm text-neutral-400">聊天</div>
                <div className="text-xs text-neutral-500">{phase === "playing" ? "可发言" : "回合结束"}</div>
              </div>
              <div className="mt-2 h-36 overflow-auto rounded-lg border border-white/10 bg-white/0 p-2 space-y-1">
                {chatMessages.length === 0 ? (
                  <div className="text-xs text-neutral-500">暂无消息</div>
                ) : (
                  chatMessages.map((m, idx) => (
                    <div key={`${m.playerId}-${idx}`} className="text-xs text-neutral-200">
                      <span className="text-neutral-300">{m.nickname}</span>
                      <span className="text-neutral-500">: </span>
                      <span className={m.type === "guess" ? "text-amber-300" : ""}>{m.content}</span>
                    </div>
                  ))
                )}
              </div>

              <div className="mt-2 flex gap-2">
                <input
                  className="flex-1 px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none text-sm"
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="输入消息..."
                  disabled={!socket || phase !== "playing"}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitChat();
                  }}
                />
                <button
                  className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-sm disabled:opacity-50"
                  onClick={submitChat}
                  disabled={!socket || phase !== "playing" || chatText.trim().length === 0}
                >
                  发送
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 邀请弹窗 */}
      {inviteOpen ? (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
          <div className="w-full max-w-sm rounded-xl border border-white/10 bg-neutral-900 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-lg font-semibold">邀请好友进房间</div>
                <div className="text-sm text-neutral-400 mt-1">{room?.name ?? roomId}</div>
              </div>
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-sm"
                onClick={() => setInviteOpen(false)}
              >
                关闭
              </button>
            </div>

            {friendsForInviteLoading ? (
              <div className="mt-4 text-sm text-neutral-400">加载中...</div>
            ) : (
              <div className="mt-4 space-y-2 max-h-[320px] overflow-y-auto">
                {friendsForInvite.length === 0 ? (
                  <div className="text-sm text-neutral-400">暂无好友</div>
                ) : (
                  friendsForInvite.map((f) => (
                    <button
                      key={f.userId}
                      type="button"
                      className={`w-full text-left rounded-lg px-3 py-2 border ${
                        f.online ? "border-white/10 bg-white/0 hover:bg-white/5" : "border-white/5 bg-white/0 opacity-60 cursor-not-allowed"
                      }`}
                      disabled={!f.online}
                      onClick={() => sendInvite(f.userId)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold">{f.username}</div>
                          <div className="text-xs text-neutral-400">{f.online ? "在线" : "离线"}</div>
                        </div>
                        <div className="text-xs text-yellow-300">{f.online ? "邀请" : ""}</div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

