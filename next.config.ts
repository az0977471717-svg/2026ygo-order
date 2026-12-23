import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// 安全標頭（所有頁面與 API）
// - X-Frame-Options / frame-ancestors：不准別的網站用 iframe 嵌入本站（防止誘騙點擊後台按鈕）
// - X-Content-Type-Options：瀏覽器不自行猜檔案類型（避免把上傳的內容當成網頁或程式執行）
// - Referrer-Policy：連到其他網站（例如露天查價）時只帶網域，不帶完整網址
// 完整的 Content-Security-Policy 容易擋到正常功能（R2 圖片、LINE 登入導向），之後需要時再加
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  /* config options here */
  // 本機 dev server 用手機連（區網 IP）時要列進來，否則開發用的檔案被擋、頁面按鈕沒反應；只影響開發模式
  // 例：PowerShell 先 $env:DEV_ORIGINS="192.168.8.176" 再 npm run dev（多個用逗號分隔）
  allowedDevOrigins: process.env.DEV_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean),
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

// 只有在建置環境有設定 SENTRY_AUTH_TOKEN 時才上傳 Source Map（還原正式環境 TypeScript 原始行號）；
// 本機開發、CI 或未啟用 Sentry 的部署（例如朋友站）會自動略過，不影響建置
const hasSentryUpload = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT);

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  sourcemaps: {
    disable: !hasSentryUpload,
    // 上傳完畢刪除產出的 .map 檔，避免把原始碼對照公開部署出去
    deleteSourcemapsAfterUpload: true,
  },
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
  },
});
