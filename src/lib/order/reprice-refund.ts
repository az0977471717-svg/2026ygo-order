// 定版後「修正價格（CORRECTION）」的退款計算（純函式，方便單元測試）
// 逐張計算：每張的有效價 = 結帳單價 − 這張先前因改價已退的金額（order_card_tickets.refunded_amount）
// - 有效價高於新價才退，退到新價為止
// - 計算基準不超過改價前的價格（行情調整降掉的那段不補退）
// - 先前的退款只扣在當時退到的那幾張，不會吃掉之後才結帳的卡應退的錢
export type RepriceTicket = { id: number; snapshot: number; refunded: number }

export function computeTicketRefund(ticket: RepriceTicket, priceBefore: number | null, newPrice: number): number {
    const effective = ticket.snapshot - ticket.refunded
    const basis = priceBefore === null ? effective : Math.min(effective, priceBefore)
    return Math.max(0, basis - newPrice)
}

// 一筆訂單裡同一品項的卡：回傳這次總共要退的金額與每張退多少（只列有退的）
export function computeRepriceRefund({
    tickets,
    priceBefore,
    newPrice,
}: {
    tickets: RepriceTicket[]
    priceBefore: number | null
    newPrice: number
}): { total: number; perTicket: { id: number; amount: number }[] } {
    const perTicket = tickets
        .map((t) => ({ id: t.id, amount: computeTicketRefund(t, priceBefore, newPrice) }))
        .filter((t) => t.amount > 0)
    return { total: perTicket.reduce((sum, t) => sum + t.amount, 0), perTicket }
}
