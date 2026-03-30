import { create } from "zustand";

type AuthUser = { userId: number; username: string };

type AuthState = {
  token: string | null;
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  initFromStorage: () => void;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => void;
};

export const useAuthStore = create<AuthState>((set) => ({
  token: null,
  user: null,
  loading: false,
  error: null,

  initFromStorage: () => {
    const token = localStorage.getItem("dg_token");
    const userRaw = localStorage.getItem("dg_user");
    if (token && userRaw) {
      try {
        const user = JSON.parse(userRaw) as AuthUser;
        set({ token, user });
      } catch {
        // ignore
      }
    }
  },

  login: async (username, password) => {
    set({ loading: true, error: null });
    const mod = await import("../lib/api");
    const { loginUser } = mod;
    const data = await loginUser(username, password);
    localStorage.setItem("dg_token", data.token);
    localStorage.setItem("dg_user", JSON.stringify({ userId: data.user.id, username: data.user.username }));
    set({ token: data.token, user: { userId: data.user.id, username: data.user.username }, loading: false });
  },

  register: async (username, password) => {
    set({ loading: true, error: null });
    const mod = await import("../lib/api");
    const { registerUser } = mod;
    const data = await registerUser(username, password);
    localStorage.setItem("dg_token", data.token);
    localStorage.setItem("dg_user", JSON.stringify({ userId: data.user.id, username: data.user.username }));
    set({ token: data.token, user: { userId: data.user.id, username: data.user.username }, loading: false });
  },

  logout: () => {
    localStorage.removeItem("dg_token");
    localStorage.removeItem("dg_user");
    set({ token: null, user: null, error: null });
  },
}));

