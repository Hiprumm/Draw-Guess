import { useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { GameRoom } from "./components/GameRoom";
import { useAuthStore } from "./store/useAuthStore";
import {
  createRoom,
  deleteRoomApi,
  getLeaderboard,
  listDirectMessages,
  listFriends,
  listRooms,
  listIncomingFriendRequests,
  presencePing,
  acceptFriend,
  requestFriend,
  searchUsers,
} from "./lib/api";
import { createSocket } from "./lib/socket";
import { SocketEvents } from "./lib/socketEvents";

type Difficulty = "easy" | "medium" | "hard";

export default function App() {
  const { token, user, initFromStorage, login, register, logout } = useAuthStore();
  const [screen, setScreen] = useState<"auth" | "lobby" | "game">("auth");
  const [roomId, setRoomId] = useState<string | null>(null);
  const [roomPassword, setRoomPassword] = useState<string | null>(null);

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authMsg, setAuthMsg] = useState<string | null>(null);

  const [rooms, setRooms] = useState<any[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomActionLoadingId, setRoomActionLoadingId] = useState<string | null>(null);
  const [roomMsg, setRoomMsg] = useState<string | null>(null);

  const [leaderboard, setLeaderboard] = useState<
    Array<{ id: number; username: string; rating: number; online: boolean }>
  >([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);

  const [createName, setCreateName] = useState("Draw & Guess");
  const [maxPlayers, setMaxPlayers] = useState(4);
  const [totalRounds, setTotalRounds] = useState(5);
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [createPassword, setCreatePassword] = useState("");
  const presenceTimerRef = useRef<number | null>(null);
  const lobbySocketRef = useRef<Socket | null>(null);
  const myUserIdRef = useRef<number | null>(null);
  const dmFriendIdRef = useRef<number | null>(null);

  const [globalChatMessages, setGlobalChatMessages] = useState<
    Array<{ userId: number; nickname: string; content: string; createdAt: number }>
  >([]);
  const [globalChatInput, setGlobalChatInput] = useState("");
  const [globalChatError, setGlobalChatError] = useState<string | null>(null);

  const [friends, setFriends] = useState<Array<{ userId: number; username: string; online: boolean }>>([]);
  const [friendsLoading, setFriendsLoading] = useState(false);

  const [friendSearchText, setFriendSearchText] = useState("");
  const [friendSearchLoading, setFriendSearchLoading] = useState(false);
  const [friendSearchResults, setFriendSearchResults] = useState<Array<{ userId: number; username: string }>>([]);
  const [friendActionMsg, setFriendActionMsg] = useState<string | null>(null);

  const [incomingRequests, setIncomingRequests] = useState<
    Array<{ fromUserId: number; username: string; createdAt: number }>
  >([]);
  const [incomingLoading, setIncomingLoading] = useState(false);

  const [dmFriendId, setDmFriendId] = useState<number | null>(null);
  const [dmMessages, setDmMessages] = useState<
    Array<{ senderUserId: number; receiverUserId: number; content: string; createdAt: number }>
  >([]);
  const [dmInput, setDmInput] = useState("");
  const [joinPasswordRoomId, setJoinPasswordRoomId] = useState<string | null>(null);
  const [joinPassword, setJoinPassword] = useState("");
  const [joinPasswordError, setJoinPasswordError] = useState<string | null>(null);

  const [pendingRoomInvite, setPendingRoomInvite] = useState<{
    roomId: string;
    roomName: string;
    fromUserId: number;
    fromNickname: string;
    hasPassword: boolean;
  } | null>(null);

  useEffect(() => {
    initFromStorage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    myUserIdRef.current = user?.userId ?? null;
  }, [user?.userId]);

  useEffect(() => {
    dmFriendIdRef.current = dmFriendId;
  }, [dmFriendId]);

  useEffect(() => {
    if (!token) {
      setScreen("auth");
      setRoomId(null);
      setRoomPassword(null);
    } else if (!roomId) {
      setScreen("lobby");
    } else {
      setScreen("game");
    }
  }, [token, roomId]);

  // Presence: use HTTP heartbeat after login (more stable than socket-based presence).
  useEffect(() => {
    if (presenceTimerRef.current != null) {
      window.clearInterval(presenceTimerRef.current);
      presenceTimerRef.current = null;
    }
    if (!token) return;

    const doPing = () => {
      presencePing(token).catch(() => {
        // ignore; presence is best-effort
      });
    };

    // Ping immediately and then periodically.
    doPing();
    presenceTimerRef.current = window.setInterval(doPing, 15000);

    const onVisibility = () => {
      if (document.visibilityState === "visible") doPing();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", doPing);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", doPing);
      if (presenceTimerRef.current != null) {
        window.clearInterval(presenceTimerRef.current);
        presenceTimerRef.current = null;
      }
    };
  }, [token]);

  // Lobby/global socket for大厅聊天等功能
  useEffect(() => {
    if (!token) {
      if (lobbySocketRef.current) {
        lobbySocketRef.current.disconnect();
        lobbySocketRef.current = null;
      }
      setGlobalChatMessages([]);
      setGlobalChatInput("");
      setGlobalChatError(null);
      return;
    }

    if (lobbySocketRef.current) return;

    const s = createSocket(token);
    lobbySocketRef.current = s;

    s.on("connect_error", (err) => {
      setGlobalChatError(`大厅连接失败: ${String(err?.message ?? err)}`);
    });

    s.on(SocketEvents.ERROR, (payload: any) => {
      if (payload?.message && typeof payload.message === "string") {
        setGlobalChatError(payload.message);
        setTimeout(() => setGlobalChatError(null), 3000);
      }
    });

    s.on(SocketEvents.GLOBAL_CHAT_MESSAGE, (msg: any) => {
      if (!msg) return;
      const parsed = {
        userId: Number(msg.userId ?? 0),
        nickname: String(msg.nickname ?? "user"),
        content: String(msg.content ?? ""),
        createdAt: Number(msg.createdAt ?? Date.now()),
      };
      setGlobalChatMessages((prev) => [...prev.slice(-99), parsed]);
    });

    s.on(SocketEvents.DM_MESSAGE, (msg: any) => {
      const myId = myUserIdRef.current;
      if (!myId) return;
      if (!msg) return;

      const fromUserId = Number(msg.fromUserId ?? 0);
      const toUserId = Number(msg.toUserId ?? 0);
      const content = String(msg.content ?? "");
      const createdAt = Number(msg.createdAt ?? Date.now());
      if (!content.trim()) return;

      const otherUserId = fromUserId === myId ? toUserId : fromUserId;
      if (dmFriendIdRef.current == null || otherUserId !== dmFriendIdRef.current) return;

      setDmMessages((prev) => [
        ...prev.slice(-199),
        {
          senderUserId: fromUserId,
          receiverUserId: toUserId,
          content,
          createdAt,
        },
      ]);
    });

    s.on(SocketEvents.ROOM_INVITE, (invite: any) => {
      if (!invite) return;
      const roomId = String(invite.roomId ?? "");
      if (!roomId) return;
      setPendingRoomInvite({
        roomId,
        roomName: String(invite.roomName ?? "房间"),
        fromUserId: Number(invite.fromUserId ?? 0),
        fromNickname: String(invite.fromNickname ?? "user"),
        hasPassword: !!invite.hasPassword,
      });
    });

    return () => {
      s.disconnect();
      lobbySocketRef.current = null;
    };
  }, [token]);

  function handleSendGlobalChat() {
    const text = globalChatInput.trim();
    if (!text) return;
    const s = lobbySocketRef.current;
    if (!s) {
      setGlobalChatError("大厅连接未建立");
      setTimeout(() => setGlobalChatError(null), 2000);
      return;
    }
    setGlobalChatError(null);
    s.emit(SocketEvents.GLOBAL_CHAT_MESSAGE_SEND, { content: text });
    setGlobalChatInput("");
  }

  function handleSendDm() {
    const friendId = dmFriendIdRef.current;
    if (!friendId) return;
    const s = lobbySocketRef.current;
    if (!s) return;
    const text = dmInput.trim();
    if (!text) return;
    s.emit(SocketEvents.DM_SEND, { toUserId: friendId, content: text });
    setDmInput("");
  }

  async function refreshFriendsAndRequests() {
    if (!token) return;
    setFriendsLoading(true);
    setIncomingLoading(true);
    try {
      const [f, r] = await Promise.all([listFriends(token), listIncomingFriendRequests(token)]);
      setFriends(f.friends ?? []);
      setIncomingRequests(r.requests ?? []);
    } catch {
      // ignore
    } finally {
      setFriendsLoading(false);
      setIncomingLoading(false);
    }
  }

  useEffect(() => {
    if (!token) return;
    if (screen !== "lobby") return;
    setRoomsLoading(true);
    listRooms(token)
      .then((d) => setRooms(d.rooms ?? []))
      .catch(() => setRooms([]))
      .finally(() => setRoomsLoading(false));
  }, [token, screen]);

  useEffect(() => {
    if (screen !== "lobby") return;
    setLeaderboardLoading(true);
    getLeaderboard(50)
      .then((d) => setLeaderboard(d.leaderboard ?? []))
      .catch(() => setLeaderboard([]))
      .finally(() => setLeaderboardLoading(false));
  }, [screen]);

  useEffect(() => {
    if (!token) return;
    if (screen !== "lobby") return;
    setFriendsLoading(true);
    listFriends(token)
      .then((d) => setFriends(d.friends ?? []))
      .catch(() => setFriends([]))
      .finally(() => setFriendsLoading(false));
  }, [token, screen]);

  useEffect(() => {
    if (!token) return;
    if (screen !== "lobby") return;
    setIncomingLoading(true);
    listIncomingFriendRequests(token)
      .then((d) => setIncomingRequests(d.requests ?? []))
      .catch(() => setIncomingRequests([]))
      .finally(() => setIncomingLoading(false));
  }, [token, screen]);

  useEffect(() => {
    if (!token) return;
    if (screen !== "lobby") return;
    if (dmFriendId == null) {
      setDmMessages([]);
      return;
    }
    listDirectMessages(token, dmFriendId, 50)
      .then((d) => setDmMessages(d.messages ?? []))
      .catch(() => setDmMessages([]));
  }, [token, screen, dmFriendId]);

  useEffect(() => {
    if (screen !== "lobby") setPendingRoomInvite(null);
  }, [screen]);

  const canUseAuth = useMemo(() => username.trim().length >= 3 && password.length >= 1, [username, password]);

  async function handleAuthSubmit() {
    setAuthMsg(null);
    try {
      if (authMode === "login") await login(username, password);
      else await register(username, password);
    } catch (e: any) {
      setAuthMsg(String(e?.message ?? e));
    }
  }

  async function handleCreateRoom() {
    if (!token) return;
    setRoomsLoading(true);
    try {
      const d = await createRoom({
        token,
        name: createName,
        maxPlayers,
        totalRounds,
        difficulty,
        password: createPassword.trim() || undefined,
      });
      setRoomId(d.roomId);
      setRoomPassword(createPassword.trim() || null);
      setScreen("game");
    } catch (e: any) {
      setAuthMsg(String(e?.message ?? e));
    } finally {
      setRoomsLoading(false);
    }
  }

  function handleJoinRoom(id: string) {
    setRoomId(id);
    setRoomPassword(null);
    setScreen("game");
  }

  async function handleDeleteRoom(id: string) {
    if (!token) return;
    const myUserId = user?.userId ?? null;
    if (myUserId == null) return;

    setRoomMsg(null);
    setRoomActionLoadingId(id);
    try {
      await deleteRoomApi(token, id);
      if (roomId === id) {
        setRoomId(null);
        setScreen("lobby");
      }
      const d = await listRooms(token);
      setRooms(d.rooms ?? []);
    } catch (e: any) {
      setRoomMsg(String(e?.message ?? e));
    } finally {
      setRoomActionLoadingId(null);
    }
  }

  if (screen === "game" && roomId) {
    return (
      <div>
        <GameRoom roomId={roomId} roomPassword={roomPassword ?? undefined} />
        <div className="max-w-6xl mx-auto p-4">
          <button
            className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10"
            onClick={() => {
              setRoomId(null);
              setRoomPassword(null);
              setScreen("lobby");
            }}
          >
            返回大厅
          </button>
        </div>
      </div>
    );
  }

  if (screen === "lobby") {
    return (
      <div className="min-h-screen bg-neutral-950 text-neutral-100">
        <div className="max-w-6xl mx-auto p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm text-neutral-400">欢迎</div>
              <div className="text-lg font-semibold">{user?.username ?? "user"}</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-sm"
                onClick={() => {
                  setRoomId(null);
                  setScreen("auth");
                  logout();
                }}
              >
                退出登录
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 lg:grid-cols-4 gap-4">
            <div className="lg:col-span-2 rounded-xl border border-white/10 bg-white/0 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm text-neutral-400">房间列表（等待中）</div>
                  <div className="text-lg font-semibold">选择一个房间加入</div>
                </div>
                <button
                  className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-sm"
                  onClick={() => {
                    if (!token) return;
                    setRoomsLoading(true);
                    listRooms(token)
                      .then((d) => setRooms(d.rooms ?? []))
                      .finally(() => setRoomsLoading(false));
                  }}
                >
                  刷新
                </button>
              </div>

              {roomsLoading ? (
                <div className="mt-4 text-sm text-neutral-400">加载中...</div>
              ) : rooms.length === 0 ? (
                <div className="mt-4 text-sm text-neutral-400">暂无房间</div>
              ) : (
                <div className="mt-4 space-y-2">
                  {rooms.map((r) => {
                    const canDelete = user?.userId != null && r.ownerUserId === user.userId;
                    const locked = !!(r as any).hasPassword;
                    return (
                      <div
                        key={r.id}
                        className="w-full text-left rounded-lg px-3 py-2 border border-white/10 bg-white/0 hover:bg-white/5"
                        onClick={() => {
                          if (locked) {
                            setJoinPasswordRoomId(r.id);
                            setJoinPassword("");
                            setJoinPasswordError(null);
                          } else {
                            handleJoinRoom(r.id);
                          }
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold flex items-center gap-1">
                              {r.name}
                              {locked ? (
                                <span className="inline-block text-[10px] px-1 py-0.5 rounded border border-yellow-400/40 text-yellow-300">
                                  🔒
                                </span>
                              ) : null}
                            </div>
                            <div className="text-sm text-neutral-400">
                              回合 {r.currentRound ?? 0}/{r.totalRounds ?? "?"} | 难度 {r.difficulty}
                            </div>
                          </div>
                          <div className="text-sm text-neutral-300">房间ID: {String(r.id).slice(0, 6)}</div>
                        </div>

                        {canDelete ? (
                          <div className="mt-2 flex justify-end">
                            <button
                              type="button"
                              className="px-3 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-neutral-100 disabled:opacity-50"
                              disabled={roomActionLoadingId === r.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteRoom(r.id);
                              }}
                            >
                              {roomActionLoadingId === r.id ? "删除中..." : "删除房间"}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 好友列表 + 私聊 */}
            <div className="rounded-xl border border-white/10 bg-white/0 p-4 lg:col-span-1 flex flex-col">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm text-neutral-400">好友列表</div>
                  <div className="text-lg font-semibold mt-1">私聊</div>
                </div>
                <button
                  className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-sm"
                  onClick={refreshFriendsAndRequests}
                >
                  刷新
                </button>
              </div>

              <div className="mt-3">
                <div className="text-xs text-neutral-400 mb-1">按用户名搜索</div>
                <div className="flex items-center gap-2">
                  <input
                    className="flex-1 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 outline-none text-xs"
                    value={friendSearchText}
                    onChange={(e) => setFriendSearchText(e.target.value)}
                    placeholder="例如 tom"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        if (!token) return;
                        const q = friendSearchText.trim();
                        if (!q) return;
                        setFriendActionMsg(null);
                        setFriendSearchLoading(true);
                        searchUsers(token, q)
                          .then((d) => setFriendSearchResults(d.users ?? []))
                          .catch(() => setFriendSearchResults([]))
                          .finally(() => setFriendSearchLoading(false));
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-[12px]"
                    disabled={!token || friendSearchLoading}
                    onClick={() => {
                      if (!token) return;
                      const q = friendSearchText.trim();
                      if (!q) return;
                      setFriendActionMsg(null);
                      setFriendSearchLoading(true);
                      searchUsers(token, q)
                        .then((d) => setFriendSearchResults(d.users ?? []))
                        .catch(() => setFriendSearchResults([]))
                        .finally(() => setFriendSearchLoading(false));
                    }}
                  >
                    {friendSearchLoading ? "搜索中" : "搜索"}
                  </button>
                </div>

                {friendActionMsg ? <div className="mt-2 text-xs text-neutral-300">{friendActionMsg}</div> : null}

                <div className="mt-2 space-y-1 max-h-[120px] overflow-y-auto pr-1">
                  {friendSearchResults.length === 0 ? null : friendSearchResults.map((u) => (
                    <div
                      key={u.userId}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 border border-white/10 bg-white/0"
                    >
                      <div className="text-sm truncate">{u.username}</div>
                      <button
                        type="button"
                        className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-[12px]"
                        onClick={async () => {
                          if (!token) return;
                          setFriendActionMsg(null);
                          try {
                            await requestFriend(token, u.userId);
                            setFriendActionMsg("已发送好友请求");
                            await refreshFriendsAndRequests();
                          } catch (e: any) {
                            setFriendActionMsg(String(e?.message ?? e));
                          }
                        }}
                      >
                        加好友
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-3 border-t border-white/10 pt-3">
                <div className="text-xs text-neutral-400 mb-2">收到的好友请求</div>
                {incomingLoading ? (
                  <div className="text-sm text-neutral-400">加载中...</div>
                ) : incomingRequests.length === 0 ? (
                  <div className="text-sm text-neutral-500">暂无请求</div>
                ) : (
                  <div className="space-y-1 max-h-[120px] overflow-y-auto pr-1">
                    {incomingRequests.map((r) => (
                      <div
                        key={`${r.fromUserId}-${r.createdAt}`}
                        className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 border border-white/10 bg-white/0"
                      >
                        <div className="min-w-0">
                          <div className="text-sm truncate">{r.username}</div>
                          <div className="text-[10px] text-neutral-500">
                            {new Date(r.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-[12px]"
                          onClick={async () => {
                            if (!token) return;
                            setFriendActionMsg(null);
                            try {
                            await acceptFriend(token, r.fromUserId);
                              setFriendActionMsg("已接受好友请求");
                              await refreshFriendsAndRequests();
                            } catch (e: any) {
                              setFriendActionMsg(String(e?.message ?? e));
                            }
                          }}
                        >
                          接受
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-3 space-y-2 overflow-y-auto max-h-[220px] pr-1">
                {friendsLoading ? (
                  <div className="text-sm text-neutral-400">加载中...</div>
                ) : friends.length === 0 ? (
                  <div className="text-sm text-neutral-400">暂无好友</div>
                ) : (
                  friends.map((f) => (
                    <button
                      key={f.userId}
                      type="button"
                      className={`w-full text-left rounded-lg px-3 py-2 border ${
                        dmFriendId === f.userId ? "border-blue-500/40 bg-blue-500/10" : "border-white/10 bg-white/0"
                      } hover:bg-white/5`}
                      onClick={() => {
                        setDmFriendId(f.userId);
                        setDmInput("");
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{f.username}</div>
                          <div className="text-xs text-neutral-400">
                            状态:{" "}
                            <span className={f.online ? "text-emerald-300" : "text-neutral-400"}>
                              {f.online ? "在线" : "离线"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="mt-4 flex-1 border-t border-white/10 pt-3 flex flex-col">
                {dmFriendId == null ? (
                  <div className="text-sm text-neutral-400">选择一个好友开始私聊</div>
                ) : (
                  <>
                    <div className="text-sm text-neutral-300 mb-2">
                      与 {friends.find((f) => f.userId === dmFriendId)?.username ?? "好友"} 聊天
                    </div>
                    <div className="flex-1 overflow-y-auto space-y-2 text-sm pr-1 max-h-[160px]">
                      {dmMessages.length === 0 ? (
                        <div className="text-xs text-neutral-500">暂无聊天记录</div>
                      ) : (
                        dmMessages.map((m, idx) => {
                          const mine = user?.userId === m.senderUserId;
                          return (
                            <div
                              key={idx}
                              className={`flex ${mine ? "justify-end" : "justify-start"}`}
                            >
                              <div
                                className={`max-w-[85%] rounded-lg px-3 py-2 border ${
                                  mine
                                    ? "border-blue-500/40 bg-blue-500/10"
                                    : "border-white/10 bg-white/0"
                                }`}
                              >
                                <div className="break-words whitespace-pre-wrap">{m.content}</div>
                                <div className="text-[10px] text-neutral-500 mt-1">
                                  {new Date(m.createdAt).toLocaleTimeString()}
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        className="flex-1 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 outline-none text-xs"
                        value={dmInput}
                        maxLength={200}
                        onChange={(e) => setDmInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            handleSendDm();
                          }
                        }}
                        placeholder="输入私聊内容"
                      />
                      <button
                        type="button"
                        className="px-2 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-[12px]"
                        onClick={handleSendDm}
                        disabled={dmFriendId == null}
                      >
                        发送
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-white/0 p-4">
              <div className="text-sm text-neutral-400">创建房间</div>
              <div className="text-lg font-semibold mt-1">MVP</div>

              <div className="mt-4 space-y-3">
                <label className="block text-sm text-neutral-300">
                  房间名
                  <input
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                  />
                </label>

                <label className="block text-sm text-neutral-300">
                  房间密码（可选）
                  <input
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
                    type="password"
                    value={createPassword}
                    placeholder="设置房间密码（留空则无需密码）"
                    onChange={(e) => setCreatePassword(e.target.value)}
                  />
                </label>

                <label className="block text-sm text-neutral-300">
                  最大人数（2-8）
                  <input
                    type="number"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
                    value={maxPlayers}
                    min={2}
                    max={8}
                    onChange={(e) => setMaxPlayers(Number(e.target.value))}
                  />
                </label>

                <label className="block text-sm text-neutral-300">
                  局数（1-10）
                  <input
                    type="number"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
                    value={totalRounds}
                    min={1}
                    max={10}
                    onChange={(e) => setTotalRounds(Number(e.target.value))}
                  />
                </label>

                <label className="block text-sm text-neutral-300">
                  难度
                  <select
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as Difficulty)}
                  >
                    <option value="easy">easy</option>
                    <option value="medium">medium</option>
                    <option value="hard">hard</option>
                  </select>
                </label>

                {authMsg ? <div className="text-sm text-red-300">{authMsg}</div> : null}

                <button
                  className="w-full px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
                  onClick={handleCreateRoom}
                  disabled={!token || roomsLoading}
                >
                  {roomsLoading ? "创建中..." : "创建房间"}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-white/0 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm text-neutral-400">排位榜</div>
                  <div className="text-lg font-semibold mt-1">全服排位分</div>
                </div>
                <button
                  className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-sm"
                  onClick={() => {
                    setLeaderboardLoading(true);
                    getLeaderboard(50)
                      .then((d) => setLeaderboard(d.leaderboard ?? []))
                      .finally(() => setLeaderboardLoading(false));
                  }}
                >
                  刷新
                </button>
              </div>

              {leaderboardLoading ? (
                <div className="mt-4 text-sm text-neutral-400">加载中...</div>
              ) : leaderboard.length === 0 ? (
                <div className="mt-4 text-sm text-neutral-400">暂无数据</div>
              ) : (
                <div className="mt-4 space-y-2">
                  {leaderboard.slice(0, 20).map((p, idx) => (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-2 border ${
                        user?.userId === p.id ? "border-blue-500/40 bg-blue-500/10" : "border-white/10 bg-white/0"
                      }`}
                    >
                      <div className="text-sm min-w-0">
                        <span className="text-neutral-500 tabular-nums mr-2">#{idx + 1}</span>
                        {p.username}
                        <span
                          className={`ml-2 inline-block text-[10px] px-1.5 py-0.5 rounded border ${
                            p.online
                              ? "text-emerald-300 border-emerald-500/30 bg-emerald-500/10"
                              : "text-neutral-400 border-white/10 bg-white/5"
                          }`}
                        >
                          {p.online ? "在线" : "离线"}
                        </span>
                      </div>
                      <div className="font-semibold tabular-nums">{p.rating}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 大厅聊天 */}
            <div className="rounded-xl border border-white/10 bg-white/0 p-4 lg:col-span-3 flex flex-col">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm text-neutral-400">大厅聊天</div>
                  <div className="text-lg font-semibold mt-1">全服频道</div>
                </div>
              </div>

              <div className="mt-3 flex-1 min-h-[180px] max-h-[260px] overflow-y-auto space-y-1 text-sm pr-1">
                {globalChatMessages.length === 0 ? (
                  <div className="text-neutral-500 text-xs">暂无消息，来说点什么吧～</div>
                ) : (
                  globalChatMessages.map((m, idx) => (
                    <div key={idx} className="flex flex-col">
                      <div className="flex items-baseline gap-2">
                        <span className="font-semibold text-xs text-blue-300 truncate max-w-[120px]">
                          {m.nickname}
                        </span>
                        <span className="text-[10px] text-neutral-500">
                          {new Date(m.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="text-neutral-100 break-words">{m.content}</div>
                    </div>
                  ))
                )}
              </div>

              {globalChatError ? (
                <div className="mt-2 text-xs text-red-300">{globalChatError}</div>
              ) : null}

              <div className="mt-2 flex items-center gap-2">
                <input
                  className="flex-1 px-2 py-1.5 rounded-lg bg-white/5 border border-white/10 outline-none text-xs"
                  value={globalChatInput}
                  maxLength={200}
                  onChange={(e) => setGlobalChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSendGlobalChat();
                    }
                  }}
                  placeholder="输入消息，按回车发送"
                />
                <button
                  type="button"
                  className="px-2 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-[12px]"
                  onClick={handleSendGlobalChat}
                >
                  发送
                </button>
              </div>
            </div>

            {/* 房间邀请 */}
            {pendingRoomInvite ? (
              <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
                <div className="w-full max-w-sm rounded-xl border border-white/10 bg-neutral-900 p-4">
                  <div className="text-lg font-semibold">收到房间邀请</div>
                  <div className="text-sm text-neutral-400 mt-2">
                    来自 <span className="text-neutral-100">{pendingRoomInvite.fromNickname}</span>
                  </div>
                  <div className="text-sm text-neutral-400 mt-1">
                    房间: <span className="text-neutral-100">{pendingRoomInvite.roomName}</span>
                    {pendingRoomInvite.hasPassword ? <span className="ml-2 text-yellow-300">（有密码）</span> : null}
                  </div>

                  <div className="flex justify-end gap-2 mt-4">
                    <button
                      type="button"
                      className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-sm border border-white/10"
                      onClick={() => setPendingRoomInvite(null)}
                    >
                      拒绝
                    </button>
                    <button
                      type="button"
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm"
                      onClick={() => {
                        if (!pendingRoomInvite) return;
                        if (pendingRoomInvite.hasPassword) {
                          setJoinPasswordRoomId(pendingRoomInvite.roomId);
                          setJoinPassword("");
                          setJoinPasswordError(null);
                        } else {
                          setRoomPassword(null);
                          setRoomId(pendingRoomInvite.roomId);
                          setScreen("game");
                        }
                        setPendingRoomInvite(null);
                      }}
                    >
                      接受
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {joinPasswordRoomId ? (
              <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
                <div className="w-full max-w-sm rounded-xl border border-white/10 bg-neutral-900 p-4">
                  <div className="text-lg font-semibold">输入房间密码</div>
                  <div className="text-sm text-neutral-400 mt-1">
                    该房间已设置密码，请输入后加入。
                  </div>
                  <div className="mt-3 space-y-2">
                    <input
                      className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
                      type="password"
                      value={joinPassword}
                      onChange={(e) => setJoinPassword(e.target.value)}
                      placeholder="房间密码"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          if (!joinPasswordRoomId) return;
                          setRoomPassword(joinPassword.trim() || null);
                          setRoomId(joinPasswordRoomId);
                          setJoinPasswordRoomId(null);
                          setJoinPassword("");
                          setJoinPasswordError(null);
                          setScreen("game");
                        }
                      }}
                    />
                    {joinPasswordError ? (
                      <div className="text-xs text-red-300">{joinPasswordError}</div>
                    ) : null}
                    <div className="flex justify-end gap-2 mt-2">
                      <button
                        type="button"
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-sm"
                        onClick={() => {
                          setJoinPasswordRoomId(null);
                          setJoinPassword("");
                          setJoinPasswordError(null);
                        }}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm"
                        onClick={() => {
                          if (!joinPasswordRoomId) return;
                          setRoomPassword(joinPassword.trim() || null);
                          setRoomId(joinPasswordRoomId);
                          setJoinPasswordRoomId(null);
                          setJoinPassword("");
                          setJoinPasswordError(null);
                          setScreen("game");
                        }}
                      >
                        加入
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {roomMsg ? (
            <div className="mt-3 p-2 rounded-lg bg-white/5 border border-white/10 text-sm text-neutral-100">
              {roomMsg}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  // auth screen
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-white/10 bg-white/0 p-5">
        <div className="text-lg font-semibold">你画我猜</div>
        <div className="text-sm text-neutral-400 mt-1">Web多人协作（Draw & Guess）</div>

        <div className="mt-4 flex gap-2">
          <button
            className={`flex-1 px-3 py-2 rounded-lg border text-sm ${
              authMode === "login" ? "bg-blue-600 border-blue-500/50" : "bg-white/5 border-white/10"
            }`}
            onClick={() => {
              setAuthMode("login");
              setAuthMsg(null);
            }}
          >
            登录
          </button>
          <button
            className={`flex-1 px-3 py-2 rounded-lg border text-sm ${
              authMode === "register" ? "bg-blue-600 border-blue-500/50" : "bg-white/5 border-white/10"
            }`}
            onClick={() => {
              setAuthMode("register");
              setAuthMsg(null);
            }}
          >
            注册
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <label className="block text-sm text-neutral-300">
            用户名
            <input
              className="mt-1 w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="例如 tom_01"
            />
          </label>

          <label className="block text-sm text-neutral-300">
            密码
            <input
              className="mt-1 w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 outline-none"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位"
            />
          </label>

          {authMsg ? <div className="text-sm text-red-300">{authMsg}</div> : null}

          <button
            className="w-full px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50"
            onClick={handleAuthSubmit}
            disabled={!canUseAuth}
          >
            {authMode === "login" ? "登录" : "注册"}
          </button>
        </div>
      </div>
    </div>
    );
}
