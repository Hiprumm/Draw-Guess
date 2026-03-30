# Draw & Guess Web

基于 React + TypeScript + Tailwind + Socket.IO + Express + Redis + SQLite 的多人实时“你画我猜”。

## 本地开发（推荐）

### 1) 启动 Redis
- 确保 `REDIS_URL` 指向可用 Redis（默认：`redis://localhost:6379`）
- 你可以使用 Docker：
  - `cd draw-guess`
  - `docker compose up -d redis`

### 2) 启动后端
- `cd draw-guess/backend`
- `npm install`
- `npm run dev`

后端默认监听：`http://localhost:3001`

### 3) 启动前端
- `cd draw-guess/frontend`
- `npm install`
- `npm run dev`

前端默认：`http://localhost:5173`

### 4) 测试流程（MVP）
1. 注册两个账号
2. 分别登录
3. 其中一个创建房间
4. 另一个加入同一房间
5. 房主开始游戏
6. 画家作画，其它玩家在提示下提交猜词并计分

## 环境变量

`backend/.env.example` 给出了可用项。

## Docker 部署
1. `cd draw-guess`
2. `docker compose up -d redis backend`

## 备注
MVP 已实现：登录/鉴权、房间创建与加入、回合控制、画布绘图同步、猜词判定与计分、回合结束与游戏结束展示。

## 两台主机联机步骤（推荐）

假设主机 A 运行后端 + Redis，主机 B 运行前端并连接到主机 A。

1. 主机 A：启动 Redis
   - `cd draw-guess`
   - `docker compose up -d redis`
2. 主机 A：启动后端
   - `docker compose up -d backend`
   - 后端监听 `0.0.0.0:3001`
3. 主机 A：放行防火墙端口
   - 放行入站 `TCP 3001`
4. 主机 B：启动前端并指向主机 A
   - `cd draw-guess/frontend`
   - 建议复制 `frontend/.env.example` 到 `frontend/.env`，把 `VITE_BACKEND_URL` 改成 `http://A_IP:3001`
   - `npm run dev`
5. 两边分别登录
   - A 创建房间并点击“开始游戏”
   - B 加入同一房间后进入回合

