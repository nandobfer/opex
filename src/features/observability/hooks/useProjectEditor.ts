"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useForm, useWatch, type FieldErrors, type FieldPath } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQueryClient } from "@tanstack/react-query"
import { useReducedMotion } from "framer-motion"
import { scrollToSection } from "@/components/form-page/FormSectionNav"
import { useEditorSession } from "@/components/form-page/useEditorSession"
import { apiErrorDetails } from "@/lib/api"
import { observabilityProjectPath } from "../constants"
import { suggestLinks } from "../logic/suggest"
import { changedFields, conflictingMetrics, EMPTY_PROJECT, projectFormValues, projectSectionAnchor, projectSections, rebaseProject } from "../project-editor"
import { observabilityProjectFormSchema, type MetricGroupOutput, type ObservabilityProjectForm, type ObservabilityProjectValues } from "../project-schemas"
import type { ObservabilityProjectDetailDto, ObservabilitySourcesDto, ProjectIssue } from "../types"
import { loadProjectMetrics, useProjectMetrics, useSaveProject } from "./useObservabilityProjects"

export type SuggestedField = "name" | "websiteId" | "environmentId" | "repository" | "groups"
const LINK_FIELDS = ["name", "websiteId", "environmentId", "repository"] as const

const isIssue = (value: unknown): value is ProjectIssue => typeof value === "object" && value !== null && Array.isArray((value as ProjectIssue).path) && typeof (value as ProjectIssue).message === "string"
/** Problemas por campo que o servidor devolveu ao recusar a gravação. */
const issuesOf = (error: unknown): ProjectIssue[] => {
    const details = apiErrorDetails(error)
    return Array.isArray(details) ? details.filter(isIssue).filter(({ path }) => path.length > 0) : []
}

let lastKey = 0
const newKeys = (groups: readonly unknown[]) => groups.map(() => ++lastKey)

/**
 * Estado da página Novo/Editar projeto, no comportamento do editor de servidor: o tempo real não reseta o que está sendo
 * editado, e uma alteração feita em outro lugar só avisa. No Novo, escolher o alvo preenche o que ainda não foi editado.
 */
