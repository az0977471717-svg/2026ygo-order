import { notFound } from 'next/navigation'
import { TEST_LOGIN_ENABLED, TEST_LOGIN_MISCONFIGURED, TEST_LOGIN_PASSCODE_REQUIRED, TEST_PASSCODE_MIN } from '@/lib/core/login-mode'
import TestLoginForm from './test-login-form'

// 測試登入頁：只在測試部署（TEST_LOGIN=true）開放，正式環境 404
// 部署後沒設通行碼（或太短）時不顯示登入表單，只顯示設定說明
export default function TestLoginPage() {
    if (!TEST_LOGIN_ENABLED) notFound()
    if (TEST_LOGIN_MISCONFIGURED) {
        return (
            <main className="min-h-screen bg-gray-50 p-6 text-gray-800">
                <div className="max-w-md mx-auto bg-white rounded-xl shadow-sm border border-amber-300 p-5 space-y-2 text-sm">
                    <h1 className="font-bold text-amber-800">🔒 測試登入已停用</h1>
                    <p>
                        這個部署開啟了測試登入（TEST_LOGIN=true），但沒有設定通行碼。沒有通行碼的話，拿到網址的人都能以管理員登入，所以先停用。
                    </p>
                    <p className="text-xs text-gray-500">
                        請到 Vercel 專案的環境變數設定 <code>TEST_LOGIN_PASSCODE</code>（至少 {TEST_PASSCODE_MIN} 字，建議用亂數），重新部署後就能使用。
                    </p>
                </div>
            </main>
        )
    }
    return <TestLoginForm passcodeRequired={TEST_LOGIN_PASSCODE_REQUIRED} />
}
