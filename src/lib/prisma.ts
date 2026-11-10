import 'server-only'

import { PrismaClient } from '@prisma/client'

const globalForPrisma = global as unknown as { prisma: PrismaClient }

export const prisma =
    globalForPrisma.prisma ||
    new PrismaClient({
        // 只在開發環境印出 SQL，避免正式環境 log 爆量
        log: process.env.NODE_ENV === 'production' ? ['error'] : ['query'],
    })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export default prisma
