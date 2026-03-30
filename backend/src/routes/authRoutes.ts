import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcrypt";
import { createUser, getUserByUsername } from "../db/usersRepo";
import { issueAccessToken } from "../lib/jwt";
import { requireAuth } from "../middleware/authHttp";

export const authRoutes = Router();

const registerSchema = z.object({
  username: z.string().min(3).max(24).regex(/^[a-zA-Z0-9_]+$/),
  password: z.string().min(6).max(72),
});

authRoutes.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });

  const { username, password } = parsed.data;
  const existing = getUserByUsername(username);
  if (existing) return res.status(409).json({ message: "Username already exists" });

  const user = await createUser(username, password);
  const token = issueAccessToken(user.id);
  return res.json({ token, user: { id: user.id, username: user.username } });
});

const loginSchema = z.object({
  username: z.string().min(3).max(24).regex(/^[a-zA-Z0-9_]+$/),
  password: z.string().min(1).max(72),
});

authRoutes.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.flatten() });

  const { username, password } = parsed.data;
  const user = getUserByUsername(username);
  if (!user) return res.status(401).json({ message: "Invalid credentials" });

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return res.status(401).json({ message: "Invalid credentials" });

  const token = issueAccessToken(user.id);
  return res.json({ token, user: { id: user.id, username: user.username } });
});

authRoutes.get("/me", requireAuth, (req, res) => {
  const user = (req as any).user as { userId: number };
  // We don't need extra DB query for MVP; client can treat it as identity.
  return res.json({ userId: user.userId });
});

