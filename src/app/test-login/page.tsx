import { notFound } from 'next/navigation'
import { TEST_LOGIN_ENABLED, TEST_LOGIN_PASSCODE } from '@/lib/core/login-mode'
import TestLoginForm from './test-login-form'

// 測試登入頁：只在測試部署（TEST_LOGIN=true）開放，正式環境 404
export default function TestLoginPage() {
    if (!TEST_LOGIN_ENABLED) notFound()
    return <TestLoginForm passcodeRequired={TEST_LOGIN_PASSCODE.length > 0} />
}
