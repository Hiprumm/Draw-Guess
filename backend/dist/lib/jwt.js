"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.issueAccessToken = issueAccessToken;
exports.verifyAccessToken = verifyAccessToken;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const env_1 = require("./env");
function issueAccessToken(userId) {
    // Keep MVP simple: rely on runtime validation; loosen TS typing for jwt.sign.
    return jsonwebtoken_1.default.sign({ userId }, env_1.env.JWT_SECRET, {
        expiresIn: env_1.env.JWT_EXPIRES_IN,
    });
}
function verifyAccessToken(token) {
    const decoded = jsonwebtoken_1.default.verify(token, env_1.env.JWT_SECRET);
    // jsonwebtoken's typing is loose; we validate shape lightly.
    if (typeof decoded !== "object" || decoded === null)
        throw new Error("Invalid token payload");
    const userId = decoded.userId;
    if (typeof userId !== "number")
        throw new Error("Invalid token userId");
    return { userId };
}
