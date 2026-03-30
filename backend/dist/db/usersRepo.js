"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createUser = createUser;
exports.getUserByUsername = getUserByUsername;
exports.getUserById = getUserById;
exports.getLeaderboard = getLeaderboard;
exports.applyRatingDeltas = applyRatingDeltas;
const bcrypt_1 = __importDefault(require("bcrypt"));
const sqlite_1 = require("./sqlite");
async function createUser(username, password) {
    const db = (0, sqlite_1.getDb)();
    const passwordHash = await bcrypt_1.default.hash(password, 10);
    const stmt = db.prepare("INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)");
    const info = stmt.run(username, passwordHash, Date.now());
    return { id: Number(info.lastInsertRowid), username };
}
function getUserByUsername(username) {
    const db = (0, sqlite_1.getDb)();
    const row = db
        .prepare("SELECT id, username, password_hash, created_at, rating FROM users WHERE username = ? LIMIT 1")
        .get(username);
    if (!row)
        return null;
    return {
        id: row.id,
        username: row.username,
        passwordHash: row.password_hash,
        createdAt: row.created_at,
        rating: row.rating ?? 0,
    };
}
function getUserById(userId) {
    const db = (0, sqlite_1.getDb)();
    const row = db
        .prepare("SELECT id, username, created_at, rating FROM users WHERE id = ? LIMIT 1")
        .get(userId);
    if (!row)
        return null;
    return {
        id: row.id,
        username: row.username,
        createdAt: row.created_at,
        rating: Number(row.rating ?? 0),
    };
}
function getLeaderboard(limit = 50) {
    const db = (0, sqlite_1.getDb)();
    const rows = db
        .prepare("SELECT id, username, rating FROM users ORDER BY rating DESC, id ASC LIMIT ?")
        .all(limit);
    return rows.map((r) => ({ id: Number(r.id), username: String(r.username), rating: Number(r.rating ?? 0) }));
}
function applyRatingDeltas(deltas) {
    const db = (0, sqlite_1.getDb)();
    const tx = db.transaction(() => {
        const getStmt = db.prepare("SELECT rating FROM users WHERE id = ?");
        const setStmt = db.prepare("UPDATE users SET rating = ? WHERE id = ?");
        const results = [];
        for (const { userId, delta } of deltas) {
            const row = getStmt.get(userId);
            if (!row)
                continue;
            const before = Number(row.rating ?? 0);
            const after = Math.max(0, before + Math.trunc(delta));
            setStmt.run(after, userId);
            results.push({ userId, before, after, delta: Math.trunc(delta) });
        }
        return results;
    });
    return tx();
}
