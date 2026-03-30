import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { env } from "../lib/env";

let db: Database.Database | null = null;

export function getDb() {
  if (db) return db;

  const sqlitePath = path.isAbsolute(env.SQLITE_PATH)
    ? env.SQLITE_PATH
    : path.resolve(process.cwd(), env.SQLITE_PATH);

  const dir = path.dirname(sqlitePath);
  fs.mkdirSync(dir, { recursive: true });

  db = new Database(sqlitePath);
  migrate(db);
  return db;
}

function migrate(dbConn: Database.Database) {
  dbConn.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      rating INTEGER NOT NULL DEFAULT 0
    );
  `);

  dbConn.exec(`
    CREATE TABLE IF NOT EXISTS friends (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      friend_user_id INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'accepted')),
      created_at INTEGER NOT NULL,
      UNIQUE(user_id, friend_user_id)
    );
  `);

  dbConn.exec(`
    CREATE TABLE IF NOT EXISTS direct_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_user_id INTEGER NOT NULL,
      receiver_user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // Backward-compatible migrations (for existing DBs)
  const cols = dbConn.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
  const hasRating = cols.some((c) => c.name === "rating");
  if (!hasRating) {
    dbConn.exec(`ALTER TABLE users ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;`);
  }
}

