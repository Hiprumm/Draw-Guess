"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const http_1 = __importDefault(require("http"));
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const helmet_1 = __importDefault(require("helmet"));
const socket_io_1 = require("socket.io");
const env_1 = require("./lib/env");
const redisClient_1 = require("./lib/redisClient");
const jwt_1 = require("./lib/jwt");
const usersRepo_1 = require("./db/usersRepo");
const authRoutes_1 = require("./routes/authRoutes");
const roomsRoutes_1 = require("./routes/roomsRoutes");
const leaderboardRoutes_1 = require("./routes/leaderboardRoutes");
const presenceRoutes_1 = require("./routes/presenceRoutes");
const socketHandlers_1 = require("./sockets/socketHandlers");
const allowedOrigins = env_1.env.CLIENT_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
function isOriginAllowed(origin) {
    if (!origin)
        return true;
    if (env_1.env.NODE_ENV !== "production")
        return true;
    return allowedOrigins.includes(origin);
}
async function main() {
    const redis = (0, redisClient_1.getRedis)();
    redis.on("error", (err) => console.error("Redis error:", err));
    let redisOk = true;
    try {
        await redis.connect();
    }
    catch (e) {
        console.error("Failed to connect to Redis. Please ensure Redis is running and REDIS_URL is correct.", "\nCurrent REDIS_URL:", process.env.REDIS_URL ?? "(default in env.ts)");
        redisOk = false;
    }
    const app = (0, express_1.default)();
    app.use((0, helmet_1.default)());
    app.use((0, cors_1.default)({
        origin: (origin, callback) => {
            if (isOriginAllowed(origin))
                return callback(null, true);
            return callback(new Error(`CORS origin not allowed: ${origin ?? "unknown"}`));
        },
        credentials: true,
    }));
    app.use(express_1.default.json({ limit: "1mb" }));
    app.use((0, cookie_parser_1.default)());
    app.get("/healthz", (_req, res) => res.json({ ok: true }));
    app.use("/api/auth", authRoutes_1.authRoutes);
    app.use("/api/leaderboard", leaderboardRoutes_1.leaderboardRoutes);
    app.use("/api/presence", (req, res, next) => {
        if (!redisOk) {
            return res.status(503).json({ message: "Redis not available, presence is disabled." });
        }
        return next();
    }, presenceRoutes_1.presenceRoutes);
    app.use("/api/rooms", (req, res, next) => {
        if (!redisOk) {
            return res.status(503).json({ message: "Redis not available, game services are disabled." });
        }
        return next();
    }, roomsRoutes_1.roomsRoutes);
    const httpServer = http_1.default.createServer(app);
    const io = new socket_io_1.Server(httpServer, {
        cors: {
            origin: (origin, callback) => {
                if (isOriginAllowed(origin))
                    return callback(null, true);
                return callback(new Error(`Socket origin not allowed: ${origin ?? "unknown"}`));
            },
            methods: ["GET", "POST"],
            credentials: true,
        },
    });
    // Socket auth: token must be provided by client.
    io.use((socket, next) => {
        const tokenFromAuth = socket.handshake.auth?.token;
        const authHeader = socket.handshake.headers?.authorization;
        const tokenFromHeader = typeof authHeader === "string" && authHeader.startsWith("Bearer ")
            ? authHeader.slice("Bearer ".length).trim()
            : undefined;
        const token = tokenFromAuth || tokenFromHeader;
        if (!token)
            return next(new Error("Unauthorized"));
        try {
            const user = (0, jwt_1.verifyAccessToken)(token);
            socket.data.userId = user.userId;
            const dbUser = (0, usersRepo_1.getUserById)(user.userId);
            socket.data.username = dbUser?.username ?? `user_${user.userId}`;
            return next();
        }
        catch {
            return next(new Error("Unauthorized"));
        }
    });
    io.on("connection", (socket) => {
        (0, socketHandlers_1.registerSocketHandlers)(io, socket);
    });
    httpServer.listen(env_1.env.PORT, "0.0.0.0", () => {
        console.log(`Draw&Guess backend running on http://localhost:${env_1.env.PORT}`);
    });
}
main().catch((e) => {
    console.error(e);
    process.exit(1);
});
