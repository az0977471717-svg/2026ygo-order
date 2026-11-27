import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// 防 SQL 注入：自己寫的 SQL 一律用 Prisma 的 tagged template（$queryRaw`...${值}`），
// ${} 裡的值會變成參數送出，不會拼進 SQL 字串。
// 禁止 $queryRawUnsafe / $executeRawUnsafe / Prisma.raw，也禁止 $queryRaw(字串) 這種呼叫方式。

const SRC = join(__dirname, '..', '..')

function sourceFiles(): { path: string; text: string }[] {
    const files: { path: string; text: string }[] = []
    const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name)
            if (name === 'generated' || name === 'node_modules') continue
            if (statSync(path).isDirectory()) walk(path)
            else if (/\.tsx?$/.test(name) && !name.endsWith('.test.ts')) {
                files.push({ path: relative(SRC, path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8') })
            }
        }
    }
    walk(SRC)
    return files
}

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length

describe('自己寫的 SQL', () => {
    const files = sourceFiles()

    it('不使用 Unsafe 或 Prisma.raw', () => {
        const banned = /\$(?:queryRawUnsafe|executeRawUnsafe)\b|Prisma\.raw\b/g
        const hits = files.flatMap(({ path, text }) => [...text.matchAll(banned)].map((m) => `${path}:${lineOf(text, m.index)} ${m[0]}`))
        expect(hits).toEqual([])
    })

    it('$queryRaw / $executeRaw 都用 tagged template 呼叫', () => {
        let total = 0
        const bad: string[] = []
        for (const { path, text } of files) {
            for (const m of text.matchAll(/\.\$(?:queryRaw|executeRaw)\b/g)) {
                total++
                const rest = text.slice(m.index + m[0].length)
                // 允許型別參數：.$queryRaw<{ id: string }[]>`...`
                if (!/^(?:<[^`()]*?>)?\s*`/.test(rest)) bad.push(`${path}:${lineOf(text, m.index)}`)
            }
        }
        expect(total).toBeGreaterThan(5) // 確認真的有掃到
        expect(bad).toEqual([])
    })
})
