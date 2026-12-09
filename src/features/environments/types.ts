import type { ContainerPortDto } from "./container-ports"
import type { ResourceLimits } from "./resource-limits"
import type { ContainerUsageDto } from "./resource-usage"
import type { BuilderAction, CodeDelivery, ComposeOverrides, EnvironmentLimits, ServiceValues, EnvironmentSource, EnvironmentsBuilder, EnvironmentsSettings, Machine, OriginCleanup } from "./schemas"
import type { ServerAuthKind, ServerKind } from "./server-schemas"

export type DeployStatus = "running" | "success" | "failed"
export type DeployKind = "deploy" | "move" | "delete"

export interface ServiceStatusDto {
    service: string
    container: string
    state: string
    status: string
    ports: string
    /** Portas que o container escuta, onde estão publicadas e como abrem no navegador (OPE-211). */
    listen: ContainerPortDto[]
    cpu: string | null
    memory: string | null
    /** Versão do `package.json` do app no container (`null` = sem o arquivo ou parado). */
    version: string | null
    /** Limites aplicados no container (`docker inspect`; `null` = não lidos). */
    limits: ResourceLimitsDto | null
    /** Uso em números (OPE-211): CPU, RAM e swap do snapshot; disco da leitura a cada 5 min (também no portal, OPE-265). */
    usage: ContainerUsageDto
}

export interface EnvironmentDeploySummaryDto {
    id: string
    kind: DeployKind
    status: DeployStatus
    ref: string | null
    commit: string | null
    buildOn: Machine
    runOn: Machine
    error: string | null
    startedAt: string
    finishedAt: string | null
    /** Duração (`null` enquanto em andamento). */
    durationMs: number | null
    version: string | null
    skipBuild: boolean
    /** Retomado depois de o app reiniciar no meio do deploy. */
    resumed: boolean
    /** Compose gerenciado: revisão gravada por este deploy. */
    composeVersion: number | null
    /** Servidor de destino (OPE-242; `null` = Servidor do Opex) e, no mover entre servidores, a origem e a escolha sobre ela. */
    serverId: string | null
    fromServerId: string | null
    originCleanup: OriginCleanup | null
    /** Deploy parado por volumes sem dono no destino: os nomes que "Vincular volumes" pode ligar ao ambiente (OPE-242). */
    unclaimedVolumes?: { id: string; serverId: string | null; serverName: string; volumes: string[] } | null
}

/** Uma revisão do compose gerenciado na lista (sem o conteúdo). */
export interface ComposeRevisionSummaryDto {
    version: number
    authorId: string
    note: string | null
    createdAt: string
    /** Tamanho em bytes. */
    size: number
    /** Último deploy com sucesso desta revisão. */
    deployedAt: string | null
}

export interface ComposeRevisionDto extends ComposeRevisionSummaryDto {
    content: string
}

/** Compose gerenciado de um ambiente: a vigente (com o conteúdo) e o histórico. */
export interface EnvironmentComposeDto {
    current: ComposeRevisionDto | null
    revisions: ComposeRevisionSummaryDto[]
    /** Revisão implantada (último deploy com sucesso). */
    deployedVersion: number | null
}

/** Valores das variáveis extras para o formulário do dono (`null` = não foi possível ler aquele valor). */
export interface EnvironmentEnvValuesDto {
    items: { key: string; value: string | null }[]
}

