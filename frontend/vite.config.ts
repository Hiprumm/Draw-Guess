import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react' // 假设你用的是 react，vue 则 import vue

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // 允许外部访问
    port: 5173,
    proxy: {
      // 关键配置：将 /api 开头的请求代理到后端
      '/api': {
        target: 'http://localhost:3001', // 后端地址
        changeOrigin: true, // 修改 Host 头为 target 的 host
        secure: false,      // 如果是 https 需要配置，http 可忽略
        // rewrite: (path) => path.replace(/^\/api/, '') // 如果后端接口没有 /api 前缀，需解开此行
      }
    }
  }
})