"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDb = getDb;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const env_1 = require("../lib/env");
let db = null;
function getDb() {
    if (db)
        return db;
    const sqlitePath = path_1.default.isAbsolute(env_1.env.SQLITE_PATH)
        ? env_1.env.SQLITE_PATH
        : path_1.default.resolve(process.cwd(), env_1.env.SQLITE_PATH);
    const dir = path_1.default.dirname(sqlitePath);
    fs_1.default.mkdirSync(dir, { recursive: true });
    db = new better_sqlite3_1.default(sqlitePath);
    migrate(db);
    return db;
}
function migrate(dbConn) {
    dbConn.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      rating INTEGER NOT NULL DEFAULT 0
    );
  `);
    // Backward-compatible migrations (for existing DBs)
    const cols = dbConn.prepare(`PRAGMA table_info(users)`).all();
    const hasRating = cols.some((c) => c.name === "rating");
    if (!hasRating) {
        dbConn.exec(`ALTER TABLE users ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;`);
    }
}
