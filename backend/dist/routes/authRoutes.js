"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authRoutes = void 0;
const express_1 = require("express");
const zod_1 = require("zod");
const bcrypt_1 = __importDefault(require("bcrypt"));
const usersRepo_1 = require("../db/usersRepo");
const jwt_1 = require("../lib/jwt");
const authHttp_1 = require("../middleware/authHttp");
exports.authRoutes = (0, express_1.Router)();
const registerSchema = zod_1.z.object({
    username: zod_1.z.string().min(3).max(24).regex(/^[a-zA-Z0-9_]+$/),
    password: zod_1.z.string().min(6).max(72),
});
exports.authRoutes.post("/register", async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ message: parsed.error.flatten() });
    const { username, password } = parsed.data;
    const existing = (0, usersRepo_1.getUserByUsername)(username);
    if (existing)
        return res.status(409).json({ message: "Username already exists" });
    const user = await (0, usersRepo_1.createUser)(username, password);
    const token = (0, jwt_1.issueAccessToken)(user.id);
    return res.json({ token, user: { id: user.id, username: user.username } });
});
const loginSchema = zod_1.z.object({
    username: zod_1.z.string().min(3).max(24).regex(/^[a-zA-Z0-9_]+$/),
    password: zod_1.z.string().min(1).max(72),
});
exports.authRoutes.post("/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ message: parsed.error.flatten() });
    const { username, password } = parsed.data;
    const user = (0, usersRepo_1.getUserByUsername)(username);
    if (!user)
        return res.status(401).json({ message: "Invalid credentials" });
    const ok = await bcrypt_1.default.compare(password, user.passwordHash);
    if (!ok)
        return res.status(401).json({ message: "Invalid credentials" });
    const token = (0, jwt_1.issueAccessToken)(user.id);
    return res.json({ token, user: { id: user.id, username: user.username } });
});
exports.authRoutes.get("/me", authHttp_1.requireAuth, (req, res) => {
    const user = req.user;
    // We don't need extra DB query for MVP; client can treat it as identity.
    return res.json({ userId: user.userId });
});
