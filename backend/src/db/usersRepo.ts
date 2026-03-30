import bcrypt from "bcrypt";
import { getDb } from "./sqlite";

export type UserRow = {
  id: number;
  username: string;
  passwordHash: string;
  createdAt: number;
  rating: number;
};

export async function createUser(username: string, password: string) {
  const db = getDb();
  const passwordHash = await bcrypt.hash(password, 10);
  const stmt = db.prepare(
    "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)"
  );
  const info = stmt.run(username, passwordHash, Date.now());
  return { id: Number(info.lastInsertRowid), username };
}

export function getUserByUsername(username: string): UserRow | null {
  const db = getDb();
  const row = db
    .prepare("SELECT id, username, password_hash, created_at, rating FROM users WHERE username = ? LIMIT 1")
    .get(username) as any;
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    createdAt: row.created_at,
    rating: row.rating ?? 0,
  };
}

export function getUserById(userId: number) {
  const db = getDb();
  const row = db
    .prepare("SELECT id, username, created_at, rating FROM users WHERE id = ? LIMIT 1")
    .get(userId) as any;
  if (!row) return null;
  return {
    id: row.id as number,
    username: row.username as string,
    createdAt: row.created_at as number,
    rating: Number(row.rating ?? 0),
  };
}

export function searchUsersByUsername(query: string, limit: number = 10) {
  const db = getDb();
  const q = query.trim();
  if (!q) return [];
  const lim = Math.max(1, Math.min(50, limit));
  const rows = db
    .prepare(
      `
      SELECT id, username
      FROM users
      WHERE username LIKE ? ESCAPE '\\'
      ORDER BY username ASC
      LIMIT ?
    `
    )
    .all(`${q.replace(/[%_\\]/g, "\\$&")}%`, lim) as any[];
  return rows.map((r) => ({ id: Number(r.id), username: String(r.username) }));
}

export function getLeaderboard(limit: number = 50) {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, username, rating FROM users ORDER BY rating DESC, id ASC LIMIT ?")
    .all(limit) as any[];
  return rows.map((r) => ({ id: Number(r.id), username: String(r.username), rating: Number(r.rating ?? 0) }));
}

export function applyRatingDeltas(deltas: Array<{ userId: number; delta: number }>) {
  const db = getDb();
  const tx = db.transaction(() => {
    const getStmt = db.prepare("SELECT rating FROM users WHERE id = ?");
    const setStmt = db.prepare("UPDATE users SET rating = ? WHERE id = ?");

    const results: Array<{ userId: number; before: number; after: number; delta: number }> = [];
    for (const { userId, delta } of deltas) {
      const row = getStmt.get(userId) as any;
      if (!row) continue;
      const before = Number(row.rating ?? 0);
      const after = Math.max(0, before + Math.trunc(delta));
      setStmt.run(after, userId);
      results.push({ userId, before, after, delta: Math.trunc(delta) });
    }
    return results;
  });
  return tx();
}

