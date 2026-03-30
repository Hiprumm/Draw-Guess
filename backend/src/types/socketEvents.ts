export const SocketEvents = {
  // Lobby
  JOIN_ROOM: "join_room",
  LEAVE_ROOM: "leave_room",
  ROOM_CREATED: "room_created",
  ROOM_UPDATED: "room_updated",

  // Game lifecycle
  JOINED_ROOM: "joined_room",
  START_GAME: "start_game",
  ROUND_START: "round_start",
  ROUND_END: "round_end",
  GAME_OVER: "game_over",

  // Word selection (drawer-only)
  DRAWER_WORD_OPTIONS: "drawer_word_options",
  DRAWER_CHOOSE_WORD: "drawer_choose_word",

  // Canvas sync
  DRAW_BATCH: "draw_batch",
  CLEAR_CANVAS: "clear_canvas",
  GUESS_RESULT: "guess_result",
  DRAWER_WORD: "drawer_word",
  SYNC_CANVAS_REQUEST: "sync_canvas_request",
  SYNC_CANVAS_RESPONSE: "sync_canvas_response",

  // Guessing
  SUBMIT_GUESS: "submit_guess",

  // Chat / system
  CHAT_MESSAGE: "chat_message",
  GLOBAL_CHAT_MESSAGE_SEND: "global_chat_message_send",
  GLOBAL_CHAT_MESSAGE: "global_chat_message",

  // Friends / DM
  DM_SEND: "dm_send",
  DM_MESSAGE: "dm_message",
  INVITE_TO_ROOM: "invite_to_room",
  ROOM_INVITE: "room_invite",

  // Errors
  ERROR: "error",
} as const;

export type DrawAction = {
  type: "start" | "move" | "end" | "clear" | "fill";
  x?: number;
  y?: number;
  color?: string;
  lineWidth?: number;
  mode?: "draw" | "erase";
  timestamp: number;
};

