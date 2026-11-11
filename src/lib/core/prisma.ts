import 'server-only'

import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@/generated/prisma/client'

const globalForPrisma = global as unknown as { prisma: PrismaClient }

function createPrismaClient() {
    // Prisma 7 透過 driver adapter（node-postgres）連線；連線字串不再由 schema 讀取
    const adapter = new PrismaPg({
        connectionString: process.env.DATABASE_URL,
        // pg 預設連線逾時是 0（無限等待），改回 Prisma 6 的 5 秒，連不上時才會報錯而不是卡住
        connectionTimeoutMillis: 5_000,
    })
    return new PrismaClient({
        adapter,
        // 只在開發環境印出 SQL，避免正式環境 log 爆量
        log: process.env.NODE_ENV === 'production' ? ['error'] : ['query'],
    })
}

export const prisma = globalForPrisma.prisma || createPrismaClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export default prisma
