'use client'

import { useEffect } from 'react'

// 手機（觸控）打字時讓出畫面：在 <html> 標上 data-typing，CSS 用 typing-static / typing-hidden（globals.css）
// - 固定在上方的頁首改成跟著內容捲走（typing-static）、固定在下方的按鈕列暫時隱藏（typing-hidden），
//   避免鍵盤跳出來後，輸入框被上下兩條夾住擋住
// - 條件：觸控裝置、焦點在會跳出鍵盤的輸入框、而且畫面真的被鍵盤縮小了
//   （Android 按返回鍵收起鍵盤但焦點還在時，也會恢復）；離開輸入框就恢復
// 放在根 layout，前台、後台每一頁都適用

const NO_KEYBOARD = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color', 'image', 'hidden'])

function isTextInput(el: Element | null) {
    if (el instanceof HTMLTextAreaElement) return !el.readOnly
    if (el instanceof HTMLInputElement) return !el.readOnly && !NO_KEYBOARD.has(el.type)
    return el instanceof HTMLElement && el.isContentEditable
}

// 鍵盤高度通常超過 150px；比這小的差距當成網址列伸縮
const KEYBOARD_MIN_PX = 150

export default function TypingWatcher() {
    useEffect(() => {
        if (!window.matchMedia('(pointer: coarse)').matches) return
        const root = document.documentElement
        const vv = window.visualViewport

        const update = () => {
            const keyboardOpen = vv ? window.innerHeight - vv.height > KEYBOARD_MIN_PX : true
            if (isTextInput(document.activeElement) && keyboardOpen) root.dataset.typing = ''
            else delete root.dataset.typing
        }
        // focusout 時焦點可能正要移到下一格：等這一輪事件跑完再判斷
        const later = () => setTimeout(update, 0)

        document.addEventListener('focusin', update)
        document.addEventListener('focusout', later)
        vv?.addEventListener('resize', update)
        return () => {
            document.removeEventListener('focusin', update)
            document.removeEventListener('focusout', later)
            vv?.removeEventListener('resize', update)
            delete root.dataset.typing
        }
    }, [])
    return null
}
