import { Schema, model, models, type Model, type Types } from "mongoose"

/**
 * Desenvolvimento agêntico (Integrações › Agentes › Agente Desenvolvedor):
 * - `agentic_centrals`: uma central por projeto (repositório vinculado), com o diretório das sessões e a
 *   configuração (validada pelo schema Zod `centralConfigSchema`);
 * - `agentic_workbenches`: uma mesa de trabalho por tarefa (etapa, sessão do OpenCode, worktree,
 *   porta da prévia, versões do plano e PR);
 * - `agentic_forks`: forks da conversa de uma mesa (sessão paralela somente leitura, resumo e integração);
 * - `agentic_builds`: um documento por build da prévia (etapa "Subindo a prévia"), com o log do comando;
 * - `agentic_events`: a saída da IA de cada mesa (e de cada fork), em ordem (`seq`), para reproduzir a tela;
 * - `agentic_builds`: um documento por build da prévia (etapa "Subindo a prévia"), com o log do comando.
 */

export interface IAgenticCentral {
    _id: Types.ObjectId
    projectId: string
    projectName: string
    config: Record<string, unknown>
    lastTest: { at: Date; ok: boolean; message: string } | null
    createdAt: Date
    updatedAt: Date
}

const AgenticCentralSchema = new Schema<IAgenticCentral>(
    {
        projectId: { type: String, required: true, unique: true },
        projectName: { type: String, required: true },
        config: { type: Schema.Types.Mixed, default: {} },
        lastTest: { type: Schema.Types.Mixed, default: null },
    },
    { collection: "agentic_centrals", versionKey: false, timestamps: true, minimize: false },
)

export interface IPlanVersion {
    version: number
    text: string
    feedback: string | null
    createdAt: Date
}

/**
 * Backup do MongoDB da prévia (OPE-54): o caminho é reservado ANTES do build e o agente cria o
 * dump ali; o primeiro dump é preservado nas retentativas/correções e removido na conclusão.
 */
export interface IPreviewBackup {
    /** Pasta exclusiva do ciclo de backup (fora do worktree, sob a raiz dos worktrees). */
    dir: string
    /** Arquivo `--archive` do mongodump dentro de `dir`. */
    path: string
    createdAt: Date
}

export interface IWorkbenchPr {
    number: number
    url: string
    state: "open" | "closed" | "merged"
    mergedAt: Date | null
    mergeCommitSha: string | null
    /** Branch de destino em que o PR foi mergeado (OPE-272: prova de entrega para quem depende da tarefa). */
    baseRef?: string | null
    /** Maior id de revisão já tratado (as novas pedem replanejamento). */
    lastReviewId: number
    /** Maior id de comentário (conversa ou linha) já tratado; os novos com `@opex` voltam ao planejamento. */
    lastCommentId: number
    closedNotified: boolean
    /** SHA da base do PR na última resolução de conflito iniciada (evita repetir o mesmo conflito). */
    conflictBaseSha: string | null
    /** SHA da branch do PR na última resolução de conflito iniciada; muda a cada push. */
    conflictHeadSha: string | null
    /** Replanejamentos causados pela revisão automática (aba "Agente Revisor"; limite opcional). */
    autoReviewReplans?: number
    /** SHA da branch do PR na última correção de CI iniciada (no mesmo commit, só a primeira pode reexecutar). */
    ciFixHeadSha?: string | null
    /** Falhas tratadas na última correção (`sha:ids das verificações`): o mesmo conjunto não é tratado de novo; uma reexecução gera ids novos. */
    ciFixKey?: string | null
    /** Correções de CI seguidas (zera quando o CI do PR fica verde); limite opcional na central. */
    ciFixAttempts?: number
    /** Aviso de limite de correções de CI já dado para a sequência atual. */
    ciFixLimitNotified?: boolean
    /**
     * Merge recusado sem estado conclusivo no GitHub (ainda calculando ou consulta falhou, OPE-266): a varredura
     * reconfere o PR da mesa parada em `merging_pr` e, se o conflito se confirmar, inicia a resolução (nunca reenvia o merge).
     */
    mergeRecheckAt?: Date | null
}

