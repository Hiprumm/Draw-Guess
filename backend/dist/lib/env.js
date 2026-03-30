"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.env = void 0;
exports.env = {
    NODE_ENV: process.env.NODE_ENV ?? "development",
    PORT: parseInt(process.env.PORT ?? "3001", 10),
    CLIENT_ORIGIN: process.env.CLIENT_ORIGIN ?? "http://localhost:5173",
    JWT_SECRET: process.env.JWT_SECRET ?? "dev-secret-change-me",
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? "7d",
    REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
    SQLITE_PATH: process.env.SQLITE_PATH ?? "./data/drawguess.sqlite",
    // Comma-separated admin usernames, e.g. "admin,root"
    ADMIN_USERNAMES: (process.env.ADMIN_USERNAMES ?? "admin")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    // Presence: user is considered online if pinged within this window.
    PRESENCE_WINDOW_SEC: Math.max(5, parseInt(process.env.PRESENCE_WINDOW_SEC ?? "35", 10) || 35),
};
