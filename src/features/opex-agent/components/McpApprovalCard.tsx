"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Briefcase, Calendar, ChevronDown, Contact, FileText, HardDrive, ListTodo, Mail, MessageSquare, Plug, Presentation, Sheet, ShieldCheck, X, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Markdown } from "@/components/ui/markdown"
import { cn } from "@/lib/utils"
import { approvalButtons, type McpApprovalDto, type McpProductKey } from "../mcp-approval"

/**
 * Card de aprovação pedida pelo servidor MCP (form elicitation, OPE-259), compartilhado pelo chat do Agente Opex
 * (e do portal) e pela execução do rotineiro. Segue as recomendações do Google: produto e ferramenta, a mensagem do
 * servidor em Markdown, a pergunta e um botão por opção com clique único — "Permitir uma vez" é o principal, as
 * opções "Sempre…" ficam no menu do mesmo botão e "Não permitir" é um botão separado.
 */

const PRODUCT_ICONS: Record<McpProductKey, LucideIcon> = {
    gmail: Mail,
    drive: HardDrive,
    docs: FileText,
    sheets: Sheet,
    slides: Presentation,
    calendar: Calendar,
    chat: MessageSquare,
    tasks: ListTodo,
    contacts: Contact,
    workspace: Briefcase,
}

export interface McpApprovalCardProps {
    approval: McpApprovalDto
    /** Ainda aguarda a decisão (mostra os botões). */
    pending: boolean
    /** Texto da situação depois da decisão (ex.: "Permitido", "Não permitido", "Expirada"). */
    decidedText?: string | null
    decidedClassName?: string
    deciding?: boolean
    onDecide?: (choice: string) => void
    className?: string
    size?: "sm" | "default"
}

export function McpApprovalCard({ approval, pending, decidedText, decidedClassName, deciding, onDecide, className, size = "sm" }: McpApprovalCardProps) {
    const Icon = approval.productKey ? PRODUCT_ICONS[approval.productKey] : Plug
    const { primary, more, deny } = approvalButtons(approval.options)
    const disabled = deciding || !onDecide
    const chosen = approval.choice ? (approval.options.find((option) => option.value === approval.choice)?.label ?? approval.choice) : null
    const height = size === "sm" ? "h-7" : "h-8"
    return (
        <div className={cn("space-y-2", className)} role="group" aria-label="Aprovação do servidor">
            <p className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{approval.product ?? `MCP ${approval.mcp}`}</span>
                <span className="truncate font-mono text-[11px] text-muted-foreground">{approval.tool}</span>
            </p>
            {approval.message.trim() && (
                <div className="max-h-60 overflow-auto rounded-md bg-muted/50 px-2.5 py-2 text-[12px]">
                    <Markdown>{approval.message}</Markdown>
                </div>
            )}
            <p className="text-[13px] text-foreground">{approval.question}</p>
            <AnimatePresence mode="wait" initial={false}>
                {pending ? (
                    <motion.div key="pending" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="flex flex-wrap items-center gap-2">
                        {primary && (
                            <div className="inline-flex">
                                <Button type="button" size="sm" className={cn(height, "gap-1.5", more.length && "rounded-r-none")} disabled={disabled} onClick={() => onDecide?.(primary.value)}>
                                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> {primary.label}
                                </Button>
                                {more.length > 0 && (
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button type="button" size="sm" className={cn(height, "rounded-l-none border-l border-primary-foreground/20 px-1.5")} disabled={disabled} aria-label="Mais opções de permissão">
                                                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                                            </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="start">
                                            {more.map((option) => (
                                                <DropdownMenuItem key={option.value} onSelect={() => onDecide?.(option.value)}>
                                                    {option.label}
                                                </DropdownMenuItem>
                                            ))}
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                )}
                            </div>
                        )}
                        {deny && (
                            <Button type="button" size="sm" variant="outline" className={cn(height, "gap-1.5")} disabled={disabled} onClick={() => onDecide?.(deny.value)}>
                                <X className="h-3.5 w-3.5" aria-hidden /> {deny.label}
                            </Button>
                        )}
                    </motion.div>
                ) : (
                    <motion.p key="decided" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className={cn("text-[11px] font-medium", decidedClassName)}>
                        {[decidedText, chosen].filter(Boolean).join(": ")}
                    </motion.p>
                )}
            </AnimatePresence>
        </div>
    )
}
