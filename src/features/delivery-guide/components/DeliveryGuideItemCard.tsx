"use client"

import { motion } from "framer-motion"
import { ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { listItem } from "@/components/motion/presets"
import { withBasePath } from "@/lib/base-path"
import type { DeliveryGuideItem } from "../types"

/** Moldura do item, a mesma do carregamento. */
export const GUIDE_ITEM_CLASS = "space-y-4 rounded-lg border bg-card p-4"
export const GUIDE_LIST_CLASS = "space-y-3"

const HEADING = "text-xs font-medium text-muted-foreground"

/** Uma mudança do guia: o que mudou, onde encontrar e como conferir. */
export function DeliveryGuideItemCard({ item, link }: { item: DeliveryGuideItem; link: string | null }) {
    return (
        <motion.li variants={listItem} className={GUIDE_ITEM_CLASS}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                    <p className={HEADING}>O que mudou</p>
                    <h3 className="break-words text-sm font-semibold text-foreground">{item.title}</h3>
                </div>
                {link && (
                    <Button asChild size="sm" variant="outline" className="shrink-0 max-sm:w-full">
                        <a href={link.startsWith("/") ? withBasePath(link) : link} target="_blank" rel="noreferrer noopener">
                            <ExternalLink className="h-4 w-4" aria-hidden /> Abrir na prévia
                        </a>
                    </Button>
                )}
            </div>
            <section className="space-y-1">
                <h4 className={HEADING}>Onde encontrar</h4>
                <p className="break-words text-sm text-foreground">{item.where}</p>
                {item.requirements.length > 0 && (
                    <div className="pt-1 text-sm text-foreground">
                        <p>Antes de começar, você precisa de:</p>
                        <ul className="list-disc space-y-0.5 pl-5">
                            {item.requirements.map((text, index) => (
                                <li key={index} className="break-words">
                                    {text}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                {item.unconfirmed.length > 0 && <p className="break-words pt-1 text-xs text-muted-foreground">Não confirmado no código: {item.unconfirmed.map((name) => `“${name}”`).join(", ")}. O nome na tela pode ser diferente.</p>}
            </section>
            <section className="space-y-1">
                <h4 className={HEADING}>Como conferir</h4>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground">
                    {item.steps.map((text, index) => (
                        <li key={index} className="break-words">
                            {text}
                        </li>
                    ))}
                </ol>
                <p className="break-words pt-1 text-sm text-foreground">
                    <span className="font-medium">Resultado esperado:</span> {item.expected}
                </p>
            </section>
        </motion.li>
    )
}
