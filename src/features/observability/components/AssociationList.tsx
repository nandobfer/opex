"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import type { AssociationDto } from "../types"
import { AssociationItem } from "./AssociationItem"

interface AssociationListProps {
    project: string
    readOnly: boolean
    items: readonly AssociationDto[]
    /** Título de cada vínculo: a operação, a entrega ou as duas, conforme a tela. */
    title: (item: AssociationDto) => ReactNode
}

export const AssociationList = ({ project, readOnly, items, title }: AssociationListProps) => (
    <ul className="divide-y">
        <AnimatePresence initial={false}>
            {items.map((item) => (
                <motion.li key={`${item.operation}|${item.task.id}`} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                    <AssociationItem project={project} readOnly={readOnly} item={item}>
                        {title(item)}
                    </AssociationItem>
                </motion.li>
            ))}
        </AnimatePresence>
    </ul>
)
