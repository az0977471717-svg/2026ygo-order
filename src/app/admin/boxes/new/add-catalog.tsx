'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import AdminHeader, { adminHome } from '@/app/admin/_components/admin-header'
import { rememberBox } from '@/app/admin/_components/box-list'
import CardImporter from '@/app/admin/settings/[code]/card-importer'
import CatalogForm from './catalog-form'

// 加入型錄：填卡盒資料（wiki 帶入或手動填）→ 匯入卡表 → 回後台首頁的這盒，在那裡「賣這盒」
// - 網址 ?wiki=頁面網址&title=頁名：從卡盒清單搜尋 wiki 找到的卡盒，直接帶入；?q= 帶入 wiki 搜尋字
// - 只建型錄，不建販售；卡表之後也可以到卡盒設定匯入
// 離開再回來時 Next 會保留頁面狀態（Activity）：完成後把狀態清掉，下次進來從頭開始
export default function AddCatalog({ params }: { params: { get: (key: string) => string | null } }) {
    const router = useRouter()
    const wiki = params.get('wiki')
    const [initialPack] = useState(() => (wiki ? { url: wiki, title: params.get('title') ?? '' } : null))
    const [box, setBox] = useState<{ code: string; name: string } | null>(null)
    const [autoWikiUrl, setAutoWikiUrl] = useState<string | null>(null)
    const [imported, setImported] = useState(false)

    const done = () => {
        if (!box) return
        rememberBox(box.code)
        setBox(null)
        setImported(false)
        setAutoWikiUrl(null)
        router.push(adminHome(box.code))
    }

    return (
        <main className="min-h-screen bg-gray-100 pb-16 text-gray-800">
            <AdminHeader title="＋ 加入型錄" subtitle={box ? '匯入卡表' : '卡盒資料 → 匯入卡表'} backHref={box ? adminHome(box.code) : '/admin'} />
            <div className="max-w-2xl mx-auto p-4 space-y-4">
                {!box ? (
                    <CatalogForm
                        initialQuery={params.get('q') ?? params.get('title') ?? ''}
                        initialPack={initialPack}
                        onCreated={(b, wikiUrl) => {
                            setBox(b)
                            setAutoWikiUrl(wikiUrl)
                            window.scrollTo(0, 0)
                        }}
                        onCancel={() => router.push('/admin')}
                    />
                ) : (
                    <div className="space-y-3">
                        <p className="text-sm">
                            已加入型錄：<strong>
                                {box.code} {box.name}
                            </strong>
                            ，接著匯入卡表。
                        </p>
                        <CardImporter
                            code={box.code}
                            boxName={box.name}
                            autoWikiUrl={autoWikiUrl}
                            onAutoRead={() => setAutoWikiUrl(null)}
                            onImported={() => setImported(true)}
                        />
                        <button onClick={done} className="w-full bg-slate-800 text-white py-3 rounded-xl font-bold text-sm">
                            {imported ? '完成，回到這盒（接著可以「賣這盒」）' : '先不匯入，回到這盒（之後到卡盒設定匯入）'}
                        </button>
                    </div>
                )}
            </div>
        </main>
    )
}
