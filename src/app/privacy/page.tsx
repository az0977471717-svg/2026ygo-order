import type { Metadata } from 'next'
import LegalPage from '../legal-page'

export const metadata: Metadata = {
    title: '隱私權政策｜遊戲王群組預購',
}

export default function PrivacyPage() {
    return (
        <LegalPage title="隱私權政策" updatedAt="2026-12-16">
            <p>
                本網站（遊戲王群組預購）為群組成員之間的卡片預購登記工具，非商業服務。以下說明我們會蒐集哪些資料，以及如何使用。
            </p>

            <section>
                <h2>一、蒐集的資料</h2>
                <ul>
                    <li><strong>LINE 帳號資料</strong>：透過 LINE 登入取得您的 LINE 使用者識別碼（user ID）與顯示名稱。我們不會取得您的密碼、好友名單、聊天內容或電子郵件。</li>
                    <li><strong>群組暱稱</strong>：店長為了對帳，可能會為您設定在群組中使用的暱稱。</li>
                    <li><strong>預購紀錄</strong>：您登記的卡盒、卡片、數量、金額、付款與分配狀態。</li>
                    <li><strong>操作紀錄</strong>：店長審核會員、調整訂單等操作會留下紀錄，以便事後查核。</li>
                </ul>
            </section>

            <section>
                <h2>二、使用目的</h2>
                <ul>
                    <li>辨識預購人身分，確認是群組成員。</li>
                    <li>處理預購登記、分配、對帳與取貨。</li>
                    <li>在發生爭議時查核紀錄。</li>
                </ul>
                <p className="mt-1.5">資料不會用於廣告，也不會出售或提供給第三方。</p>
            </section>

            <section>
                <h2>三、Cookie</h2>
                <p>
                    本網站僅使用維持登入狀態所需的 Cookie（有效期最長 30 天），以及 LINE 登入過程中防止偽造請求的暫時性 Cookie（10 分鐘）。不使用追蹤或廣告 Cookie。
                </p>
            </section>

            <section>
                <h2>四、資料保存</h2>
                <p>
                    資料存放於本網站使用的雲端主機與資料庫服務。僅店長與經授權的助手能在後台查看會員與預購資料；開盒分卡時，店長亦可能產生僅供檢視暱稱與配卡品項的分卡連結供現場協助分卡人員使用（不含聯絡方式或帳務金額）。
                </p>
            </section>

            <section>
                <h2>五、您的權利</h2>
                <p>
                    您可以隨時登出。若想查詢、更正或刪除您的資料，請在群組中聯絡店長。已完成交易的對帳紀錄，可能會在必要範圍內保留。
                </p>
            </section>

            <section>
                <h2>六、政策變更</h2>
                <p>本政策如有修改，會更新於本頁並標示更新日期。</p>
            </section>
        </LegalPage>
    )
}