/** Retomada de uma mesa (etapa isenta ou concluída) aguardando vaga na central; FIFO por `queuedAt`. */
export interface IPendingTurn {
    verificationClaim?:Record<string,unknown>
    approvalAudit?: import('@/lib/audit/record').RecordAuditInput & { id: string; timestamp: Date }
    action: string
    stage: string
    text: string
    userText: string | null
    feedback: string | null
    extraSet: Record<string, unknown> | null
    /** Reabertura: os efeitos (PR para o histórico, mover o card, auditoria) rodam ao ganhar a vaga. */
    reopen: boolean
    /** Etapa da mesa ao entrar na espera; se mudar até a vaga chegar, a espera é descartada. */
    fromStage: string
    queuedAt: Date
    /** Anexos da mensagem do usuário (`agentic_files`), entregues quando o turno começar. */
    fileIds?: string[]
}

/** Resumo de um fork integrado ao contexto da conversa principal (instrução durável da sessão da mesa). */
/** Modelo (`provedor/modelo`) e variante trocados na mesa ou no fork (o agente continua o da etapa/modo). */
export interface IModelOverride {
    model: string
    variant: string | null
}

export interface IForkNote {
    forkId: string
    number: number
    summary: string
    createdAt: Date
}

/** Andamento de uma mesa Plugin (OPE-172). */
export interface IWorkbenchPlugin {
    /** Plugin alvo (`null` até a primeira implementação criar um plugin novo). */
    pluginId: string | null
    scope: "owner" | "client"
    clientId: string | null
    /** Versão de origem (a stable no início): base do diff e das fontes exportadas. */
    baseVersionId: string | null
    /** Última versão compilada nesta mesa. */
    draftVersionId: string | null
    /**
     * Fontes de partida exportadas para a mesa quando não há `baseVersionId` (plugin novo): o esqueleto do SDK como era na
     * abertura. Nunca muda na rodada; o nome do plugin e o SDK do app, sim.
     */
    baseFiles?: { path: string; content: string }[] | null
    /** Árvore do git das fontes da versão publicada na prévia (guia da entrega). */
    previewTree?: string | null
    /** Pasta de trabalho no host do OpenCode. */
    workDir: string | null
    /** Prévia aprovada: depois de uma correção dos testes, a mesa testa e consolida sem nova aprovação. */
    approved: boolean
    compileAttempts: number
    testAttempts: number
    /**
     * O turno do agente terminou e a compilação pelo Opex ainda não: fica `true` se o compilador
     * estiver indisponível no servidor, e o Tentar novamente refaz só a compilação.
     */
    compilePending?: boolean
    /** Último descritivo da mudança escrito pelo agente (bloco `changeSummary`), gravado na próxima versão. */
    changeSummary?: string | null
}

/** Processo do Opex que acompanha o turno (OPE-281): é o que distingue a queda por reinício de um turno vivo. */
export interface IRunOwner {
    id: string
    /** Turno iniciado por uma prévia do Opex (mesmo banco, outro processo). */
    preview: boolean
}

/** Turno perdido no reinício do Opex (OPE-281): `pending` = à espera da retomada automática; `exhausted` = tentativas esgotadas. */
export interface IRestartMark {
    status: "pending" | "exhausted"
    stage: string
    at: Date
}

