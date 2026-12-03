import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import AdminOnly from './admin-only'
import PlayerNav from '../_components/player-nav'
import { AlertIcon, ChevronDownIcon, MapPinIcon } from '../_components/icons'

// 使用說明：玩家常見問題 + 管理員操作流程（純靜態頁）
// 管理員操作流程只在管理員帳號登入時顯示（AdminOnly 在瀏覽器確認身分）
// 功能規則改了要記得同步更新這裡

export const metadata: Metadata = {
    title: '使用說明｜遊戲王群組團購',
}

function Q({ q, children }: { q: string; children: ReactNode }) {
    return (
        <details className="group bg-white rounded-2xl shadow-sm">
            <summary className="cursor-pointer list-none flex justify-between items-center gap-2 px-4 py-3.5 font-bold text-sm">
                <span>{q}</span>
                <ChevronDownIcon size={18} className="shrink-0 text-gray-500 group-open:rotate-180 transition-transform" />
            </summary>
            <div className="px-4 pb-4 text-sm text-gray-700 space-y-2 leading-relaxed">{children}</div>
        </details>
    )
}

function Step({ n, title, where, children }: { n: number; title: string; where: string; children: ReactNode }) {
    return (
        <li className="bg-white rounded-2xl shadow-sm p-4 space-y-2">
            <div className="flex items-baseline gap-2">
                <span className="shrink-0 w-7 h-7 rounded-full bg-slate-800 text-white text-sm font-bold flex items-center justify-center">
                    {n}
                </span>
                <span className="font-bold">{title}</span>
            </div>
            <p className="flex items-start gap-1 text-xs text-gray-600">
                <MapPinIcon size={14} className="shrink-0 mt-px" />
                <span>{where}</span>
            </p>
            <div className="text-sm text-gray-700 space-y-1 leading-relaxed">{children}</div>
        </li>
    )
}

const Warn = ({ children }: { children: ReactNode }) => (
    <p className="flex items-start gap-1.5 text-amber-800 bg-amber-50 rounded-lg px-2 py-1.5">
        <AlertIcon size={16} className="shrink-0 mt-0.5" />
        <span>{children}</span>
    </p>
)

