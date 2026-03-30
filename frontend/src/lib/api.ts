const defaultBackendUrl =
  typeof window !== "undefined"
    ? `${window.location.protocol}//${window.location.hostname}:3001`
    : "http://localhost:3001";
const BACKEND_URL = (import.meta.env.VITE_BACKEND_URL ?? defaultBackendUrl).replace(/\/+$/, "");

async function requestJson<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}${path}`, init);
  } catch {
    throw new Error(`无法连接后端服务（${BACKEND_URL}），请检查后端是否启动`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data === "object" &&
      data !== null &&
      "message" in data &&
      typeof data.message === "string"
        ? data.message
        : "请求失败";
    throw new Error(message);
  }
  return data as T;
}

export async function registerUser(username: string, password: string) {
  return requestJson<{ token: string; user: { id: number; username: string } }>("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
}

export async function loginUser(username: string, password: string) {
  return requestJson<{ token: string; user: { id: number; username: string } }>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
}

export async function listRooms(token: string) {
  return requestJson<{ rooms: unknown[] }>("/api/rooms", {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function createRoom(params: {
  token: string;
  name?: string;
  maxPlayers: number;
  totalRounds: number;
  difficulty: "easy" | "medium" | "hard";
  password?: string;
}) {
  return requestJson<{ roomId: string }>("/api/rooms", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      name: params.name,
      maxPlayers: params.maxPlayers,
      totalRounds: params.totalRounds,
      difficulty: params.difficulty,
      password: params.password,
    }),
  });
}

export async function deleteRoomApi(token: string, roomId: string) {
  return requestJson<{ ok: boolean }>("/api/rooms/" + encodeURIComponent(roomId), {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function getLeaderboard(limit: number = 50) {
  return requestJson<{ leaderboard: Array<{ id: number; username: string; rating: number; online: boolean }> }>(
    "/api/leaderboard?limit=" + encodeURIComponent(String(limit)),
    { method: "GET" }
  );
}

export async function presencePing(token: string) {
  return requestJson<{ ok: boolean; now: number; windowSec: number }>("/api/presence/ping", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function getBackendUrl() {
  return BACKEND_URL;
}

export async function listFriends(token: string) {
  return requestJson<{ friends: Array<{ userId: number; username: string; online: boolean }> }>(
    "/api/friends/list",
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
}

export async function searchUsers(token: string, q: string) {
  return requestJson<{ users: Array<{ userId: number; username: string }> }>(
    `/api/friends/search?q=${encodeURIComponent(q)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
}

export async function listIncomingFriendRequests(token: string) {
  return requestJson<{ requests: Array<{ fromUserId: number; username: string; createdAt: number }> }>(
    "/api/friends/requests/incoming",
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
}

export async function requestFriend(token: string, toUserId: number) {
  return requestJson<{ ok: boolean }>("/api/friends/request", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ toUserId }),
  });
}

export async function acceptFriend(token: string, fromUserId: number) {
  return requestJson<{ ok: boolean }>("/api/friends/accept", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ fromUserId }),
  });
}

export async function listDirectMessages(token: string, friendUserId: number, limit: number = 50) {
  return requestJson<{
    messages: Array<{ senderUserId: number; receiverUserId: number; content: string; createdAt: number }>;
  }>(`/api/friends/dm/${encodeURIComponent(String(friendUserId))}?limit=${encodeURIComponent(String(limit))}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
}