export interface EnvironmentDto {
    id: string
    name: string
    slug: string
    source: EnvironmentSource
    /**
     * Repositório do Opex vinculado (OPE-264; adotado e compose gerenciado): os clientes com ele veem o ambiente no
     * portal. Na central é sempre `null` (o vínculo vem da central).
     */
    projectId: string | null
    /** Só os nomes das variáveis extras (os valores ficam cifrados no servidor). */
    envKeys: string[]
    ports: number[]
    healthUrl: string | null
    buildOn: Machine
    runOn: Machine
    /** Limites de recursos salvos (valem no próximo deploy; sem configuração = sem limite). */
    limits: EnvironmentLimits
    /** Os limites já foram configurados (mesmo vazios); `false` = o Editar mostra os aplicados no host. */
    limitsConfigured: boolean
    /** Limites do último deploy com sucesso (`null` = nenhum deploy desde a OPE-193). */
    deployedLimits: EnvironmentLimits | null
    /** Ajustes dos serviços do compose salvos (OPE-211; valem no próximo deploy; `null` = nunca configurado). */
    composeOverrides: ComposeOverrides | null
    /** Ajustes do último deploy com sucesso (`null` = nenhum deploy desde a OPE-211 ou sem ajustes). */
    deployedComposeOverrides: ComposeOverrides | null
    /** Onde está no ar (último deploy com sucesso); `null` = nunca implantado. `serverId` = o servidor (resolvido). */
    deployedOn: { buildOn: Machine; runOn: Machine; serverId?: string | null } | null
    /** Servidor do ambiente (OPE-242; sempre resolvido: sem configuração = o id do Servidor do Opex). */
    serverId: string | null
    serverName: string
    /** O servidor salvo difere do implantado: o próximo deploy move (e pergunta o que fazer na origem). */
    serverChangePending: boolean
    /**
     * Servidor que o próximo deploy retira (resolvido; com `serverChangePending`): onde está implantado ou a origem de um
     * mover que falhou antes de derrubá-la. A confirmação da origem manda este id (e o destino) para o servidor conferir.
     */
    originServerId?: string | null
    /** Origem de um mover que falhou antes de derrubá-la e ainda roda lá (resolvido; `null` = nenhuma). */
    pendingOriginServerId?: string | null
    /** Central em servidor remoto: como o código chega lá. */
    codeDelivery: CodeDelivery
    /** Versão do código do último deploy com sucesso. */
    deployedVersion: string | null
    /** Compose gerenciado: revisão implantada (`null` = nunca, ou outra origem). */
    deployedComposeVersion: number | null
    lastDeploy: EnvironmentDeploySummaryDto | null
    /**
     * Deploy em andamento (OPE-247, só na lista do dono): início e a mesma estimativa do `meta` do stream, para a barra
     * "Implantando" do card. `null` sem deploy em andamento.
     */
    deployProgress?: EnvironmentDeployProgressDto | null
    /** Serviços em execução (snapshot na hora da consulta). */
    services: ServiceStatusDto[]
    createdAt: string
    updatedAt: string
}

/** Cabeçalho do modal do deploy (OPE-247): o resumo (sem o log) e o nome do ambiente ("Ambiente removido" se apagado). */
export interface EnvironmentDeployInfoDto {
    deploy: EnvironmentDeploySummaryDto
    environmentId: string
    environmentName: string
}

/** Progresso do deploy em andamento na lista (OPE-247): o `serverNow` é o `checkedAt` da lista. */
export interface EnvironmentDeployProgressDto {
    deployId: string
    startedAt: string
    estimateMs: number | null
    sampleSize: number
    initial: boolean
}

export interface UnmanagedProjectDto {
    machine: Machine
    /** Servidor onde o projeto roda (OPE-242; no PC, o Servidor do Opex). */
    serverId: string | null
    projectName: string
    workingDir: string | null
    configFiles: string[]
    git: boolean
    /** `owner/repo` do GitHub lido do `origin` da pasta (OPE-264; sem credenciais; `null` = sem git ou outro host). */
    gitRepo: string | null
    /** Repositório do Opex com o mesmo `owner/repo` (sugestão do Adotar; `null` = nenhum). */
    suggestedProjectId: string | null
    containers: number
    running: number
    /** Serviços e portas (internas e publicadas) dos containers, para a busca da lista (OPE-211). */
    services: string[]
    ports: number[]
}

export interface EnvironmentsListDto {
    items: EnvironmentDto[]
    unmanaged: UnmanagedProjectDto[]
    /** Túnel do Builder Machine aberto (o PC está alcançável). */
    pcAvailable: boolean
    pcReason: string | null
    /** CPUs e memória de cada máquina (`null` = não lidas). */
    hosts: Record<Machine, HostCapacityDto | null>
    /** Host dos links das portas (do Servidor do Opex; `null` = o endereço com que a tela foi aberta). */
    portLinkHost: string | null
    /** O Servidor do Opex está pronto para os comandos (OPE-241): sem ele, a lista não lê os Dockers e as ações param. */
    serverAvailable: boolean
    /** O que fazer para o servidor ficar pronto (`null` = pronto). */
    serverReason: string | null
    /** Id do Servidor do Opex (link da página dele). */
    serverId: string | null
    /** Todos os servidores (OPE-242): o do Opex primeiro, com a prontidão, a capacidade e o host dos links. */
    servers: EnvironmentListServerDto[]
    /** Há token em Integrações › GitHub (o modo Clonar precisa dele). */
    githubTokenConfigured: boolean
    checkedAt: string
}

/** Um servidor na lista de ambientes (sem dados de conexão além do host dos links). */
export interface EnvironmentListServerDto {
    id: string
    name: string
    isDefault: boolean
    /** Pronto e respondendo (lido nesta consulta). */
    available: boolean
    reason: string | null
    readiness: ServerReadiness
    /** `usuário@host` (só no dono; para o resumo do seletor). */
    address: string | null
    host: HostCapacityDto | null
    /** Host dos links das portas: `portLinkHost` ou, num remoto, o host SSH (`null` = o endereço da tela). */
    linkHost: string | null
    lastTestOk: boolean | null
}

