// 確認朋友站的部署結果（npm run deploy:friend；要手動重新部署加 -- --run）
// 朋友的 Vercel 是免費方案，我們推的 commit 不管是 Git 整合或 Deploy Hook 都會被擋，
// 所以改由朋友 repo 的 GitHub Actions（.github/workflows/deploy-friend.yml）用朋友的 Vercel token 部署：
// git push friend main 之後就會自動部署，這個指令只負責：
// 1. 確認朋友 repo 的 main 和本機 main 一致（忘了 git push friend main 就先停下）
// 2. 找到這個 commit 的部署執行（加 --run 時先手動觸發一次新的），等它跑完（最多約 15 分鐘）
// 3. 失敗時印出出錯步驟的日誌，判斷是程式問題還是朋友那邊的設定問題

import { execFileSync } from 'node:child_process'

const FRIEND_REPO = 'az0977471717-svg/2026ygo-order'
const WORKFLOW = 'deploy-friend.yml'
const POLL_MS = 10_000
const FIND_TIMEOUT_MS = 90_000
const TIMEOUT_MS = 15 * 60_000
const manual = process.argv.includes('--run')

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }).trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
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
const gh = findGh()
if (!gh) fail('找不到 gh（GitHub CLI），請先安裝並 gh auth login。')
const ghJson = (args) => {
    try {
        return JSON.parse(run(gh, args))
    } catch (e) {
        const msg = e.stderr?.trim() || e.message
        if (msg.includes('not found on the default branch')) {
            fail(`朋友 repo 的 main 還沒有 .github/workflows/${WORKFLOW}：要等含這個檔案的版本發版、git push friend main 之後才會自動部署。`)
        }
        fail(`gh 查詢失敗：${msg}（gh 是否已登入？）`)
    }
}

// 1. 朋友 repo 的 main 要和本機 main 一致
const remote = run('git', ['ls-remote', 'friend', 'refs/heads/main']).split(/\s+/)[0]
const local = run('git', ['rev-parse', 'main'])
if (!remote) fail('讀不到朋友 repo 的 main（git remote friend 是否設定好？）')
if (remote !== local) {
    fail(`朋友 repo 的 main（${remote.slice(0, 7)}）和本機 main（${local.slice(0, 7)}）不一樣，請先 git push friend main。`)
}
const version = run('git', ['describe', '--tags', '--always', remote])
console.log(`朋友 repo main：${remote.slice(0, 7)}（${version}）`)

// 2. 找這個 commit 的部署執行
const listRuns = () =>
    ghJson([
        'run', 'list', '-R', FRIEND_REPO, '--workflow', WORKFLOW, '--commit', remote, '--limit', '5',
        '--json', 'databaseId,status,conclusion,url,event,createdAt',
    ])

const startedAt = Date.now()
if (manual) {
    try {
        run(gh, ['workflow', 'run', WORKFLOW, '-R', FRIEND_REPO, '--ref', 'main'])
    } catch (e) {
        fail(`手動觸發失敗：${e.stderr?.trim() || e.message}\n  朋友 repo 的 main 可能還沒有 .github/workflows/${WORKFLOW}（要先發版推上去）。`)
    }
    console.log('✓ 已手動觸發部署')
}

let target = null
while (!target) {
    const runs = listRuns()
    // 手動觸發時只看這次之後建立的；否則取最新一筆
    target = manual ? runs.find((r) => r.event === 'workflow_dispatch' && Date.parse(r.createdAt) >= startedAt - 10_000) : runs[0]
    if (target) break
    if (Date.now() - startedAt > FIND_TIMEOUT_MS) {
        fail(
            `找不到這個 commit 的部署執行。可能原因：\n` +
                `  - 朋友 repo 的 main 還沒有 .github/workflows/${WORKFLOW}（這版之後發版才會帶上去）\n` +
                `  - 朋友 repo 的 Actions 被停用（repo Settings → Actions）\n` +
                `  要重新部署同一版可以加 --run：npm run deploy:friend -- --run`
        )
    }
    await sleep(POLL_MS)
}

// 3. 等部署結果
console.log(`部署執行：${target.url}`)
console.log('等待部署完成（最多約 15 分鐘）…')
while (target.status !== 'completed') {
    if (Date.now() - startedAt > TIMEOUT_MS) fail(`15 分鐘內沒跑完，請到這裡查看：${target.url}`)
    await sleep(POLL_MS)
    target = ghJson(['run', 'view', String(target.databaseId), '-R', FRIEND_REPO, '--json', 'databaseId,status,conclusion,url'])
}

if (target.conclusion === 'success') {
    console.log(`✓ 部署成功（${version}）`)
    process.exit(0)
}

// 失敗：印出出錯步驟的日誌最後幾十行
let log = ''
try {
    log = run(gh, ['run', 'view', String(target.databaseId), '-R', FRIEND_REPO, '--log-failed'])
} catch {}
const tail = log.split('\n').slice(-60).join('\n')
console.error(`✗ 部署沒有成功（${target.conclusion}）：${target.url}`)
if (tail) console.error(`\n--- 出錯步驟的日誌（最後 60 行）---\n${tail}`)
console.error(
    '\n判斷方式：卡在「檢查 Secrets」或 vercel pull / deploy 出現 token、權限錯誤 → 朋友那邊的設定問題；' +
        '卡在「建置」且是程式錯誤 → 我們這邊的問題（本機跑 npm run build 應該也會重現）。'
)
process.exit(1)
