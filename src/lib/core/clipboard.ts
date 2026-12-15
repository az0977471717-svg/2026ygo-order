// 複製文字到剪貼簿：優先用 Clipboard API；不支援時（非 https、部分內建瀏覽器）退回隱藏 textarea + execCommand
export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text)
        return true
    } catch {
        try {
            const el = document.createElement('textarea')
            el.value = text
            el.setAttribute('readonly', '')
            el.style.position = 'fixed'
            el.style.opacity = '0'
            document.body.appendChild(el)
            el.select()
            const ok = document.execCommand('copy')
            el.remove()
            return ok
        } catch {
            return false
        }
    }
}
