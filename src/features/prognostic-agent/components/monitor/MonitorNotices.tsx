"use client"

import Link from "next/link"
import { Disclosure } from "@/components/ui/disclosure"
import { formatMoment } from "@/features/observability/format"
import { noticePath } from "../../monitor/paths"
import type { NoticeDto } from "../../monitor/types"

/** Avisos já dados, do mais novo para o mais antigo. */
export function MonitorNotices({ epicId, notices }: { epicId: string; notices: readonly NoticeDto[] }) {
    if (notices.length === 0) return null
    return (
        <Disclosure label={`Avisos (${notices.length})`} openLabel="Ocultar avisos">
            <ul className="divide-y">
                {notices.map((notice) => (
                    <li key={notice.key} className="py-2 text-sm">
                        <Link href={noticePath(epicId, notice)} className="break-words font-medium hover:underline">
                            {notice.title}
                        </Link>
                        <p className="break-words text-muted-foreground">{notice.message}</p>
                        <p className="text-xs text-muted-foreground">{formatMoment(notice.at)}</p>
                    </li>
                ))}
            </ul>
        </Disclosure>
    )
}
