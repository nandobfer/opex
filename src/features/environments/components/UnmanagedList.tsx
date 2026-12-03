"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Boxes, GitBranch, Monitor, Server } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CadastroTableCard } from "@/components/list/CadastroTableCard"
import type { EnvironmentListServerDto, UnmanagedProjectDto } from "../types"

/** Grupos dos não gerenciados por servidor (OPE-242), na ordem dos servidores; o PC fica com o Servidor do Opex. */
export function unmanagedGroups(projects: readonly UnmanagedProjectDto[], servers: readonly Pick<EnvironmentListServerDto, "id" | "name" | "isDefault">[]): { key: string; name: string | null; projects: UnmanagedProjectDto[] }[] {
    const opexId = servers.find((server) => server.isDefault)?.id ?? null
    const groups = servers.map((server) => ({ key: server.id, name: server.name, projects: projects.filter((project) => (project.serverId ?? opexId) === server.id) }))
    const known = new Set(servers.map((server) => server.id))
    const others = projects.filter((project) => !known.has(project.serverId ?? opexId ?? ""))
    const all = [...groups, ...(others.length ? [{ key: "outros", name: "Outros", projects: others }] : [])].filter((group) => group.projects.length)
    // Um servidor só: sem título de grupo (a lista de sempre).
    return all.length === 1 && servers.length <= 1 ? [{ ...all[0]!, name: null }] : all
}

/** Projetos do compose descobertos pelos labels nos Dockers (de cada servidor e do PC) e ainda não gerenciados. */
export function UnmanagedList({ projects, servers = [], onAdopt }: { projects: UnmanagedProjectDto[]; servers?: readonly Pick<EnvironmentListServerDto, "id" | "name" | "isDefault">[]; onAdopt: (project: UnmanagedProjectDto) => void }) {
    if (!projects.length) return null
    const groups = unmanagedGroups(projects, servers)
    return (
        <CadastroTableCard>
            <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
                <Boxes className="h-4 w-4" aria-hidden /> Não gerenciados
            </h2>
            <p className="mb-3 text-xs text-muted-foreground">Projetos do Docker Compose em execução que o opex ainda não gerencia. Adote para fazer deploy, logs e mover por aqui (sem git, o redeploy só refaz o build).</p>
            {groups.map((group) => (
            <div key={group.key} className="mt-2 first:mt-0">
            {group.name ? (
                <h3 className="flex items-center gap-1.5 pt-1 text-xs font-semibold text-muted-foreground">
                    <Server className="h-3.5 w-3.5" aria-hidden /> {group.name} <span className="font-normal">{group.projects.length}</span>
                </h3>
            ) : null}
            <ul className="divide-y" aria-label={group.name ?? "Não gerenciados"}>
                <AnimatePresence initial={false}>
                    {group.projects.map((project) => {
                        const Icon = project.machine === "pc" ? Monitor : Server
                        return (
                            <motion.li key={`${project.serverId ?? "opex"}-${project.machine}-${project.projectName}`} layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="flex items-center gap-3 py-2">
                                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-label={project.machine === "pc" ? "PC" : "Servidor"} />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium">{project.projectName}</span>
                                    <span className="block truncate font-mono text-xs text-muted-foreground">{project.workingDir ?? "pasta desconhecida"}</span>
                                </span>
                                <Badge variant="outline" className="gap-1">
                                    {project.git && <GitBranch className="h-3 w-3" aria-hidden />}
                                    {project.git ? "git" : "sem git"}
                                </Badge>
                                <span className="text-xs text-muted-foreground">
                                    {project.running}/{project.containers} no ar
                                </span>
                                <Button type="button" size="sm" variant="outline" disabled={!project.workingDir} title={project.workingDir ? undefined : "Sem a pasta do compose nos labels"} onClick={() => onAdopt(project)}>
                                    Adotar
                                </Button>
                            </motion.li>
                        )
                    })}
                </AnimatePresence>
            </ul>
            </div>
            ))}
        </CadastroTableCard>
    )
}
