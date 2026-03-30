import { Request, Response, NextFunction } from "express";
import { env } from "../lib/env";
import { getUserById } from "../db/usersRepo";

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user as { userId: number } | undefined;
  if (!user?.userId) return res.status(401).json({ message: "Unauthorized" });

  const dbUser = getUserById(user.userId);
  if (!dbUser) return res.status(401).json({ message: "User not found" });

  const isAdmin = env.ADMIN_USERNAMES.includes(dbUser.username);
  if (!isAdmin) return res.status(403).json({ message: "Admin privilege required" });

  (req as any).adminUser = dbUser;
  return next();
}

