import 'client-only'

// 上傳前在瀏覽器縮圖並轉成 JPEG（只在瀏覽器使用）
// - 長邊縮到 MAX_EDGE，手機原圖 3～5MB 會變成約 200KB
// - 重新畫到 canvas 再輸出，原圖的 EXIF（含拍攝位置）不會帶過去；瀏覽器會先依 EXIF 轉正方向
// - 露天主圖只收 .jpg / .png，一律輸出 JPEG；iPhone 的 HEIC、webp 等格式在這裡就轉掉
//   （瀏覽器本身讀不了的格式會失敗，例如 Windows 版 Chrome 直接選 HEIC 檔）

const MAX_EDGE = 1200
const QUALITIES = [0.85, 0.7, 0.55]

function loadImage(file: Blob): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file)
        const img = new Image()
        img.onload = () => {
            URL.revokeObjectURL(url)
            resolve(img)
        }
        img.onerror = () => {
            URL.revokeObjectURL(url)
            reject(new Error('無法讀取這張照片，請改用 JPG 或 PNG 格式'))
        }
        img.src = url
    })
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('照片轉檔失敗'))), 'image/jpeg', quality)
    })
}

// 回傳 JPEG；縮圖後仍超過 maxBytes 就降低品質重試；maxEdge：長邊上限（露天照片預設 1200，卡圖用較小的值）
export async function compressToJpeg(file: Blob, maxBytes: number, maxEdge = MAX_EDGE): Promise<Blob> {
    const img = await loadImage(file)
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight))
    const width = Math.max(1, Math.round(img.naturalWidth * scale))
    const height = Math.max(1, Math.round(img.naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('瀏覽器不支援照片處理')
    // 透明背景（PNG）轉 JPEG 會變黑，先鋪白底
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)

    for (const q of QUALITIES) {
        const blob = await toJpeg(canvas, q)
        if (blob.size <= maxBytes) return blob
    }
    throw new Error('照片壓縮後仍太大，請換一張')
}
