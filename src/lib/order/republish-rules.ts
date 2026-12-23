// 重新公布配卡（POST /api/admin/boxes/[code]/allocation）能不能做：純函式，有單元測試
// 重新公布會把整盒依號碼牌重排，公布後才發生的事都會被打亂，所以有下面任何一項就不給重新公布：
// - 待審核的退卡申請（重排後可能落到沒配到的卡上，申請卡住）
// - 公布後退掉的卡（核准退卡、代為退卡）：重排可能把退過卡的人的另一張配回去
// - 公布後才配到的卡（遞補、剩卡加購 / 代加、調高張數補給排隊）：重排可能把別人已買到的剩卡搶走
// 公布後要調張數用「儲存張數」（調低填原因、調高自動補給排隊）或「追加開盒」，不需要重新公布
// rutenItems：有露天已賣或群內現貨賣出的預購品項數；重排可能把已經賣掉的剩卡配給群友（只是導出、露天掛著不擋）
export type RepublishFacts = { published: boolean; pendingReturns: number; returnedAfterPublish: number; addedAfterPublish: number; rutenItems?: number }

export function republishBlock(f: RepublishFacts): string | null {
    if (!f.published) return null
    const reasons = [
        f.pendingReturns > 0 && `${f.pendingReturns} 筆退卡申請待審核`,
        f.returnedAfterPublish > 0 && `${f.returnedAfterPublish} 張卡在公布後退掉了`,
        f.addedAfterPublish > 0 && `${f.addedAfterPublish} 張卡是公布後才配到的（遞補、現貨加購、調高張數）`,
        (f.rutenItems ?? 0) > 0 && `${f.rutenItems} 個品項已經在露天或群內現貨賣出、或在庫存扣減過`,
    ].filter(Boolean)
    if (reasons.length === 0) return null
    return `公布後已經有變動（${reasons.join('、')}），重新公布會打亂這些結果，不能重新公布。要調整張數請用「儲存張數」或「追加開盒」。`
}
