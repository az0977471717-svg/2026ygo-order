// CSV 產生：開頭加 UTF-8 BOM，Excel 直接開中文不會亂碼；換行用 CRLF
// 含逗號、雙引號、換行的欄位用雙引號包起來，雙引號重複一次
// 以 = + - @ 開頭的欄位前面加單引號，避免 Excel 當成公式執行（CSV injection）

const FORMULA_START = /^[=+\-@\t\r]/

function cell(value: unknown): string {
    let s = value === null || value === undefined ? '' : String(value)
    if (FORMULA_START.test(s)) s = `'${s}`
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: unknown[][]): string {
    return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}