export interface IAgenticWorkbench {
    verification?: import('@/features/agentic/verification').Verification|null
    publishedSha?:string|null
    remoteWaiting?:boolean
    failedImageVerification?:string|null
    _id: Types.ObjectId
    centralId: string
    taskId: string
    taskCode: string
    taskTitle: string
    stage: string
    runState: string
    error: string | null
    lastStage: string | null
    /** Prompt do último turno (o "Tentar novamente" reenvia o texto e os anexos). */
    lastPrompt: { stage: string; text: string; fileIds?: string[] } | null
    /** Instante em que o último turno começou (delimita a execução acompanhada ao reconectar). */
    turnStartedAt: Date | null
    /**
     * Início da etapa em curso, inclusive a encadeada no mesmo turno (OPE-281). A reconexão procura a execução a partir
     * daqui, para não aplicar a uma etapa o resultado da anterior; ausente em mesas antigas = `turnStartedAt`.
     */
    stepStartedAt?: Date | null
    runOwner?: IRunOwner | null
    restart?: IRestartMark | null
    /** Etapa cuja rodada (Adversário ou Sentinela) já foi refeita depois de um reinício: refaz uma vez só. */
    restartRedo?: { stage: string } | null
    /**
     * Instante do "Parar" pedido pelo usuário; distingue a interrupção pedida das perdas (queda,
     * reinício). Enquanto existir, a reconexão automática fica desligada para este episódio.
     */
    stopRequestedAt: Date | null
    /** Desfecho da última tentativa de reconexão (estado estável do ciclo automático do cliente). */
    reconnect: { outcome: string; message: string | null; at: Date } | null
    sessionId: string | null
    sessionDirectory: string | null
    /** IDs de sessões do OpenCode já desvinculadas da mesa e ainda pendentes de exclusão. */
    pendingSessionDeletions: string[]
    branch: string | null
    worktreePath: string | null
    composeProject: string | null
    port: number | null
    /** Instante em que a mesa entrou na fila global do build (`null` fora da fila); define a ordem FIFO. */
    buildQueuedAt: Date | null
    /**
     * Reserva do build: método da prévia e, no modo remoto, tentativa/estado. `dumpRequired` é a
     * política efetiva de backup desta tentativa (false = prévia sem dump, OPE-72); ausente em
     * mesas antigas conta como exigido.
     */
    /**
     * Build da prévia em curso. `attempt`/`statePath` = tentativa do GitHub Action; `job` = comando
     * rodando no host pelo app (`docker compose … up -d --build` ou o script da prévia remota; a
     * reconexão retoma a leitura); `port`/`docker` = como o build foi montado (refazer o comando depois
     * de uma correção); `prepared` = o turno de preparo do agente (dump/commit) já concluiu.
     */
    previewBuild?: {
        method: "local" | "github"
        attempt?: string
        statePath?: string
        dumpRequired?: boolean
        job?: string
        /**
         * `false` = `job` está reservado e o host ainda não confirmou que ele começou (OPE-281): a retomada repete o início com
         * o mesmo id, que o host ignora se o job já existe. `true` (ou ausente, em mesas antigas) = só acompanha.
         */
        jobConfirmed?: boolean
        port?: number
        docker?: { prefix: string; files?: string[] } | null
        prepared?: boolean
        /** O comando terminou com exit 0 e faltava só o teste de saúde (OPE-281): a reconexão segue direto para ele. */
        passed?: boolean
    } | null
    previewUrl: string | null
    previewHealthy: boolean | null
    /** Impressão digital do código que a prévia publicada executa; `null` ou ausente = desconhecida (o guia não oferece links). Plugin: `plugin.previewTree`. */
    previewFingerprint?: string | null
    /** Job do último build da prévia: só a leitura da versão pedida por ele grava `previewFingerprint`. */
    previewVersionFor?: string | null
    /** Fluxo escolhido na abertura da mesa (`preview` sobe a prévia; `auto_pr` vai direto ao PR). */
    agenticFlow: string
    /**
     * Tipo da mesa (OPE-172), congelado na abertura: `repo` (worktree, prévia em container, PR) ou
     * `plugin` (tarefa do tipo Plugin: versões de plugin, prévia ao vivo, sem PR, build nem deploy).
     */
    kind?: "repo" | "plugin"
    /** Mesa Plugin: o plugin, a pasta de trabalho e o andamento do ciclo de versões. */
    plugin?: IWorkbenchPlugin | null
    /** A mesa passou pelo refinamento (OPE-137): passo "Refinamento" na trilha. */
    refinementPhase?: boolean
    /** "Gerar plano após refinar" desta mesa (tarefa > central na abertura; o switch da barra muda). */
    planAfterRefinement?: boolean
    /** Id do refinamento da tarefa espelhado pela sincronização (turno vivo do Agente Refinador). */
    refinementId?: string | null
    /** Perguntas/permissões pendentes do refinamento (só contagens: o conteúdo fica no refinamento). */
    refinementPending?: { forms: number; permissions: number } | null
    /** Backup do MongoDB da prévia (reservado no build); `null` quando a mesa não tem backup. */
    previewBackup: IPreviewBackup | null
    /**
     * Pedido de exclusão da mesa (OPE-68): a intenção fica gravada enquanto a limpeza do ambiente
     * não termina; `null` quando não há exclusão pendente. O registro só é apagado ao final.
     */
    deletionRequestedAt: Date | null
    plans: IPlanVersion[]
    /** Versão do plano aprovado no último "Implementar" (Agente Arquiteto); ausente em mesas antigas. */
    approvedPlanVersion?: number | null
    pendingFeedback: string | null
    /**
     * Agente Sentinela (OPE-232): `nextScope: "fix"` faz a próxima conferência de desvios avaliar só o diff da correção
     * do Adversário (desde `lastHeadSha`); `autoImplementNext` (D10) faz a triagem seguinte implementar sozinha
     * quando não houver decisão nova.
     */
    sentinel?: { nextScope: "fix" | null; autoImplementNext: boolean; lastHeadSha: string | null; pendingDecisions?: number; pendingDeviations?: number } | null
    /** Turno aguardando vaga no limite de mesas da central (`null` quando não há espera). */
    pendingTurn: IPendingTurn | null
    /** Último número de fork usado (os números não se repetem). */
    forkSeq: number
    /** Modelo/variante trocados na mesa por papel (planning, implementation, build, pr); ausente = modelo do papel. */
    modelOverrides?: Partial<Record<string, IModelOverride>> | null
    /** Resumos de forks integrados ao contexto da conversa principal. */
    forkNotes: IForkNote[]
    /** `false` quando os resumos não puderam ser gravados como instrução da sessão: vão no próximo prompt. */
    forkNotesSynced: boolean
    /** Mesa concluída com forks em aberto aguardando a decisão do usuário (política "Sempre perguntar"). */
    forksDonePrompt: { count: number; at: Date } | null
    pr: IWorkbenchPr | null
    pastPrs: IWorkbenchPr[]
    /** Conclusão manual (sem PR) pela ação "Definir etapa": motivo e etapa de origem; `null` na conclusão pelo merge. */
    manualCompletion?: { reason: string; fromStage: string; at: Date } | null
    pendingPermissions: unknown[]
    pendingForms: unknown[]
    usage: { costUsd: number; inputTokens: number; outputTokens: number; reasoningTokens: number }
    heartbeatAt: Date | null
    /**
     * Reserva identificada do próximo turno (OPE-266): disputada pelo Tentar novamente e pela reconferência do
     * merge. Não muda `runState` (a leitura da mesa não a trata como turno órfão) e expira sozinha.
     */
    turnClaim?: { id: string; at: Date } | null
    /**
     * Guia da entrega (OPE-282): `id` é o último guia gerado (`agentic_delivery_guides`), gravado só pela geração; o resto
     * é a última conferência da versão do código (OPE-285). Sem `version`: referência anterior à OPE-285. `request` é o
     * número do pedido de geração que gravou `id`: só um pedido mais novo o troca, e uma conferência sozinha não conta.
     */
    deliveryGuide?: { id: string | null; request?: number | null; ticket: number; checkedAt: Date; error: string | null; version?: { fingerprint: string; tree: string; base: string } | null } | null
    /** Execução automática do guia, uma na vida da mesa (OPE-285): quando foi gasta e por que não chegou a criar o guia. */
    guideAutoRun?: { at: Date; error: string | null } | null
    /**
     * Número da última conferência pedida da versão do código, crescente. Sobe na mesma gravação que publica uma
     * versão: enquanto `deliveryGuide.ticket` for outro, não se sabe se o guia é o da versão publicada.
     */
    guideTicket?: number
    guideRequestedAt?: Date | null
    startedAt: Date
    completedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

const AgenticWorkbenchSchema = new Schema<IAgenticWorkbench>(
    {
        centralId: { type: String, required: true, index: true },
        taskId: { type: String, required: true, unique: true },
        taskCode: { type: String, required: true },
        taskTitle: { type: String, required: true },
        stage: { type: String, required: true, index: true },
        runState: { type: String, required: true, default: "idle" },
        error: { type: String, default: null },
        lastStage: { type: String, default: null },
        lastPrompt: { type: Schema.Types.Mixed, default: null },
        turnStartedAt: { type: Date, default: null },
        stepStartedAt: { type: Date, default: null },
        runOwner: { type: Schema.Types.Mixed, default: null },
        restart: { type: Schema.Types.Mixed, default: null },
        restartRedo: { type: Schema.Types.Mixed, default: null },
        stopRequestedAt: { type: Date, default: null },
        reconnect: { type: Schema.Types.Mixed, default: null },
        sessionId: { type: String, default: null },
        sessionDirectory: { type: String, default: null },
        pendingSessionDeletions: { type: [String], default: [] },
        branch: { type: String, default: null },
        worktreePath: { type: String, default: null },
        composeProject: { type: String, default: null },
        port: { type: Number, default: null },
        buildQueuedAt: { type: Date, default: null },
        previewBuild: { type: Schema.Types.Mixed, default: null },
        previewUrl: { type: String, default: null },
        previewHealthy: { type: Boolean, default: null },
        verification: Schema.Types.Mixed, publishedSha:String, remoteWaiting:Boolean, failedImageVerification:String,
        previewFingerprint: { type: String, default: null },
        previewVersionFor: { type: String, default: null },
        agenticFlow: { type: String, default: "preview" },
        kind: { type: String, enum: ["repo", "plugin"], default: "repo" },
        plugin: { type: Schema.Types.Mixed, default: null },
        refinementPhase: { type: Boolean, default: false },
        planAfterRefinement: { type: Boolean, default: false },
        refinementId: { type: String, default: null },
        refinementPending: { type: Schema.Types.Mixed, default: null },
        previewBackup: { type: Schema.Types.Mixed, default: null },
        deletionRequestedAt: { type: Date, default: null },
        plans: { type: [Schema.Types.Mixed] as unknown as IPlanVersion[], default: [] },
        approvedPlanVersion: { type: Number, default: null },
        pendingFeedback: { type: String, default: null },
        sentinel: { type: Schema.Types.Mixed, default: null },
        pendingTurn: { type: Schema.Types.Mixed, default: null },
        forkSeq: { type: Number, default: 0 },
        modelOverrides: { type: Schema.Types.Mixed, default: null },
        forkNotes: { type: [Schema.Types.Mixed] as unknown as IForkNote[], default: [] },
        forkNotesSynced: { type: Boolean, default: true },
        forksDonePrompt: { type: Schema.Types.Mixed, default: null },
        pr: { type: Schema.Types.Mixed, default: null },
        pastPrs: { type: [Schema.Types.Mixed] as unknown as IWorkbenchPr[], default: [] },
        manualCompletion: { type: Schema.Types.Mixed, default: null },
        pendingPermissions: { type: [Schema.Types.Mixed], default: [] },
        pendingForms: { type: [Schema.Types.Mixed], default: [] },
        usage: { type: Schema.Types.Mixed, default: () => ({ costUsd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 }) },
        heartbeatAt: { type: Date, default: null },
        turnClaim: { type: Schema.Types.Mixed, default: null },
        deliveryGuide: { type: Schema.Types.Mixed, default: null },
        guideAutoRun: { type: Schema.Types.Mixed, default: null },
        guideTicket: { type: Number, default: 0 },
        guideRequestedAt: { type: Date, default: null },
        startedAt: { type: Date, default: () => new Date() },
        completedAt: { type: Date, default: null },
    },
    { collection: "agentic_workbenches", versionKey: false, timestamps: true, minimize: false },
)
// Uma porta por mesa ativa (as concluídas liberam a porta gravando null).
AgenticWorkbenchSchema.index({ port: 1 }, { unique: true, partialFilterExpression: { port: { $type: "number" } } })
// Fila global do build: mesas aguardando, na ordem de chegada.
AgenticWorkbenchSchema.index({ buildQueuedAt: 1 }, { partialFilterExpression: { buildQueuedAt: { $type: "date" } } })
// Retomadas aguardando vaga na central, na ordem de chegada.
AgenticWorkbenchSchema.index({ centralId: 1, "pendingTurn.queuedAt": 1 }, { partialFilterExpression: { "pendingTurn.queuedAt": { $type: "date" } } })
AgenticWorkbenchSchema.index({'verification.status':1,stage:1})

export interface IForkIntegration {
    target: string
    summary: string
    appliedAt: Date
}

export interface IAgenticFork {
    _id: Types.ObjectId
    workbenchId: string
    centralId: string
    taskId: string
    taskCode: string
    /** Número do fork na mesa (1, 2, …; nunca reaproveitado). */
    number: number
    /** Fork pai (fork de fork); `null` quando aberto da conversa principal. */
    parentForkId: string | null
    /** Número do fork pai (mantido mesmo se o pai for descartado). */
    parentNumber: number | null
    /** Resumos de forks filhos integrados à conversa deste fork. */
    childNotes: IForkNote[]
    /** `false` quando os resumos dos filhos não viraram instrução da sessão: vão no próximo prompt. */
    childNotesSynced: boolean
    status: string
    runState: string
    error: string | null
    sessionId: string | null
    sessionDirectory: string | null
    /** `fork`: cópia da sessão principal; `fresh`: sessão nova com o contexto da mesa (mesa sem sessão). */
    origin: string
    /** Modo atual: `plan` (somente leitura) ou `build` (pode alterar arquivos). Ausente (forks antigos) = `plan`. */
    mode?: string
    /** Travado como somente leitura (na abertura ou depois, sem volta): o modo fica `plan`. Ausente = `false`. */
    readOnly?: boolean
    /** Aviso de troca de modo que vai no início da próxima mensagem ao agente (uma vez). */
    pendingModeNote?: string | null
    /** Modelo/variante trocados neste fork; `null` = modelo do papel Fork da conversa. */
    modelOverride?: IModelOverride | null
    /** Etapa da mesa quando o fork foi aberto. */
    forkedFromStage: string
    /** Resumo proposto para integração (em revisão enquanto `integrating`). */
    summary: string | null
    integration: IForkIntegration | null
    lastPrompt: { text: string; fileIds?: string[] } | null
    turnStartedAt: Date | null
    runOwner?: IRunOwner | null
    restart?: IRestartMark | null
    /** "Parar" pedido pelo usuário (a retomada no reinício não religa o fork); um turno novo limpa. */
    stopRequestedAt?: Date | null
    pendingPermissions: unknown[]
    pendingForms: unknown[]
    usage: { costUsd: number; inputTokens: number; outputTokens: number; reasoningTokens: number }
    heartbeatAt: Date | null
    closedAt: Date | null
    createdAt: Date
    updatedAt: Date
}

const AgenticForkSchema = new Schema<IAgenticFork>(
    {
        workbenchId: { type: String, required: true },
        centralId: { type: String, required: true },
        taskId: { type: String, required: true },
        taskCode: { type: String, required: true },
        number: { type: Number, required: true },
        parentForkId: { type: String, default: null },
        parentNumber: { type: Number, default: null },
        childNotes: { type: [Schema.Types.Mixed] as unknown as IForkNote[], default: [] },
        childNotesSynced: { type: Boolean, default: true },
        status: { type: String, required: true, default: "active" },
        runState: { type: String, required: true, default: "idle" },
        error: { type: String, default: null },
        sessionId: { type: String, default: null },
        sessionDirectory: { type: String, default: null },
        origin: { type: String, default: "fork" },
        mode: { type: String, default: "plan" },
        readOnly: { type: Boolean, default: false },
        pendingModeNote: { type: String, default: null },
        modelOverride: { type: Schema.Types.Mixed, default: null },
        forkedFromStage: { type: String, required: true },
        summary: { type: String, default: null },
        integration: { type: Schema.Types.Mixed, default: null },
        lastPrompt: { type: Schema.Types.Mixed, default: null },
        turnStartedAt: { type: Date, default: null },
        runOwner: { type: Schema.Types.Mixed, default: null },
        restart: { type: Schema.Types.Mixed, default: null },
        stopRequestedAt: { type: Date, default: null },
        pendingPermissions: { type: [Schema.Types.Mixed], default: [] },
        pendingForms: { type: [Schema.Types.Mixed], default: [] },
        usage: { type: Schema.Types.Mixed, default: () => ({ costUsd: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 }) },
        heartbeatAt: { type: Date, default: null },
        closedAt: { type: Date, default: null },
    },
    { collection: "agentic_forks", versionKey: false, timestamps: true, minimize: false },
)
AgenticForkSchema.index({ workbenchId: 1, number: 1 }, { unique: true })

export interface IAgenticEvent {
    workbenchId: string
    seq: number
    payload: Record<string, unknown>
    ts: Date
}

const AgenticEventSchema = new Schema<IAgenticEvent>(
    {
        workbenchId: { type: String, required: true },
        seq: { type: Number, required: true },
        payload: { type: Schema.Types.Mixed, required: true },
        ts: { type: Date, required: true, default: () => new Date() },
    },
    { collection: "agentic_events", versionKey: false, minimize: false },
)
AgenticEventSchema.index({ workbenchId: 1, seq: 1 }, { unique: true })

export type AgenticBuildStatus = "running" | "succeeded" | "unhealthy" | "failed" | "interrupted"

export interface IAgenticBuild {
    _id: Types.ObjectId
    workbenchId: string
    /** 1, 2, 3… por mesa. */
    number: number
    status: AgenticBuildStatus
    /** Método da prévia: comando local (`docker compose`) ou o script do GitHub Action. */
    method: "local" | "github"
    startedAt: Date
    endedAt: Date | null
    port: number | null
    /** Prévia no PC (Builder Machine). */
    local: boolean
    /** Comandos de build executados (na ordem: o primeiro e um por correção do agente). */
    commands: string[]
    /** Posição absoluta onde começa a saída da execução atual (retomar a leitura após reiniciar o app). */
    sectionStart: number
    /** Log (com teto: guarda o final; `droppedChars` conta o início descartado). */
    log: string
    /** Tamanho total recebido (posição absoluta do fim do log). */
    logChars: number
    droppedChars: number
    message: string | null
    /** Run do GitHub Actions da execução atual (reconhecido pelo servidor no repositório da central). */
    githubRun: { repo: string; runId: number } | null
}

const AgenticBuildSchema = new Schema<IAgenticBuild>(
    {
        workbenchId: { type: String, required: true },
        number: { type: Number, required: true },
        status: { type: String, required: true, default: "running" },
        method: { type: String, default: "local" },
        startedAt: { type: Date, required: true, default: () => new Date() },
        endedAt: { type: Date, default: null },
        port: { type: Number, default: null },
        local: { type: Boolean, default: false },
        commands: { type: [String], default: [] },
        sectionStart: { type: Number, default: 0 },
        log: { type: String, default: "" },
        logChars: { type: Number, default: 0 },
        droppedChars: { type: Number, default: 0 },
        message: { type: String, default: null },
        githubRun: { type: new Schema({ repo: { type: String, required: true }, runId: { type: Number, required: true } }, { _id: false }), default: null },
    },
    { collection: "agentic_builds", versionKey: false, minimize: false },
)
AgenticBuildSchema.index({ workbenchId: 1, number: 1 }, { unique: true })

/**
 * Job de build já encerrado cuja pasta ainda precisa sair do host (`_id` = id do job; ver `build-job-cleanup.ts`).
 * Sobrevive de propósito à exclusão da mesa e da central.
 */
export interface IAgenticBuildJob {
    _id: string
    workbenchId: string
    /** Quando a rotina pode tentar (de novo). */
    nextAttemptAt: Date
}

const AgenticBuildJobSchema = new Schema<IAgenticBuildJob>(
    {
        _id: { type: String, required: true },
        workbenchId: { type: String, required: true },
        nextAttemptAt: { type: Date, required: true },
    },
    { collection: "agentic_build_jobs", versionKey: false },
)
AgenticBuildJobSchema.index({ nextAttemptAt: 1 })

/**
 * Arquivo anexado a uma mensagem da mesa de trabalho (ou de um fork). O binário fica no Storage S3
 * (`uploadKey` temporária até a confirmação, `key` definitiva); sem `workbenchId`, ainda não foi numa
 * mensagem (a limpeza oportunista remove depois de 24 h).
 */
export interface IAgenticFile {
    _id: Types.ObjectId
    workbenchId: string | null
    forkId: string | null
    name: string
    mediaType: string
    size: number
    key: string
    uploadKey: string | null
    ready: boolean
    claimedAt: Date | null
    createdAt: Date
}

const AgenticFileSchema = new Schema<IAgenticFile>(
    {
        workbenchId: { type: String, default: null },
        forkId: { type: String, default: null },
        name: { type: String, required: true },
        mediaType: { type: String, required: true },
        size: { type: Number, required: true },
        key: { type: String, required: true },
        uploadKey: { type: String, default: null },
        ready: { type: Boolean, default: false },
        claimedAt: { type: Date, default: null },
    },
    { collection: "agentic_files", versionKey: false, timestamps: { createdAt: true, updatedAt: false } },
)
AgenticFileSchema.index({ workbenchId: 1 })
AgenticFileSchema.index({ forkId: 1 })
AgenticFileSchema.index({ workbenchId: 1, createdAt: 1 })

if (process.env.NODE_ENV === "development") {
    delete models.AgenticFile
    delete models.AgenticCentral
    delete models.AgenticWorkbench
    delete models.AgenticFork
    delete models.AgenticEvent
    delete models.AgenticBuild
    delete models.AgenticBuildJob
}

export const AgenticCentral: Model<IAgenticCentral> = (models.AgenticCentral as Model<IAgenticCentral>) || model<IAgenticCentral>("AgenticCentral", AgenticCentralSchema)
export const AgenticWorkbench: Model<IAgenticWorkbench> =
    (models.AgenticWorkbench as Model<IAgenticWorkbench>) || model<IAgenticWorkbench>("AgenticWorkbench", AgenticWorkbenchSchema)
export const AgenticFork: Model<IAgenticFork> = (models.AgenticFork as Model<IAgenticFork>) || model<IAgenticFork>("AgenticFork", AgenticForkSchema)
export const AgenticEvent: Model<IAgenticEvent> = (models.AgenticEvent as Model<IAgenticEvent>) || model<IAgenticEvent>("AgenticEvent", AgenticEventSchema)
export const AgenticBuild: Model<IAgenticBuild> = (models.AgenticBuild as Model<IAgenticBuild>) || model<IAgenticBuild>("AgenticBuild", AgenticBuildSchema)
export const AgenticBuildJob: Model<IAgenticBuildJob> = (models.AgenticBuildJob as Model<IAgenticBuildJob>) || model<IAgenticBuildJob>("AgenticBuildJob", AgenticBuildJobSchema)
export const AgenticFile: Model<IAgenticFile> = (models.AgenticFile as Model<IAgenticFile>) || model<IAgenticFile>("AgenticFile", AgenticFileSchema)