export function useProjectEditor({ detail, sources, target }: { detail: ObservabilityProjectDetailDto | null; sources: ObservabilitySourcesDto | undefined; target: string | null }) {
    const router = useRouter()
    const reduced = useReducedMotion()
    const queryClient = useQueryClient()
    const save = useSaveProject()
    const [initial] = useState<ObservabilityProjectValues>(() => (detail ? projectFormValues(detail) : target && sources ? { ...EMPTY_PROJECT, project: target, ...suggestLinks(target, sources) } : EMPTY_PROJECT))
    const form = useForm<ObservabilityProjectForm, unknown, ObservabilityProjectValues>({ resolver: zodResolver(observabilityProjectFormSchema), mode: "onChange", defaultValues: initial })
    const [suggested, setSuggested] = useState<ReadonlySet<SuggestedField>>(() => new Set(!detail && initial.project ? LINK_FIELDS.filter((field) => initial[field]) : []))
    const [loaded, setLoaded] = useState(initial)
    const [version, setVersion] = useState(detail?.version ?? 0)
    // Chaves estáveis dos cards: um grupo novo ainda não tem id.
    const [keys, setKeys] = useState(() => newKeys(initial.groups))
    const [conflicts, setConflicts] = useState<string[]>([])
    const session = useEditorSession(detail?.updatedAt ?? null)
    const [project, watchedGroups] = useWatch({ control: form.control, name: ["project", "groups"] })
    // Os grupos entram no formulário sempre completos: o tipo de entrada só existe para a API.
    const groups = watchedGroups as MetricGroupOutput[]
    const metrics = useProjectMetrics(project)

    const own = (field: SuggestedField) => setSuggested((current) => new Set([...current].filter((item) => item !== field)))
    const setField = <F extends "websiteId" | "environmentId" | "repository" | "sdkNames">(field: F, value: ObservabilityProjectValues[F]) => {
        form.setValue(field, value as never, { shouldDirty: true, shouldValidate: true })
        if (field !== "sdkNames") own(field)
    }
    const setGroups = (next: MetricGroupOutput[], nextKeys = keys) => {
        form.setValue("groups", next, { shouldDirty: true, shouldValidate: true })
        setKeys(nextKeys)
        own("groups")
    }

    const suggestGroupsOf = async (next: string) => {
        try {
            const { suggested: mapping } = await loadProjectMetrics(queryClient, next)
            // Enquanto a leitura corria, o alvo pode ter mudado ou alguém já ter montado o mapeamento.
            if (form.getValues("project") !== next || form.getValues("groups").length > 0 || mapping.length === 0) return
            form.setValue("groups", mapping, { shouldDirty: true, shouldValidate: true })
            setKeys(newKeys(mapping))
            setSuggested((current) => new Set([...current, "groups"]))
        } catch {
            // A seção Métricas mostra o motivo, com "Tentar de novo".
        }
    }

    const pickTarget = (next: string) => {
        if (next === form.getValues("project")) return
        form.setValue("project", next, { shouldDirty: true, shouldValidate: true })
        const links = sources && suggestLinks(next, sources)
        const free = LINK_FIELDS.filter((field) => suggested.has(field) || !form.getValues(field))
        for (const field of free) form.setValue(field, (links?.[field] ?? (field === "name" ? "" : null)) as never, { shouldDirty: true, shouldValidate: field !== "name" || Boolean(links?.name) })
        // As métricas são de cada alvo: as do anterior não servem para este.
        form.setValue("groups", [], { shouldDirty: true, shouldValidate: true })
        setKeys([])
        setSuggested(new Set(free.filter((field) => links?.[field])))
        void suggestGroupsOf(next)
    }

    /** Relê as métricas do alvo e, no Novo, volta a sugerir o mapeamento que faltou. */
    const readMetrics = async () => {
        const { isSuccess } = await metrics.refetch()
        if (isSuccess && !detail) await suggestGroupsOf(project)
    }

    const started = useRef(false)
    useEffect(() => {
        if (started.current || detail || !target) return
        started.current = true
        void suggestGroupsOf(target)
    })

    const load = (next: ObservabilityProjectDetailDto) => {
        const values = projectFormValues(next)
        session.markLoaded(next.updatedAt)
        setVersion(next.version)
        setLoaded(values)
        setConflicts([])
        setKeys(newKeys(values.groups))
        form.reset(values)
    }
    const goToErrors = (errors: FieldErrors<ObservabilityProjectValues>) => {
        const section = projectSections(errors)[0]
        if (section) scrollToSection(projectSectionAnchor(section), { smooth: !reduced, focusInvalid: true })
    }
    const submit = form.handleSubmit((values) => {
        save.mutate(detail ? { id: detail.id, update: changedFields(values, form.getValues(), loaded, version) } : { create: values }, {
            onSuccess: (saved) => {
                load(saved)
                if (detail) session.markSaved()
                else router.push(observabilityProjectPath(saved.id))
            },
            onError: (error) => {
                const issues = issuesOf(error)
                for (const { path, message } of issues) form.setError(path.join(".") as FieldPath<ObservabilityProjectValues>, { type: "server", message })
                if (issues.length > 0) requestAnimationFrame(() => goToErrors(form.formState.errors))
            },
        })
    }, goToErrors)

    return {
        form,
        submit,
        saving: save.isPending,
        project,
        groups,
        keys,
        metrics,
        readMetrics: () => void readMetrics(),
        suggested,
        ownName: () => own("name"),
        setField,
        setGroup: (index: number, patch: Partial<MetricGroupOutput>) => setGroups(groups.map((group, position) => (position === index ? { ...group, ...patch } : group))),
        addGroups: (added: MetricGroupOutput[]) => setGroups([...groups, ...added], [...keys, ...newKeys(added)]),
        removeGroup: (index: number) => setGroups(groups.filter((_, position) => position !== index), keys.filter((_, position) => position !== index)),
        pickTarget,
        changedElsewhere: session.changedElsewhere,
        reload: () => detail && load(detail),
        keepEditing: () => {
            if (!detail) return
            const theirs = projectFormValues(detail)
            const mine = form.getValues() as ObservabilityProjectValues
            const next = rebaseProject(loaded, mine, theirs)
            const known = new Map(mine.groups.map((group, index) => [group.id ?? group, keys[index]]))
            session.markLoaded(detail.updatedAt)
            setVersion(detail.version)
            setLoaded(theirs)
            setConflicts(conflictingMetrics(loaded, mine, theirs))
            setKeys(next.groups.map((group) => known.get(group.id ?? group) ?? ++lastKey))
            // O cadastro atual vira o ponto de partida; o que continua diferente dele é o que falta salvar.
            form.reset(theirs)
            for (const field of ["name", "websiteId", "environmentId", "repository", "groups", "sdkNames"] as const) form.setValue(field, next[field] as never, { shouldDirty: true, shouldValidate: true })
        },
        /** Métricas em que "manter" escolheu a versão desta tela sobre a de quem salvou antes. */
        conflicts,
        dismissConflicts: () => setConflicts([]),
        savedAt: session.savedAt,
        dismissSaved: session.dismissSaved,
    }
}

export type ProjectEditor = ReturnType<typeof useProjectEditor>