export default function HelpPage() {
    return (
        <main className="min-h-screen bg-gray-100 pb-24 text-gray-800">
            {/* 跟大廳同樣的淺色頁首；回大廳在底部導覽 */}
            <header className="bg-white border-b border-gray-200 px-4 pt-4 pb-3 sticky top-0 z-10 typing-static">
                <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <h1 className="text-lg font-black scroll-line">使用說明</h1>
                        <p className="text-xs text-gray-600 scroll-line">常見問題與操作說明</p>
                    </div>
                    {/* 管理員、助手多一個回後台（從後台點「說明」進來時不用先繞回大廳） */}
                    <AdminOnly>
                        <Link href="/admin" className="shrink-0 text-xs font-bold text-white bg-slate-800 px-3 py-2 rounded-lg hover:bg-slate-900">
                            ← 後台
                        </Link>
                    </AdminOnly>
                </div>
            </header>

            <div className="max-w-2xl mx-auto p-4 space-y-8">
                <AdminOnly>
                    <nav className="grid grid-cols-2 gap-3 text-sm font-bold">
                        <a href="#player" className="bg-white rounded-2xl shadow-sm py-3 text-center">
                            玩家常見問題
                        </a>
                        <a href="#admin" className="bg-white rounded-2xl shadow-sm py-3 text-center">
                            管理員操作流程
                        </a>
                    </nav>
                </AdminOnly>

                {/* 玩家 */}
                <section id="player" className="space-y-3 scroll-mt-24">
                    <h2 className="text-lg font-bold px-1">玩家常見問題</h2>

                    <Q q="怎麼開始？">
                        <p>在大廳按「LINE 登入」，第一次登入後要等管理員核准，核准後就能下單。</p>
                        <p>等待核准時，大廳會顯示你的 LINE 名稱，請在群組告訴管理員這個名稱，方便管理員找到你的帳號。</p>
                        <p>大廳列出目前開放的卡盒，點「進入預購」選卡。</p>
                    </Q>

                    <Q q="為什麼從 LINE 點開會跳到 Safari？">
                        <p>
                            在 LINE 裡打開，一切回聊天室回訊息，畫面就會被關掉、選到一半的卡也會不見，所以會自動改用手機的瀏覽器（iPhone 是 Safari）打開。
                        </p>
                        <p>第一次在瀏覽器要登入：按「LINE 登入」後會跳到 LINE App，按一下「允許」就回來了，之後會記住。</p>
                        <p>如果沒有自動跳過去，畫面上方會有提示，請點右下角「⋯」→「用預設瀏覽器開啟」。</p>
                    </Q>

                    <Q q="選到一半的卡會不見嗎？">
                        <p>不會。還沒送出的卡會記在這台手機上，畫面被關掉或重新整理後，再打開同一盒會自動帶回來（一天內有效）。</p>
                        <p>不要的話把張數調回 0 即可。截單、公布配卡等階段變了之後，之前選的不會帶回來。</p>
                    </Q>

                    <Q q="畫面太亮？可以換深色嗎？">
                        <p>到下方「我的訂單」，最下面有「深色模式」開關，只會改這台手機。</p>
                    </Q>

                    <Q q="怎麼下單？號碼牌是什麼？">
                        <p>在卡盒頁按「＋」選張數，按下方「送出」。每送出一次會拿到一個<strong>號碼牌</strong>，同一次送出的卡共用同一個號碼。</p>
                        <p>開盒後，同一張卡依<strong>號碼牌由小到大</strong>分配，開出幾張就給前幾位，所以越早送出越前面。</p>
                    </Q>

                    <Q q="預購、加購、剩卡加購有什麼不同？">
                        <p>
                            <strong>預購</strong>：截單前下的單。
                        </p>
                        <p>
                            <strong>加購</strong>：截單後到公布配卡前還能下單，號碼牌接在預購後面，配卡時排在所有預購之後。
                        </p>
                        <p>
                            <strong>剩卡加購</strong>：公布配卡後，開出有剩的卡開放購買，先搶先得，買到就直接算配到。
                        </p>
                    </Q>

                    <Q q="想取消或退卡怎麼辦？">
                        <p>
                            到下方導覽的「我的訂單」，點進那個卡盒、在那張卡按「退卡」，可以選張數。按鈕旁的小字會告訴你是「立即生效」還是「需審核」。同一張卡有多個號碼牌時，會先處理排在最後面的。
                        </p>
                        <p>要退好幾種卡時，按上方的「申請退卡（多項）」，每一項選好張數後一次送出；審核中的申請也可以按「全部撤回」一次撤回。</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li>截單前：退卡立即生效。之後重新下單會排到最後。</li>
                            <li>加購期間：加購的卡退卡立即生效；預購的卡退卡需審核。</li>
                            <li>公布配卡後：只有配到的卡要退，退卡需審核。</li>
                            <li>價格定版後：覺得價格太高要退，請在定版當天 23:59 前申請；過了期限就不能自己申請，請聯絡管理員。</li>
                            <li>申請退卡要等管理員核准；已配到的卡退回後會遞補給排在後面的其他玩家（不會補回給你自己）。</li>
                            <li>結帳後就不能再退卡，有問題請聯絡管理員。</li>
                        </ul>
                    </Q>

                    <Q q="為什麼有些退卡立即生效，有些要管理員同意？">
                        <p>要看退掉這張卡會不會影響管理員或其他群友：</p>
                        <ul className="list-disc pl-5 space-y-1">
                            <li>
                                <strong>截單前（立即生效）</strong>：還在收單，管理員還沒依需求決定要開幾盒，退了不影響其他人。
                            </li>
                            <li>
                                <strong>加購期間的加購卡（立即生效）</strong>：加購排在所有預購後面、還沒配卡，退了只影響你自己的排隊。
                            </li>
                            <li>
                                <strong>加購期間的預購卡（需審核）</strong>：截單時的預購張數是管理員訂貨、開盒的依據，截單後退掉可能讓管理員多買、多開，要由管理員評估。
                            </li>
                            <li>
                                <strong>公布配卡後配到的卡（需審核）</strong>：卡已經分到你名下，退回會遞補給排在後面的群友或變成剩卡，要由管理員處理。
                            </li>
                        </ul>
                    </Q>

                    <Q q="為什麼金額寫「預估」？什麼時候可以結帳？">
                        <p>管理員還在定價時，金額只是預估，可能會變。要等兩件事都完成才能結帳：</p>
                        <ol className="list-decimal pl-5 space-y-1">
                            <li>管理員公布配卡結果（知道你實際配到哪些卡）</li>
                            <li>管理員把價格<strong>定版</strong></li>
                        </ol>
                        <p>可以結帳時，「我的訂單」下方會出現「確認結帳」。結帳後金額鎖定，之後漲價不影響你。</p>
                    </Q>

                    <Q q="結帳後要怎麼付款？">
                        <p>
                            這裡的「結帳」是<strong>確認要付的金額</strong>，網站本身不收款。付款方式（例如轉帳帳號、面交）請依管理員在群組的公告，
                            付款後由管理員確認。
                        </p>
                    </Q>

                    <Q q="沒配到的卡怎麼辦？">
                        <p>
                            開出的張數不夠時，號碼牌比較後面的會沒配到。公布配卡後，「我的訂單」會另外列出「❌ 沒配到的卡」，
                            <strong>沒配到的卡不用付錢</strong>，也不用退。
                        </p>
                        <p>之後如果有人退卡，或管理員又開出同一張卡，會依號碼牌順序遞補，補到時會自動出現在配到的卡裡。</p>
                    </Q>

                    <Q q="結帳後又買了剩卡，要怎麼付？">
                        <p>原本的結帳不變（已付的卡維持鎖定）。新買的剩卡要在「我的訂單」按「<strong>補結帳</strong>」，金額會另外記一筆補繳，付款後由管理員確認。</p>
                    </Q>

                    <Q q="結帳後收到退款通知？">
                        <p>如果管理員結帳後降價，「我的訂單」會出現一筆「退款」。收到管理員退給你的錢後，請按「已收到」。</p>
                        <p>如果有「補繳」，付款後由管理員確認，你不用按。</p>
                    </Q>

                    <Q q="卡盒顯示「已結團」？">
                        <p>管理員已經結束這盒的團購。還沒結帳的話可以照常結帳，但不能再下單、取消或退卡。</p>
                    </Q>

                    <Q q="畫面顯示「系統維護中」？">
                        <p>管理員正在處理系統問題或更新，暫停下單、結帳與退卡，維護時間會在群組公告。</p>
                        <p>維護結束後頁面會自動重新整理，登入狀態會保留，不用重新登入。</p>
                    </Q>
                </section>

                {/* 管理員（只有管理員帳號看得到） */}
                <AdminOnly>
                    <section id="admin" className="space-y-3 scroll-mt-24">
                        <h2 className="text-lg font-bold px-1">管理員操作流程</h2>
                        <p className="text-sm text-gray-600">一盒團購照下面的順序走。有些步驟做了之後就不能回頭，請留意黃色的注意事項。</p>

                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 text-sm text-gray-700 space-y-2 leading-relaxed">
                            <p>
                                <strong>流程提醒</strong>：後台首頁選了卡盒後，上方有 5 個步驟（匯入卡表 → 公開預購 → 截單 → 開盒配卡 → 定價定版），
                                藍色是目前這一步、綠色 ✓ 是完成、黃色 ! 是完成過但又有要處理的地方（例如定版後才有人訂到的品項還沒定價）；
                                虛線框標「可先做」的是還沒輪到但可以先做（例如截單後先定價）；已公開但還沒到開放時間時，「公開預購」標「等待開放」、不打勾。下方會寫下一步要做什麼，點了直接過去。
                            </p>
                            <p>
                                <strong>群友現在看得到嗎</strong>：後台首頁的卡盒面板裡有一行直接寫群友那邊的狀況，例如「🟢 群友可以預購，12/10 23:59 截單」、
                                「🔵 群友還看不到，12/5 20:00 自動開放」、「⚪ 群友看不到：還沒公開」，不用記狀態標籤的意思。
                            </p>
                            <p>
                                <strong>目前在哪一盒</strong>：進到卡盒的功能頁後，頁首最上面是「目前卡盒」面板（大字代號、狀態、名稱，底色跟狀態一樣），
                                點一下可以搜尋、切換到別盒的<strong>同一個功能頁</strong>，不用回首頁。下面那排格子是這盒的各個功能。
                            </p>
                        </div>

                        <ol className="space-y-3">
                            <Step n={1} title="新增卡盒" where="後台首頁 → 卡盒清單旁「＋ 新增」">
                                <p>填代號、名稱、發售日、預購開放與截止時間。建立後是「準備中」，玩家看不到。</p>
                                <Warn>卡盒代號建立後不能修改。</Warn>
                            </Step>
                            <Step n={2} title="匯入卡表" where="卡盒設定 → 匯入卡表／卡片管理">
                                <p>
                                    在「找 wiki 卡盒頁面」輸入卡號「-」前面那段（卡號 IMPH-JP001 就輸入 IMPH）按「搜尋」，點選找到的卡盒頁面，
                                    再按「讀取並預覽」，會自動讀出卡號、日文卡名、稀有度，並查詢中文卡名；確認預覽、需要時修改中文名後按「匯入」。
                                    搜尋也可以輸入卡盒的英文或日文名稱；找不到時可以直接貼遊戯王カードWiki 的卡盒網址，
                                    讀取失敗時可以把 wiki 的收錄卡片清單複製貼上，也可以貼 JSON。
                                </p>
                                <p>
                                    重新匯入已有的卡盒時，<strong>已有中文名的卡預設保留原本的中文名</strong>（例如手動修正過的譯名）。
                                    讀取前可以勾選「改用這次讀到的中文名」；預覽裡和讀到的不同的卡會以黃底標示，可全部或逐張切換，匯入前的確認視窗會列出會被覆蓋、清除的中文名。
                                </p>
                                <p>
                                    也可以在「卡片管理」逐張新增、編輯（含中文卡名）、刪除，或勾選多張「批次刪除」（例如匯錯卡表）。
                                    同卡號再匯入會更新卡名、補上新稀有度；同一種稀有度寫法不同（例：Secret 與 SER）會沿用原本的品項，不會多出一個。
                                </p>
                                <p>匯入前的確認視窗會寫出「匯入到：代號 名稱」；卡號開頭跟卡盒代號不同（例如在 1307 盒匯入 1308 的卡表）時會變成紅色警告，請確認沒有匯錯盒。</p>
                                <Warn>有人訂過的稀有度不能移除，有訂購紀錄的卡不能刪除（批次刪除時會略過並列出）。</Warn>
                            </Step>
                            <Step n={3} title="公開給玩家" where="卡盒設定 → 最上方「🚀 公開給玩家」">
                                <p>至少要有一張卡。開放時間還沒到時，玩家在大廳看不到此卡盒，時間到才會自動出現。還沒有人下單前可以取消公開。</p>
                            </Step>
                            <Step n={4} title="預購期間" where="後台首頁 → 👥 會員管理、📋 訂購明細">
                                <p>新玩家登入後要在「會員管理」核准才能下單。「訂購明細」可依會員、號碼牌查看訂單，必要時取消某張卡。</p>
                                <Warn>有人下單後，開放時間就不能改；截止時間只能在截單前延後或設為現在。</Warn>
                            </Step>
                            <Step n={5} title="截單與加購" where="卡盒設定 → 卡盒資料（調整截止時間）">
                                <p>截止時間一到自動變成加購期間，玩家仍可加購，號碼牌排在預購之後。</p>
                            </Step>
                            <Step n={6} title="開盒、公布配卡" where="後台首頁 → 🎴 開盒配卡">
                                <p>填每個品項實際開出的張數，按「公布配卡」，系統依號碼牌自動分配。公布後開出有剩的卡會開放剩卡加購。沒人訂的品項也能填開出張數，全部算剩卡。</p>
                                <p>
                                    加速：按「⚡ 未填的帶入需求張數」先全部填成需求張數（黃色＝預填），再改開出不一樣的；張數正確的按「✓ 正確」。
                                    公布前如果還有沒確認的預填會提醒。
                                </p>
                                <p>「無人訂購」可以用「⚡ 依稀有度批次填開出張數」（例：N 全部 12、R 全部 4），一樣標黃色預填，再逐項改。</p>
                                <Warn>
                                    預填等於剛好夠分、沒有剩卡：開出比較少的一定要改，開出比較多要拿去賣的，記得補上實際張數。
                                    還有沒確認的預填時，露天上架頁會提醒（避免上架張數比手上的卡多）。
                                </Warn>
                                <p>
                                    同一品項再開盒：按「📦 追加開盒」，每一行只填這次新開出幾張（+N，也可依稀有度批次追加），存檔時加到原本的張數上，原本的紀錄不動。
                                    已公布配卡時，新開出的卡會先依號碼牌補給還在排隊的群友（已結帳、退過這張卡的不補），補完剩下的才變剩卡。
                                    一次追加很多項時，建議先關閉「群內剩卡加購」，追加完再打開，避免群友在追加途中搶剩卡。
                                </p>
                                <p>之前一鍵預填的張數如果早就核對過，可以按「✓ 全部確認為正確」一次清掉黃色標記（張數不變）。</p>
                                <p>公布後要調低開出張數必須填原因，這張卡有沒配到的群友會在「我的訂單」看到（全部都配到的群友不受影響，看不到）。</p>
                                <Warn>已經有玩家結帳後，就不能重新公布配卡。</Warn>
                            </Step>
                            <Step n={7} title="定價" where="後台首頁 → 💰 定價與費用 → 定價">
                                <p>可用「批量定價」依稀有度一次填價格，或用上方搜尋（打卡號後幾碼、卡名，或點稀有度快捷）跳到某張卡改價，最後按「儲存價格」。</p>
                                <p>
                                    想參考行情時，按卡號旁的「🔍 露天」會在新分頁打開露天搜尋（用卡號、價格由低到高），查完切回來填；
                                    「📋」可以複製卡號，自己換關鍵字搜尋。在 LINE 裡點開時會改用手機的瀏覽器開啟露天。
                                </p>
                            </Step>
                            <Step n={8} title="定版價格" where="定價與費用 → 最上方「🔒 定版價格」">
                                <p>截單後、有人訂購的品項都定價後才能定版。<strong>定版後玩家才能結帳。</strong></p>
                                <p>群友的退卡申請期限是定版當天 23:59，建議公布配卡後再定版，讓群友先看到自己配到哪些卡。</p>
                                <p>定版後還沒定價的剩卡可以直接定價（不用填原因），定價前玩家不能購買。</p>
                                <Warn>
                                    有玩家結帳後就不能解除定版。要改價請按該品項的「改價」，填原因並選類型：
                                    「修正價格」（訂錯價）降價時自動為已結帳的玩家記一筆退款；「行情調整」（折舊跌價、上調）已結帳的不退款，
                                    還沒結帳的玩家在「我的訂單」會看到調整說明。漲價都不向已結帳的玩家補收。
                                </Warn>
                            </Step>
                            <Step n={9} title="分卡" where="後台首頁 → 📋 分卡清單（公布配卡後）">
                                <p>依會員、號碼牌列出配到的卡，同卡合併成「× 張數」，照著分卡即可，可搜尋會員或卡號。</p>
                                <p>
                                    多人一起分卡時，用最上方「👥 分卡分組連結」：填要切成幾組，系統把配到卡的群友依編號（#1、#2…）依人數平均切成連續範圍，
                                    每組一個免登入的唯讀連結，複製到 LINE 給幫忙的人，口頭說好誰分第幾組。連結裡每位群友的卡依卡號排序，維護模式開著時也能看。
                                </p>
                                <p>
                                    產生連結後編號就固定。之後才買的剩卡（含管理員代加）不會加進原本的組，一律列在「🕐 後來加的」，各組分完最後再拿；
                                    新的人接在最後一號。現場有人要多買剩卡，用「🛍️ 代加剩卡」或會員旁的「＋ 代加」替他加入（只限公布配卡後，規則和自己買剩卡一樣）。
                                </p>
                                <Warn>連結當天 23:59 失效；改組數要「重新產生」，舊連結會全部失效、編號重新排。重新公布配卡時連結會自動失效，要重新產生。</Warn>
                            </Step>
                            <Step n={10} title="退卡申請" where="後台首頁 → ↩️ 退卡申請（卡盒清單上會標「退卡 N」，按鈕也會顯示數字）">
                                <p>核准後該卡取消；已配到的卡會自動遞補給同品項下一位號碼牌（跳過退卡的本人），沒有其他人排隊就變成剩卡。</p>
                                <p>申請依群友分組，同一品項多張合併成一列：可以按「全部核准／全部駁回」一次處理整位群友，也可以只處理其中一項。</p>
                                <p>
                                    <strong>代為退卡</strong>：群友沒有自己申請（例如過了定版當天 23:59 的退卡期限，在 LINE 上告知、你也同意）時，
                                    用同一頁的「代為退卡」：選群友 → 選每個品項要退幾張（先退排在最後面的號碼牌）→ 選「遞補」或「不遞補」→ 填原因。
                                </p>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li>遞補：跟核准退卡一樣，補給下一位排隊的群友，沒人排隊就變剩卡。</li>
                                    <li>不遞補：直接變成剩卡（群內剩卡加購、露天導出），排隊的人維持排隊。</li>
                                </ul>
                                <Warn>已結帳的卡不能退，要退錢請到財務「新增退款」。有審核中申請的卡請直接審核。</Warn>
                            </Step>
                            <Step n={11} title="財務：催結帳、退款與補收" where="後台頁首 → 💵 財務（紅色數字＝待退款／待補收筆數；⏰＝有超過 7 天沒結帳或沒處理的）">
                                <p>依要做的事分成幾個分頁，分頁上標數量：</p>
                                <p>
                                    <strong>催結帳</strong>：定版超過 7 天還沒按結帳的群友。結帳要群友自己按，這裡只能「複製提醒」貼到群組催。
                                </p>
                                <p>
                                    <strong>退款・補收</strong>：還欠哪位群友多少（退款）、哪位群友還欠多少（補收）。錢交付後按「已退款／已收到」，可填備註（例如轉帳末五碼）。玩家也可以自己按「已收到」退款。
                                </p>
                                <p>需要額外退款或補收時，用「新增退款／補收」。</p>
                            </Step>
                            <Step n={12} title="剩卡上露天（選用）" where="後台首頁 → 🛒 露天批量上架">
                                <p>匯出剩卡為 ruten_auction_new.csv。露天價可用公式（群友價 × 倍率 + 加價）、個別指定，或用「⚡ 批次設定露天價」依稀有度一次填入，不影響群友價。每張卡也有「🔍 露天」可以查目前行情。</p>
                                <Warn>開團中的卡盒要公布配卡後才能導出（群友還能加購或取消，張數會變）。</Warn>
                                <p>
                                    剩卡轉上露天時，可以關閉「群內剩卡加購」（露天上架頁上方或卡盒設定），避免兩邊重複賣出；群內加購還開著時按導出，
                                    會先問要「關閉群內加購再導出」還是「兩邊都賣」。之後可以重新開放，但露天已賣掉的卡要先到開盒配卡調低開出張數。
                                    關閉後管理員仍可代加。
                                </p>
                            </Step>
                            <Step n={13} title="結團（封存）" where="卡盒設定 → 📁 封存">
                                <p>封存後大廳不再顯示，玩家只能結帳。之後可以「重新開團」。</p>
                                <Warn>有退卡申請還沒審核時不能封存。建錯的卡盒（沒人下過單）可以直接「刪除卡盒」；有人下過單只能封存。</Warn>
                            </Step>
                        </ol>

                        <h3 className="font-bold pt-2">🛒 不開團、只上露天</h3>
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 text-sm space-y-2">
                            <p>不開團給群友、只用這裡整理露天上架時，卡盒全程維持<strong>準備中</strong>，不要按「公開給玩家」：</p>
                            <ol className="list-decimal pl-5 space-y-1 text-gray-600">
                                <li>新增卡盒、匯入卡表（同上方步驟 1、2）。</li>
                                <li>
                                    🎴 開盒配卡：在「無人訂購」填每個品項開出的張數（可先用「⚡ 依稀有度批次填」再逐項改），按「儲存張數」（不用、也不能公布配卡）。
                                </li>
                                <li>🛒 露天批量上架：數量 = 開出張數。用「⚡ 批次設定露天價」或逐張填露天價（可按「🔍 露天」查行情），再導出 CSV。</li>
                            </ol>
                            <p className="text-gray-600">
                                之後想改成開團，再到卡盒設定「公開給玩家」即可，照一般流程走。導出過露天的卡盒公開前會提醒：
                                請先到開盒配卡把露天已賣掉的張數扣掉，否則可能配給群友。
                            </p>
                        </div>

                        <h3 className="font-bold pt-2">👥 會員管理</h3>
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 divide-y text-sm">
                            {[
                                ['停用', '一般退群、不再參加用這個。帳號保留，帳務上看得到是誰，之後可以再核准（停用與重新核准只有管理員能做，助手只能核准待審核的會員）。'],
                                ['刪除', '只限沒下過單、也沒有後台操作紀錄的帳號（例如陌生人、測試帳號），整筆刪除。'],
                                [
                                    '清除個資',
                                    '只在本人要求刪除資料時用。名稱改為「已刪除會員 #編號」、清掉暱稱與 LINE 帳號，訂單與帳務保留；參加過的卡盒都封存、帳都結清後才能清除。',
                                ],
                                ['批次清除', '一次刪除待審核超過約 2 個月、沒下過單的帳號。'],
                                [
                                    '管理員與助手',
                                    '管理員可以把已核准的會員「設為助手」或「設為管理員」，也能互換或「改回一般會員」。助手處理日常工作：開盒配卡、公布配卡、分卡、退卡審核與代為退卡、代加剩卡、記帳結清、露天上架，以及核准新會員、改暱稱；卡盒設定與卡表、定價與定版、剩卡群內停售、停用 / 刪除會員、設定角色、維護模式只有管理員能做。',
                                ],
                                [
                                    '改回一般會員',
                                    '管理員或助手要先改回一般會員，才能停用、刪除或清除個資。不能改自己的角色；寫在環境變數 ADMIN_LINE_USER_IDS 的管理員（店主）要先從 Vercel 環境變數移除。',
                                ],
                            ].map(([q, a]) => (
                                <div key={q} className="px-4 py-3">
                                    <div className="font-bold">{q}</div>
                                    <div className="text-gray-600">{a}</div>
                                </div>
                            ))}
                        </div>

                        <h3 className="font-bold pt-2">🛠️ 系統維護</h3>
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 text-sm space-y-2">
                            <p>
                                維護模式會讓<strong>整個網站</strong>暫停，比較像緊急煞車。一般的開盒配卡、定價、改價<strong>不需要開</strong>：
                                卡盒本身有保護（定版前不能結帳；改價、結帳、退卡、下單會依序處理，不會算錯），其他卡盒也不受影響。
                            </p>
                            <p>適合開啟的時機：</p>
                            <ul className="list-disc pl-5 space-y-1 text-gray-600">
                                <li>發現系統異常（例如剩卡、金額算錯），需要大家先停手，修好再開放</li>
                                <li>部署有風險的新版本，想先自己測一輪再開放</li>
                                <li>要直接修改資料庫的資料，不希望有人同時操作</li>
                            </ul>
                            <p>
                                只想暫停某一盒：用卡盒設定的截止時間「設為現在」停止預購 / 加購，或關閉「群內剩卡加購」停止剩卡購買。
                            </p>
                            <p>
                                開啟方式：<strong>後台的「🛠️ 系統」分頁 →「🛠️ 系統維護」</strong>（只有管理員看得到），並填寫維護說明（例：系統修正中，預計 22:00 結束）。
                            </p>
                            <ul className="list-disc pl-5 space-y-1 text-gray-600">
                                <li>開啟後數秒內，除了管理員以外的人每一頁都會看到「系統維護中」，無法下單、結帳、退卡。</li>
                                <li>會員不會被登出，維護結束後頁面會自動重新整理。</li>
                                <li>維護期間後台每一頁上方會顯示提醒，做完記得點提醒上的「前往關閉」或到「系統」分頁「結束維護」。</li>
                                <li>維護時間請事先在群組公告。</li>
                            </ul>
                        </div>

                        <h3 className="font-bold pt-2">📜 操作紀錄</h3>
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 text-sm space-y-2">
                            <p>
                                <strong>後台的「🛠️ 系統」分頁 →「📜 操作紀錄」</strong>（只有管理員看得到）：誰在什麼時候做了什麼，
                                例如公布配卡、改價、核准退卡、代加剩卡、改會員角色。
                            </p>
                            <ul className="list-disc pl-5 space-y-1 text-gray-600">
                                <li>可以依卡盒、操作人、群友、分類篩選；預設只列後台的操作，勾「包含群友的操作」才會列出群友自己的下單、結帳、申請退卡等。</li>
                                <li>
                                    <strong>追蹤某位群友</strong>：「群友」選他，就會列出他的每一次下單（號碼牌、品項與張數）、取消、退卡、結帳，以及後台替他做的操作，依時間排列。
                                    網路不穩重送同一張單時會記成「重送下單（未重複建立）」，代表系統有擋下來、沒有多建立號碼牌。
                                </li>
                                <li>「下載 CSV」會依目前的篩選條件下載，可以用 Excel 開。</li>
                                <li>
                                    紀錄保留 1 年，超過的每天自動清除；下單紀錄與計算會用到的紀錄（公布配卡、剩卡、退卡遞補、改價說明等）不會清除。
                                    快要清除前一個月，後台首頁與操作紀錄頁會提醒，想留存的話先下載（篩選選「全部」並勾「包含群友的操作」可以下載全部）。
                                </li>
                            </ul>
                        </div>

                        <h3 className="font-bold pt-2">常見卡關</h3>
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 divide-y text-sm">
                            {[
                                ['玩家說不能結帳', '確認：已公布配卡、價格已定版、配到的卡都有定價、沒有審核中的退卡申請。'],
                                ['不能刪除卡盒或卡片', '已經有人下過單（含已取消）。卡盒請改用封存；卡片可以編輯但不能刪。'],
                                ['不能刪除會員', '下過單的請改用「清除個資」或「停用」；有後台操作紀錄的只能停用；管理員或助手要先「改回一般會員」。'],
                                ['玩家說畫面一直顯示系統維護中', '到後台「🛠️ 系統」分頁確認是否還在維護中，按「結束維護」。'],
                                ['不能解除定版', '已經有人結帳。請用各品項的「改價」，系統會自動處理退款。'],
                                ['公開或修改後前台沒看到', '重新整理頁面；玩家端最多約 30 秒會自動更新。'],
                                ['不能封存', '還有退卡申請沒審核，請先到「退卡申請」處理。'],
                            ].map(([q, a]) => (
                                <div key={q} className="px-4 py-3">
                                    <div className="font-bold">{q}</div>
                                    <div className="text-gray-600">{a}</div>
                                </div>
                            ))}
                        </div>
                    </section>
                </AdminOnly>

                <p className="text-center text-xs text-gray-400 space-x-3">
                    <Link href="/terms" className="hover:underline">使用條款</Link>
                    <Link href="/privacy" className="hover:underline">隱私權政策</Link>
                </p>
            </div>
            {/* 底部導覽（伺服器渲染的頁面不知道登入身分：不標紅色數字、不顯示後台，管理員從上方「← 後台」回去） */}
            <PlayerNav active="help" />
        </main>
    )
}