/** "Ler compose" do formulário: os serviços e os limites declarados no compose (sem o override do app). */
export interface ComposeServicesDto {
    services: {
        name: string
        hasBuild: boolean
        declared: ResourceLimitsDto
        /** Forma dos limites no compose (`mem_limit`/`cpus` ou `deploy.resources`), para a prévia do override. */
        limitStyle: { memory: "service" | "deploy"; cpus: "service" | "deploy" }
        values: ServiceValues
        unreadable: { ports: string[]; volumes: string[] }
    }[]
}

export interface HostCapacityDto {
    cpus: number
    memoryGb: number
    /** Swap total da máquina (`0` = sem swap; `null`/ausente = não lido). */
    swapGb?: number | null
    /** Disco onde o Docker guarda os dados (`null`/ausente = não lido). */
    disk?: { totalBytes: number; usedBytes: number } | null
}

export interface EnvironmentDeployDto extends EnvironmentDeploySummaryDto {
    environmentId: string
    log: string
}

/** Linha do NDJSON do log ao vivo. */
export type DeployEvent = { type: "log"; text: string } | { type: "status"; status: DeployStatus; error: string | null }

/**
 * Primeira linha do stream de um deploy em andamento (só o stream envia, não o hub): início absoluto e
 * a duração estimada pelos deploys anteriores do ambiente (`null` sem histórico). Reenviada a cada conexão.
 * `serverNow` é o instante do servidor ao enviar: a tela corrige o próprio relógio pela diferença.
 */
export type DeployMetaEvent = { type: "meta"; startedAt: string; serverNow: string; estimateMs: number | null; sampleSize: number; initial: boolean }

/** Linhas que o stream do log entrega ao cliente. */
export type DeployStreamEvent = DeployEvent | DeployMetaEvent

export interface EnvironmentsSettingsDto {
    settings: EnvironmentsSettings
    isDefault: boolean
}

/** Prontidão de um servidor para os comandos dos ambientes (OPE-241). */
export type ServerReadiness = "ready" | "incomplete" | "untrusted" | "host-key-mismatch"

export interface ServerLastTestDto {
    ok: boolean
    at: string
    code: string | null
    message: string
    docker: string | null
    compose: string | null
}

/** Servidor visto pela tela e pelas ferramentas: nunca leva senha, chave nem passphrase. */
export interface EnvironmentServerDto {
    id: string
    kind: ServerKind
    isDefault: boolean
    name: string
    host: string | null
    port: number
    username: string | null
    authKind: ServerAuthKind
    hasPassword: boolean
    hasPrivateKey: boolean
    hasPassphrase: boolean
    keyInfo: { type: string | null; fingerprint: string | null; fileName: string | null; encrypted: boolean } | null
    hostFingerprint: string | null
    hostKeyMismatch: { fingerprint: string; detectedAt: string } | null
    lastTest: ServerLastTestDto | null
    settings: EnvironmentsSettings
    readiness: ServerReadiness
    reason: string | null
    environmentCount: number
    environments: { id: string; name: string }[]
    createdAt: string
    updatedAt: string
}

export interface ConnectionTestStepDto {
    label: string
    ok: boolean
    detail: string
}

/** Resultado do Testar conexão (o rascunho do formulário). */
export interface ConnectionTestDto {
    ok: boolean
    steps: ConnectionTestStepDto[]
    /** Código do problema (`SSH_AUTH_KEY`, `DOCKER_MISSING`…), `null` sem problema. */
    code: string | null
    message: string
    /** Impressão digital apresentada pelo host (`null` = não foi possível ler). */
    fingerprint: string | null
    /** O host ainda não é confiado: a tela pede Confiar. */
    needsTrust: boolean
    /** A impressão digital apresentada difere da confiada. */
    mismatch: boolean
    docker: string | null
    compose: string | null
    /** O teste foi do servidor salvo e ficou registrado como o último teste. */
    recorded: boolean
}

/** Inspeção da chave privada (`POST /api/environments/servers/inspect-key`), sem a chave. */
export interface KeyInspectDto {
    type: string | null
    fingerprint: string | null
    encrypted: boolean
    passphraseOk: boolean | null
}

export interface RegistryStatusDto {
    running: boolean
    port: number
    detail: string
}

/** Limites aplicados de fato num container (lidos do `docker inspect`). */
export type ResourceLimitsDto = ResourceLimits
/** Limites aplicados de fato no container do builder. */
export type BuilderLimitsDto = ResourceLimitsDto

/**
 * Estado da linha "Builder do servidor": `missing` = o builder não existe; `unmanageable` = driver sem
 * container (ex.: `docker`), sem limites; `unknown` = o Docker não respondeu.
 */
export type BuilderStatus = "running" | "stopped" | "missing" | "unmanageable" | "unknown"

export interface BuilderLastActionDto {
    action: BuilderAction | "configure" | "pending"
    ok: boolean
    message: string
    at: string
}

