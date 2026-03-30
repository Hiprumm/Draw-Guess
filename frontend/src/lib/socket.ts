import { io, type Socket } from "socket.io-client";
import { getBackendUrl } from "./api";

export function createSocket(token: string) {
  const socket: Socket = io(getBackendUrl(), {
    auth: { token },
    transports: ["websocket"],
  });
  return socket;
}

