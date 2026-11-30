"use client"

import { createElement, useState } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { AnimatePresence, motion } from "framer-motion"
import { Download, X } from "lucide-react"
import { VisuallyHidden } from "@/components/ui/visually-hidden"
import { formatAttachmentSize } from "@/lib/attachments"
import { withBasePath } from "@/lib/base-path"
import { cn } from "@/lib/utils"
import { SAFE_AREA_INSET_6 } from "@/components/ui/safe-area"
import { CHAT_FILE_KIND_LABELS, type ChatFileDto } from "@/lib/chat-files/kind"
import { fileIcon } from "./file-icons"

/** Rota de download: a própria `url` do arquivo com `?download=1`. */
export const downloadPath = (file: Pick<ChatFileDto, "url">) => `${file.url}${file.url.includes("?") ? "&" : "?"}download=1`

/** Endereço do conteúdo (ou do download) de um arquivo; o padrão é a `url` do arquivo com o `basePath` do app. */
export type FileHref = (file: ChatFileDto, download: boolean) => string

const defaultHref: FileHref = (file, download) => withBasePath(download ? downloadPath(file) : file.url)

/**
 * Arquivos de uma mensagem do usuário: imagens em miniatura (ampliam ao clicar) e os demais para
 * baixar. `fileHref` troca a rota quando ela depende do contexto (ex.: Agente Opex do portal).
 */
export function MessageFiles({ files, align = "end", className, fileHref = defaultHref, downloadOnly = false }: { files: ChatFileDto[]; align?: "start" | "end"; className?: string; fileHref?: FileHref; downloadOnly?: boolean }) {
    const [zoomed, setZoomed] = useState<ChatFileDto | null>(null)
    if (!files.length) return null
    const images = downloadOnly ? [] : files.filter((file) => file.kind === "image")
    const others = downloadOnly ? files : files.filter((file) => file.kind !== "image")

    return (
        <div className={cn("flex max-w-[85%] flex-col gap-1.5", align === "end" ? "items-end" : "items-start", className)}>
            {images.length > 0 && (
                <div className={cn("flex flex-wrap gap-1.5", align === "end" && "justify-end")}>
                    {images.map((file) => (
                        <motion.button
                            key={file.id}
                            type="button"
                            whileHover={{ scale: 1.03 }}
                            whileTap={{ scale: 0.98 }}
                            onClick={() => setZoomed(file)}
                            aria-label={`Ampliar ${file.name}`}
                            className="overflow-hidden rounded-lg border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/70"
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element -- conteúdo autenticado do app */}
                            <img src={fileHref(file, false)} alt={file.name} loading="lazy" className="h-24 w-24 object-cover" />
                        </motion.button>
                    ))}
                </div>
            )}
            {others.map((file) => (
                <a
                    key={file.id}
                    href={fileHref(file, true)}
                    download={file.name}
                    className="group flex max-w-full items-center gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-xs transition-colors hover:border-primary/50"
                >
                    {createElement(fileIcon(file.kind), { className: "h-4 w-4 shrink-0 text-primary", "aria-hidden": true })}
                    <span className="min-w-0 truncate font-medium">{file.name}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{downloadOnly ? `${CHAT_FILE_KIND_LABELS[file.kind]} · ` : ""}{formatAttachmentSize(file.size)}</span>
                    <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
                </a>
            ))}

            <DialogPrimitive.Root open={zoomed !== null} onOpenChange={(open) => !open && setZoomed(null)}>
                <AnimatePresence>
                    {zoomed && (
                        <DialogPrimitive.Portal forceMount>
                            <DialogPrimitive.Overlay forceMount asChild>
                                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[60] bg-background/80 backdrop-blur-sm" />
                            </DialogPrimitive.Overlay>
                            <DialogPrimitive.Content forceMount asChild aria-describedby={undefined}>
                                <motion.div
                                    initial={{ opacity: 0, scale: 0.94 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.94 }}
                                    transition={{ duration: 0.18 }}
                                    className={cn("fixed z-[60] flex flex-col items-center justify-center gap-3", SAFE_AREA_INSET_6)}
                                >
                                    <VisuallyHidden>
                                        <DialogPrimitive.Title>{zoomed.name}</DialogPrimitive.Title>
                                    </VisuallyHidden>
                                    {/* eslint-disable-next-line @next/next/no-img-element -- conteúdo autenticado do app */}
                                    <img src={fileHref(zoomed, false)} alt={zoomed.name} className="max-h-[85%] max-w-full rounded-lg border object-contain shadow-2xl" />
                                    <div className="flex items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-xs shadow-lg">
                                        <span className="max-w-[40vw] truncate">{zoomed.name}</span>
                                        <a href={fileHref(zoomed, true)} download={zoomed.name} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Baixar">
                                            <Download className="h-3.5 w-3.5" aria-hidden />
                                        </a>
                                        <DialogPrimitive.Close className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Fechar">
                                            <X className="h-3.5 w-3.5" aria-hidden />
                                        </DialogPrimitive.Close>
                                    </div>
                                </motion.div>
                            </DialogPrimitive.Content>
                        </DialogPrimitive.Portal>
                    )}
                </AnimatePresence>
            </DialogPrimitive.Root>
        </div>
    )
}
