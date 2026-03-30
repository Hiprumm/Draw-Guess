import { getDb } from "./sqlite";

export type FriendRequestStatus = "pending" | "accepted";

export function getFriendRequestStatus(aUserId: number, bUserId: number): FriendRequestStatus | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT status FROM friends WHERE user_id = ? AND friend_user_id = ? LIMIT 1`
    )
    .get(aUserId, bUserId) as any;
  if (!row) return null;
  return (row.status as FriendRequestStatus) ?? null;
}

export function areUsersFriendsAccepted(aUserId: number, bUserId: number): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `
      SELECT 1 FROM friends
      WHERE (user_id = ? AND friend_user_id = ? AND status = 'accepted')
         OR (user_id = ? AND friend_user_id = ? AND status = 'accepted')
      LIMIT 1
    `
    )
    .get(aUserId, bUserId, bUserId, aUserId) as any;
  return !!row;
}

export function requestFriend(params: { fromUserId: number; toUserId: number }) {
  const db = getDb();
  if (params.fromUserId === params.toUserId) {
    return { ok: false, message: "不能添加自己为好友" } as const;
  }

  if (areUsersFriendsAccepted(params.fromUserId, params.toUserId)) {
    return { ok: false, message: "已是好友" } as const;
  }

  const existing = getFriendRequestStatus(params.fromUserId, params.toUserId);
  if (existing) {
    return { ok: false, message: existing === "pending" ? "请求已发送" : "已是好友" } as const;
  }

  const stmt = db.prepare(
    `INSERT INTO friends (user_id, friend_user_id, status, created_at) VALUES (?, ?, 'pending', ?)`
  );
  stmt.run(params.fromUserId, params.toUserId, Date.now());
  return { ok: true } as const;
}

export function acceptFriend(params: { fromUserId: number; toUserId: number }) {
  // fromUserId -> toUserId 的 pending 请求被 toUserId 接受
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id FROM friends WHERE user_id = ? AND friend_user_id = ? AND status = 'pending' LIMIT 1`
    )
    .get(params.fromUserId, params.toUserId) as any;
  if (!row) {
    return { ok: false, message: "请求不存在或已处理" } as const;
  }
  db.prepare(`UPDATE friends SET status = 'accepted' WHERE id = ?`).run(row.id);
  return { ok: true } as const;
}

export function listIncomingPendingRequests(userId: number) {
  const db = getDb();
  const rows = db
    .prepare(
      `
      SELECT user_id, created_at
      FROM friends
      WHERE friend_user_id = ?
        AND status = 'pending'
      ORDER BY created_at DESC
      LIMIT 100
    `
    )
    .all(userId) as any[];
  return rows.map((r) => ({ fromUserId: Number(r.user_id), createdAt: Number(r.created_at ?? Date.now()) }));
}

export function listAcceptedFriends(userId: number) {
  const db = getDb();
  // Use both directions to represent undirected friendship.
  const rows = db
    .prepare(
      `
      SELECT 
        CASE 
          WHEN f.user_id = ? THEN f.friend_user_id
          ELSE f.user_id
        END AS friend_user_id
      FROM friends f
      WHERE f.status = 'accepted'
        AND (f.user_id = ? OR f.friend_user_id = ?)
    `
    )
    .all(userId, userId, userId) as any[];

  // De-dup friend ids.
  return Array.from(new Set(rows.map((r) => Number(r.friend_user_id)))).sort((a, b) => a - b);
}

export function listDirectMessages(params: {
  userId: number;
  friendUserId: number;
  limit?: number;
}) {
  const db = getDb();
  const limit = Math.max(1, Math.min(200, params.limit ?? 50));
  const rows = db
    .prepare(
      `
      SELECT sender_user_id, receiver_user_id, content, created_at
      FROM direct_messages
      WHERE (sender_user_id = ? AND receiver_user_id = ?)
         OR (sender_user_id = ? AND receiver_user_id = ?)
      ORDER BY id DESC
      LIMIT ?
    `
    )
    .all(params.userId, params.friendUserId, params.friendUserId, params.userId, limit) as any[];

  return rows
    .reverse()
    .map((r) => ({
      senderUserId: Number(r.sender_user_id),
      receiverUserId: Number(r.receiver_user_id),
      content: String(r.content ?? ""),
      createdAt: Number(r.created_at ?? Date.now()),
    }));
}

export function insertDirectMessage(params: { fromUserId: number; toUserId: number; content: string }) {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO direct_messages (sender_user_id, receiver_user_id, content, created_at) VALUES (?, ?, ?, ?)`
  );
  stmt.run(params.fromUserId, params.toUserId, params.content, Date.now());
}

