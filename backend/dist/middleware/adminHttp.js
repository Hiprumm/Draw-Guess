"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireAdmin = requireAdmin;
const env_1 = require("../lib/env");
const usersRepo_1 = require("../db/usersRepo");
function requireAdmin(req, res, next) {
    const user = req.user;
    if (!user?.userId)
        return res.status(401).json({ message: "Unauthorized" });
    const dbUser = (0, usersRepo_1.getUserById)(user.userId);
    if (!dbUser)
        return res.status(401).json({ message: "User not found" });
    const isAdmin = env_1.env.ADMIN_USERNAMES.includes(dbUser.username);
    if (!isAdmin)
        return res.status(403).json({ message: "Admin privilege required" });
    req.adminUser = dbUser;
    return next();
}
