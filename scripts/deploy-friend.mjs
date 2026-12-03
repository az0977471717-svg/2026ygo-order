// 觸發朋友站的 Vercel 部署（npm run deploy:friend）
// 朋友的 Vercel 會擋下我們推的 commit（Deployment was blocked），所以改用朋友專案的 Deploy Hook 觸發：
// 1. 確認朋友 repo 的 main 和本機 main 一致（忘了 git push friend main 就先停下）
// 2. 呼叫 .env.friend 的 VERCEL_DEPLOY_HOOK（部署朋友 repo main 的最新版）
// 3. 用 gh 查朋友 repo 那個 commit 的 Vercel 狀態，等到這次觸發後的結果（最多約 5 分鐘）
// Deploy Hook 網址等同觸發部署的鑰匙：只放 .env.friend（不進 git），不要印出來

import { execFileSync } from 'node:child_process'

const FRIEND_REPO = 'az0977471717-svg/2026ygo-order'
const POLL_MS = 10_000
const TIMEOUT_MS = 5 * 60_000

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const fail = (msg) => {
    console.error(`✗ ${msg}`)
    process.exit(1)
}

// gh 剛裝好時 PATH 可能還沒更新，退回預設安裝路徑
function findGh() {
    for (const cmd of ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe']) {
        try {
            run(cmd, ['--version'])
            return cmd
        } catch {}
    }
    return null
}

const hook = process.env.VERCEL_DEPLOY_HOOK?.trim()
if (!hook) {
    fail(
        '.env.friend 還沒有 VERCEL_DEPLOY_HOOK。\n' +
            '  請朋友到 Vercel 專案 Settings → Git → Deploy Hooks 建一個（Branch 填 main），\n' +
            '  再把網址加到 .env.friend：VERCEL_DEPLOY_HOOK=https://api.vercel.com/v1/integrations/deploy/...'
    )
}
if (!hook.startsWith('https://api.vercel.com/')) fail('VERCEL_DEPLOY_HOOK 看起來不是 Vercel 的 Deploy Hook 網址，請確認。')

// 1. 朋友 repo 的 main 要和本機 main 一致
const remote = run('git', ['ls-remote', 'friend', 'refs/heads/main']).split(/\s+/)[0]
const local = run('git', ['rev-parse', 'main'])
if (!remote) fail('讀不到朋友 repo 的 main（git remote friend 是否設定好？）')
if (remote !== local) {
    fail(`朋友 repo 的 main（${remote.slice(0, 7)}）和本機 main（${local.slice(0, 7)}）不一樣，請先 git push friend main。`)
}
const version = run('git', ['describe', '--tags', '--always', remote])
console.log(`朋友 repo main：${remote.slice(0, 7)}（${version}）`)

// 2. 觸發部署
const startedAt = Date.now()
const res = await fetch(hook, { method: 'POST' })
if (!res.ok) fail(`Deploy Hook 呼叫失敗（HTTP ${res.status}）。網址可能已被刪除，請朋友重建一個。`)
const job = await res.json().catch(() => null)
console.log(`✓ 已觸發部署${job?.job?.id ? `（job ${job.job.id}）` : ''}`)

// 3. 等部署結果
const gh = findGh()
if (!gh) {
    console.log('找不到 gh，沒辦法自動確認結果；請到朋友的 Vercel Deployments 頁面查看。')
    process.exit(0)
}
console.log('等待 Vercel 回報結果（最多約 5 分鐘）…')
while (Date.now() - startedAt < TIMEOUT_MS) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    let statuses
    try {
        statuses = JSON.parse(run(gh, ['api', `repos/${FRIEND_REPO}/commits/${remote}/statuses`]))
    } catch (e) {
        fail(`gh 查詢失敗：${e.stderr?.trim() || e.message}（gh 是否已登入？）`)
    }
    // 只看這次觸發後的 Vercel 狀態（之前被擋的那筆不算）
    const latest = statuses.find((s) => s.context === 'Vercel' && Date.parse(s.created_at) >= startedAt - 5_000)
    if (!latest || latest.state === 'pending') continue
    if (latest.state === 'success') {
        console.log(`✓ 部署成功：${latest.description}`)
        process.exit(0)
    }
    fail(`部署沒有成功：${latest.state} ${latest.description}\n  詳細：${latest.target_url}`)
}
console.log('5 分鐘內沒等到結果（Deploy Hook 觸發的部署可能不會回報到 GitHub），請到朋友的 Vercel Deployments 頁面查看。')
