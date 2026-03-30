"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getRedis = getRedis;
const redis_1 = require("redis");
const env_1 = require("./env");
let client = null;
function getRedis() {
    if (client)
        return client;
    client = (0, redis_1.createClient)({
        url: env_1.env.REDIS_URL,
    });
    // connect is idempotent-ish; but we keep explicit connect in index.
    return client;
}
