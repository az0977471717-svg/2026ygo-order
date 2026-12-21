// 可以直接給使用者看的錯誤：訊息是寫給群友 / 店長看的中文說明
// serverErrorMessage（lib/core/api-error）只讓這種錯誤的原文回到前端；
// 其他非預期錯誤在正式環境改回通用提示，原文只記在伺服器 log（避免外洩內部設定或主機資訊）
// 商業規則錯誤（BoxConflict、OrderConflict、ReturnConflict…）都繼承這個
export class UserFacingError extends Error {}
