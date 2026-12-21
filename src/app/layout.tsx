import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import MaintenanceWatcher from "./maintenance-watcher";
import { DialogHost } from "./_components/dialog";
import TypingWatcher from "./_components/typing-watcher";
import LineBrowserNotice from "./_components/line-browser-notice";
import Script from "next/script";
import { Suspense } from "react";
import { LINE_REDIRECT_SCRIPT } from "@/lib/core/line-browser";
import { PLAYER_THEME_SCRIPT } from "@/lib/core/player-theme";
import { PlayerThemeSync } from "./_components/player-theme";
import { DEFAULT_OG_IMAGE, SITE_DESCRIPTION, SITE_TITLE } from "@/lib/box/box-share";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// 分享預覽的網址基準（LINE 預覽圖要完整網址）：可用 SITE_URL 指定；沒設時用 Vercel 的正式網域，本機用 localhost
function siteUrl() {
  const raw =
    process.env.SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3100");
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

// 全站通用的分享預覽；卡盒頁另外帶盒名、代號與卡圖（app/box/[code]/page.tsx、lib/box/box-share）
export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  openGraph: { title: SITE_TITLE, description: SITE_DESCRIPTION, images: [DEFAULT_OG_IMAGE], locale: "zh_TW", type: "website" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="zh-Hant"
      // 群友端配色的 class 由下面的 script 在畫面出來前加上（伺服器渲染的 HTML 沒有），不算不一致
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* 在 LINE 內建瀏覽器打開：畫面出來前改用手機預設瀏覽器（lib/core/line-browser）；LINE 沒接手時顯示提示 */}
        <Script id="line-to-browser" strategy="beforeInteractive">
          {LINE_REDIRECT_SCRIPT}
        </Script>
        {/* 群友端配色（暖米色 / 個人深色模式）：畫面出來前加好，切換前台 / 後台時跟著更新（lib/core/player-theme） */}
        <Script id="player-theme" strategy="beforeInteractive">
          {PLAYER_THEME_SCRIPT}
        </Script>
        {/* 讀目前網址（usePathname）的元件要包在 Suspense 裡，不然預先渲染（next build）會失敗 */}
        <Suspense fallback={null}>
          <PlayerThemeSync />
        </Suspense>
        <LineBrowserNotice />
        {children}
        {/* 系統維護狀態檢查：進入 / 結束維護時自動重新整理 */}
        <MaintenanceWatcher />
        {/* 頁面自己畫的確認 / 提示視窗（取代瀏覽器內建視窗，不會顯示網址）；換頁要關舊視窗所以讀網址，要包 Suspense */}
        <Suspense fallback={null}>
          <DialogHost />
        </Suspense>
        {/* 手機打字時，固定的頁首與底部按鈕列讓出畫面（不被鍵盤和上下兩條夾住） */}
        <TypingWatcher />
      </body>
    </html>
  );
}
