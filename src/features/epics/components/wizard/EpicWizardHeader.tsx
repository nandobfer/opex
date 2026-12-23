"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, Target } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TASKS_PATH } from "@/features/tasks/constants"

export function EpicWizardHeader({ title, description, back, actions }: { title: string; description: string; back?: { href: string; label: string }; actions?: ReactNode }) {
    return (
        <header className="space-y-3">
            <Button asChild variant="ghost" size="sm" className="-ml-2 gap-1.5">
                <Link href={back?.href ?? TASKS_PATH}>
                    <ArrowLeft className="h-4 w-4" aria-hidden /> {back?.label ?? "Tarefas"}
                </Link>
            </Button>
            <div className="flex flex-wrap items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
                    <Target className="h-5 w-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                    <h1 className="text-lg font-semibold md:text-2xl">{title}</h1>
                    <p className="text-sm text-muted-foreground">{description}</p>
                </div>
                {actions}
            </div>
        </header>
    )
}
