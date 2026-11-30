"use client"

import { useRef } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { FileUp } from "lucide-react"
import { AttachmentChips } from "@/components/chat-attachments/AttachmentChips"
import { FileDropZone } from "@/components/chat-attachments/FileDropZone"
import { Button } from "@/components/ui/button"
import { formatAttachmentSize } from "@/lib/attachments"
import { megabytesToBytes } from "@/lib/chat-files/kind"
import { BOOTSTRAP_FILE_SIZE_MB } from "../../files"
import type { BootstrapFilesField } from "../../hooks/useBootstrapFiles"

/**
 * Arquivos de referência da etapa 1 (OPE-231): arrastar e soltar ou escolher vários de uma vez; cada um
 * mostra nome, tipo, tamanho e o progresso, com remover (e reenviar quando falha). Opcional.
 */
export function ReferenceFilesField({ field, disabled }: { field: BootstrapFilesField; disabled?: boolean }) {
    const inputRef = useRef<HTMLInputElement>(null)
    const count = field.items.length
    return (
        <div className="space-y-3">
            <FileDropZone onFiles={field.onFiles} disabled={disabled} className="relative" label="Solte para enviar os arquivos de referência" compact>
                <div className="flex flex-col items-center gap-2 rounded-md border border-dashed px-4 py-6 text-center" data-testid="bootstrap-files-dropzone">
                    <FileUp className="h-6 w-6 text-muted-foreground" aria-hidden />
                    <p className="text-sm">Arraste os arquivos para cá ou</p>
                    <input
                        ref={inputRef}
                        type="file"
                        multiple
                        disabled={disabled}
                        hidden
                        tabIndex={-1}
                        aria-hidden
                        data-testid="bootstrap-files-input"
                        onChange={(event) => {
                            const files = Array.from(event.target.files ?? [])
                            event.target.value = ""
                            if (files.length) field.onFiles(files)
                        }}
                    />
                    <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => inputRef.current?.click()}>
                        Escolher arquivos
                    </Button>
                    <p className="text-xs text-muted-foreground">Qualquer tipo, quantos quiser; até {formatAttachmentSize(megabytesToBytes(BOOTSTRAP_FILE_SIZE_MB))} por arquivo.</p>
                </div>
            </FileDropZone>
            <AnimatePresence initial={false}>
                {count > 0 && (
                    <motion.p key="count" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-xs text-muted-foreground" aria-live="polite">
                        {count === 1 ? "1 arquivo" : `${count} arquivos`}
                    </motion.p>
                )}
            </AnimatePresence>
            <AttachmentChips items={field.items} onRetry={field.onRetry} onRemove={field.onRemove} disabled={disabled} showType />
        </div>
    )
}
