import jwt from "jsonwebtoken";
import { env } from "./env";

export type JwtUser = {
  userId: number;
};

export function issueAccessToken(userId: number) {
  // Keep MVP simple: rely on runtime validation; loosen TS typing for jwt.sign.
  return (jwt as any).sign({ userId } satisfies JwtUser, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

export function verifyAccessToken(token: string): JwtUser {
  const decoded = (jwt as any).verify(token, env.JWT_SECRET);
  // jsonwebtoken's typing is loose; we validate shape lightly.
  if (typeof decoded !== "object" || decoded === null) throw new Error("Invalid token payload");
  const userId = (decoded as any).userId;
  if (typeof userId !== "number") throw new Error("Invalid token userId");
  return { userId };
}

