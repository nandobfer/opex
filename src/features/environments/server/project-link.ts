import { isValidObjectId } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { Project } from "@/lib/db/models/Project"
import type { EnvironmentSource } from "../schemas"
import type { IEnvironment } from "./models"

/**
 * Vínculo do ambiente com um repositório do Opex (OPE-264). O de central vem da central
 * (`AgenticCentral.projectId`); o adotado e o de compose gerenciado guardam o `projectId` no próprio ambiente. É por
 * ele que o portal do cliente decide quem vê o ambiente. Ver `aicontext/modules/environments.md`, "Portal do cliente".
 */

/** Repositório gravado no ambiente (puro; a central nunca guarda: `null`). */
export function storedProjectOf(env: Pick<IEnvironment, "source" | "projectId">): string | null {
    return env.source.kind === "central" ? null : (env.projectId ?? null)
}

/**
 * O `projectId` a gravar: central → `null`; ausente → o salvo antes (`before`); `null` → nenhum; id → confere que o
 * repositório existe (422 `ENVIRONMENT_PROJECT_INVALID`). Devolve também o `owner/repo` (auditoria).
 */
export async function resolveProjectLink(requested: string | null | undefined, source: Pick<EnvironmentSource, "kind">, before: Pick<IEnvironment, "source" | "projectId"> | null): Promise<{ projectId: string | null; repo: string | null }> {
    if (source.kind === "central") return { projectId: null, repo: null }
    const id = requested === undefined ? (before ? storedProjectOf(before) : null) : requested
    if (!id) return { projectId: null, repo: null }
    const repo = await projectRepoOf(id)
    if (!repo) throw new DomainError(422, "Repositório não encontrado: escolha um dos repositórios do Opex", "ENVIRONMENT_PROJECT_INVALID")
    return { projectId: id, repo }
}

/** `owner/repo` de um repositório do Opex (`null` = não existe). */
export async function projectRepoOf(id: string): Promise<string | null> {
    if (!isValidObjectId(id)) return null
    await dbConnect()
    const project = await Project.findById(id).select({ repo: 1 }).lean<{ repo: string } | null>()
    return project?.repo ?? null
}

/** `owner/repo` (minúsculo) → id do repositório do Opex, para a sugestão do Adotar (uma consulta só). */
export async function projectsByRepo(repos: string[]): Promise<Map<string, string>> {
    const wanted = new Set(repos.map((repo) => repo.toLowerCase()))
    if (!wanted.size) return new Map()
    await dbConnect()
    const projects = await Project.find().select({ repo: 1 }).lean<{ _id: unknown; repo: string }[]>()
    return new Map(projects.filter((project) => wanted.has(project.repo.toLowerCase())).map((project) => [project.repo.toLowerCase(), String(project._id)]))
}
