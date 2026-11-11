import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import MaintenanceWatcher from "./maintenance-watcher";
import { DialogHost } from "./_components/dialog";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "遊戲王群組預購",
  description: "遊戲王卡片群組預購與號碼牌系統",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="zh-Hant"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        {/* 系統維護狀態檢查：進入 / 結束維護時自動重新整理 */}
        <MaintenanceWatcher />
        {/* 頁面自己畫的確認 / 提示視窗（取代瀏覽器內建視窗，不會顯示網址） */}
        <DialogHost />
      </body>
    </html>
  );
}
