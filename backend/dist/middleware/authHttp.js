"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireAuth = requireAuth;
const jwt_1 = require("../lib/jwt");
function requireAuth(req, res, next) {
    const authHeader = req.header("Authorization");
    if (!authHeader)
        return res.status(401).json({ message: "Missing Authorization header" });
    const [scheme, token] = authHeader.split(" ");
    if (scheme !== "Bearer" || !token)
        return res.status(401).json({ message: "Invalid Authorization header" });
    try {
        const user = (0, jwt_1.verifyAccessToken)(token.trim());
        req.user = user;
        return next();
    }
    catch {
        return res.status(401).json({ message: "Invalid or expired token" });
    }
}
