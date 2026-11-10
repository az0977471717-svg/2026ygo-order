import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// 單元測試：只測 src/lib 等不碰資料庫的商業邏輯（npm test）
export default defineConfig({
    resolve: {
        alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    test: {
        environment: 'node',
        include: ['src/**/*.test.ts'],
        // 時間相關的判斷依台灣時間
        env: { TZ: 'Asia/Taipei' },
    },
})