export interface EnvironmentsBuilderDto {
    /** Configuração salva (`null` = ainda não gerenciado pelo Opex). */
    config: EnvironmentsBuilder | null
    /** Nome configurado ou, sem configuração, o builder atual do host. */
    name: string | null
    managed: boolean
    status: BuilderStatus
    driver: string | null
    container: string | null
    /** O builder existe no buildx, mas o container dele foi removido (Levantar usaria as opções antigas). */
    containerMissing: boolean
    /** É o builder atual do host (as prévias das mesas também o usam). */
    isHostDefault: boolean
    applied: BuilderLimitsDto | null
    /** Os limites salvos diferem dos aplicados no container. */
    limitsDiffer: boolean
    flags: string[]
    /** Flags do BuildKit que o Opex não recria (se perdem numa recriação). */
    unknownFlags: string[]
    usage: { cpuPercent: number; memoryUsage: string; memoryPercent: number } | null
    host: { cpus: number; memoryGb: number } | null
    /** Valores para "Gerenciar" (lidos do host). */
    suggested: EnvironmentsBuilder
    /** Recriação com `--keep-state` adiada até o build em andamento terminar. */
    pending: { requestedAt: string; reason: string } | null
    lastAction: BuilderLastActionDto | null
    buildRunning: boolean
    /**
     * Reserva vencida da fila do build de um servidor remoto (OPE-242): um build anterior que o Opex não conseguiu conferir
     * (ex.: a conta SSH mudou). "Liberar a fila" tira a reserva depois de o dono conferir que o job terminou.
     */
    staleQueue?: { jobId: string; account: string | null; expiredAt: string } | null
    /** Falha ao ler o Docker do servidor. */
    error: string | null
    checkedAt: string
}

/** Resposta das ações e do salvar: o estado novo e o que aconteceu (texto do toast). */
export interface BuilderResultDto {
    builder: EnvironmentsBuilderDto
    message: string
}

/** Resumo de um deploy no portal (OPE-265): o do dono sem os ids internos de servidor nem os volumes sem dono (ação só do dono). */
export type PortalDeploySummaryDto = Omit<EnvironmentDeploySummaryDto, "serverId" | "fromServerId" | "originCleanup" | "unclaimedVolumes">

/** Cabeçalho do modal do deploy no portal (OPE-265). */
export interface PortalDeployInfoDto {
    deploy: PortalDeploySummaryDto
    environmentId: string
    environmentName: string
}

/** Um serviço no portal: o estado, as portas e (OPE-265) o container, o uso e os limites aplicados. */
export type PortalServiceDto = Pick<ServiceStatusDto, "service" | "container" | "state" | "status" | "version" | "listen" | "limits" | "usage">

/**
 * Ambiente visto no **portal do cliente** (os ambientes dos repositórios do cliente: o de central pela central, o
 * adotado e o de compose gerenciado pelo `projectId`, OPE-264). Desde a OPE-265 leva o uso dos containers, o container
 * e o deploy completo (decisão do dono); sem variáveis, caminhos, dados SSH, portas liberadas nem os limites e ajustes
 * salvos.
 */
export interface PortalEnvironmentDto {
    id: string
    name: string
    slug: string
    /** Ref (branch/tag) que o ambiente implanta; `null` = sem ref (adotado ou compose gerenciado). */
    ref: string | null
    /** Origem do ambiente (OPE-265, filtro Origem): só o tipo; os caminhos da origem continuam fora. */
    origin: "central" | "managed" | "adopted"
    /** Nome do servidor onde o ambiente roda (OPE-242; sem host, usuário nem dados de conexão). */
    serverName: string
    health: "running" | "partial" | "stopped" | "never"
    /** Versão do código no ar (último deploy com sucesso). */
    deployedVersion: string | null
    services: PortalServiceDto[]
    /** Onde os containers rodam e a capacidade da máquina (base do % sem limite; OPE-265). */
    usageContext: { machine: Machine; capacity: HostCapacityDto | null }
    /** Host dos links das portas (`null` = o endereço com que a tela foi aberta). */
    portLinkHost: string | null
    /** As portas viram link (OPE-242: `false` num servidor remoto sem endereço dos links configurado). */
    portLinks: boolean
    lastDeploy: PortalDeploySummaryDto | null
    /** Barra "Implantando" (OPE-265; `null` sem deploy em andamento). */
    deployProgress: EnvironmentDeployProgressDto | null
    /** Há um deploy em andamento (as ações ficam bloqueadas). */
    deploying: boolean
    /** As ações estão paradas porque o servidor não está pronto (OPE-241; `null` = liberadas). */
    blockedReason: string | null
    /** Motivo de os Logs estarem indisponíveis (OPE-265, a regra do dono com texto neutro; `null` = pode ler). */
    logsBlockedReason: string | null
}
