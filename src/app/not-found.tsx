import Link from 'next/link'
import ErrorScreen, { primaryButton } from './_components/error-screen'

// 打錯網址、卡盒代號不存在（notFound()）時的中文頁面
export default function NotFound() {
    return (
        <ErrorScreen
            icon="🔍"
            title="找不到這個頁面"
            actions={
                <Link href="/" className={primaryButton}>
                    回大廳
                </Link>
            }
        >
            <p>網址可能打錯了，或這個卡盒已經不在大廳。</p>
            <p>如果是店長貼的連結，請在群組問一下店長。</p>
        </ErrorScreen>
    )
}
