import type { Metadata } from 'next'
import LegalPage from '../legal-page'

export const metadata: Metadata = {
    title: '使用條款｜遊戲王群組預購',
}

export default function TermsPage() {
    return (
        <LegalPage title="使用條款" updatedAt="2026-11-02">
            <p>使用本網站即表示您同意以下條款。</p>

            <section>
                <h2>一、使用資格</h2>
                <ul>
                    <li>本網站僅供群組成員使用，需以 LINE 帳號登入。</li>
                    <li>新會員須經管理員核准後才能預購。管理員可視情況停用帳號。</li>
                    <li>請勿冒用他人帳號或代他人登記，除非已與管理員確認。</li>
                </ul>
            </section>

            <section>
                <h2>二、預購規則</h2>
                <ul>
                    <li>每個卡盒有開放與截單時間，截單後即無法再登記。</li>
                    <li>登記預購不代表一定能取得商品。實際數量依到貨結果，由管理員依系統規則分配。</li>
                    <li>價格以登記當時頁面顯示的價格為準；如有調整，管理員會另行說明並註記。</li>
                    <li>付款方式、付款期限與取貨方式依群組公告為準。</li>
                </ul>
            </section>

            <section>
                <h2>三、取消與爭議</h2>
                <ul>
                    <li>截單前可在卡盒頁面自行取消號碼牌；取消後若重新登記，會排在目前所有號碼牌之後。</li>
                    <li>截單後無法自行取消，如需取消請聯絡管理員，是否接受由管理員決定。</li>
                    <li>有疑問或爭議時，以系統紀錄為主要依據，並由管理員協調處理。</li>
                </ul>
            </section>

            <section>
                <h2>四、免責聲明</h2>
                <ul>
                    <li>本網站為群組自行維護的工具，不保證服務不中斷或完全無錯誤。如遇系統異常，以管理員公告為準。</li>
                    <li>商品的發售、延期或數量異動，屬廠商或通路因素，本網站與管理員不負保證責任。</li>
                </ul>
            </section>

            <section>
                <h2>五、條款變更</h2>
                <p>本條款如有修改，會更新於本頁並標示更新日期，修改後繼續使用即視為同意。</p>
            </section>
        </LegalPage>
    )
}
