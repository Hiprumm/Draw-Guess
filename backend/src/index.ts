import dotenv from "dotenv";
dotenv.config();

import http from "http";
import express from "express";
import cors from "cors";

import cookieParser from "cookie-parser";
import helmet from "helmet";
import { Server } from "socket.io";

import { env } from "./lib/env";
import { getRedis } from "./lib/redisClient";
import { verifyAccessToken } from "./lib/jwt";
import { getUserById } from "./db/usersRepo";
import { authRoutes } from "./routes/authRoutes";
import { roomsRoutes } from "./routes/roomsRoutes";
import { leaderboardRoutes } from "./routes/leaderboardRoutes";
import { presenceRoutes } from "./routes/presenceRoutes";
import { friendsRoutes } from "./routes/friendsRoutes";
import { registerSocketHandlers } from "./sockets/socketHandlers";

const allowedOrigins = env.CLIENT_ORIGIN.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function isOriginAllowed(origin?: string) {
  if (!origin) return true;
  if (env.NODE_ENV !== "production") return true;
  return allowedOrigins.includes(origin);
}

async function main() {
  const redis = getRedis();
  redis.on("error", (err) => console.error("Redis error:", err));
  let redisOk = true;
  try {
    await redis.connect();
  } catch (e) {
    console.error(
      "Failed to connect to Redis. Please ensure Redis is running and REDIS_URL is correct.",
      "\nCurrent REDIS_URL:",
      process.env.REDIS_URL ?? "(default in env.ts)"
    );
    redisOk = false;
  }

  const app = express();
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) return callback(null, true);
        return callback(new Error(`CORS origin not allowed: ${origin ?? "unknown"}`));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRoutes);
  app.use("/api/leaderboard", leaderboardRoutes);
  app.use("/api/presence", (req, res, next) => {
    if (!redisOk) {
      return res.status(503).json({ message: "Redis not available, presence is disabled." });
    }
    return next();
  }, presenceRoutes);
  app.use("/api/rooms", (req, res, next) => {
    if (!redisOk) {
      return res.status(503).json({ message: "Redis not available, game services are disabled." });
    }
    return next();
  }, roomsRoutes);

  app.use("/api/friends", (req, res, next) => {
    if (!redisOk) return res.status(503).json({ message: "Redis not available, friends are partially disabled." });
    return next();
  }, friendsRoutes);

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) return callback(null, true);
        return callback(new Error(`Socket origin not allowed: ${origin ?? "unknown"}`));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Socket auth: token must be provided by client.
  io.use((socket, next) => {
    const tokenFromAuth = (socket.handshake.auth as any)?.token as string | undefined;
    const authHeader = socket.handshake.headers?.authorization;
    const tokenFromHeader =
      typeof authHeader === "string" && authHeader.startsWith("Bearer ")
        ? authHeader.slice("Bearer ".length).trim()
        : undefined;
    const token = tokenFromAuth || tokenFromHeader;

    if (!token) return next(new Error("Unauthorized"));

    try {
      const user = verifyAccessToken(token);
      socket.data.userId = user.userId;
      const dbUser = getUserById(user.userId);
      socket.data.username = dbUser?.username ?? `user_${user.userId}`;
      return next();
    } catch {
      return next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    registerSocketHandlers(io, socket);
  });

  httpServer.listen(env.PORT, "0.0.0.0", () => {
    console.log(`Draw&Guess backend running on http://localhost:${env.PORT}`);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

