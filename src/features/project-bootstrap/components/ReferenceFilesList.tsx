import { MessageFiles } from "@/components/chat-attachments/MessageFiles"
import type { ChatFileDto } from "@/lib/chat-files/kind"

/** Arquivos enviados na etapa 1, disponíveis apenas para download. */
export function ReferenceFilesList({ files, emptyText }: { files: ChatFileDto[]; emptyText?: string }) {
    if (!files.length) return emptyText ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null
    return <MessageFiles files={files} align="start" className="max-w-full" downloadOnly />
}
