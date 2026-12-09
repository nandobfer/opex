/**
 * Módulo "Ambientes" (`environments`): ambientes Docker Compose gerenciados pelo app no servidor e no PC
 * (pela conexão do Builder Machine), com build e execução em máquinas diferentes por um registry local.
 * Ver `aicontext/modules/environments.md`.
 */

export const ENVIRONMENTS_FEATURE = "environments" as const
export const ENVIRONMENTS_PATH = "/ambientes"
/** Parâmetro de entrada que abre o modal de um deploy em `/ambientes` (OPE-247; sai da URL ao abrir). */
export const DEPLOY_QUERY_PARAM = "deploy"
/**
 * Link para o log de um deploy (OPE-247): `/ambientes?deploy=<id>` abre o modal do deploy na lista. A rota antiga
 * `/ambientes/deploys/<id>` (OPE-208) redireciona para cá, então links já enviados continuam valendo.
 */
export const deployPath = (deployId: string) => `${ENVIRONMENTS_PATH}?${DEPLOY_QUERY_PARAM}=${encodeURIComponent(deployId)}`
/** Páginas Novo/Editar ambiente (OPE-211: substituíram o modal). */
export const ENVIRONMENT_NEW_PATH = `${ENVIRONMENTS_PATH}/novo`
export const environmentEditPath = (id: string) => `${ENVIRONMENTS_PATH}/${encodeURIComponent(id)}/editar`

/** Página Servidores (OPE-241) e o formulário de um servidor. */
export const ENVIRONMENT_SERVERS_PATH = `${ENVIRONMENTS_PATH}/servidores`
export const ENVIRONMENT_SERVER_NEW_PATH = `${ENVIRONMENT_SERVERS_PATH}/novo`
export const environmentServerPath = (id: string) => `${ENVIRONMENT_SERVERS_PATH}/${encodeURIComponent(id)}`
/** Evento em `private-app`: `{ id, action }` (um servidor foi criado, salvo, removido ou testado). */
export const ENVIRONMENT_SERVERS_EVENT = "environment-servers-updated"
export const ENVIRONMENT_SERVERS_AUDIT_ENTITY = "Servidor"
export const ENVIRONMENT_SERVERS_QUERY_KEY = "environment-servers" as const
/** Nome do Servidor do Opex criado pela migração. */
export const OPEX_SERVER_NAME = "Servidor do Opex"
/** Canais SSH simultâneos por conexão (o sshd aceita `MaxSessions 10` por padrão). */
export const SSH_MAX_CHANNELS = 8
/** Conexão SSH ociosa é fechada depois disto. */
export const SSH_IDLE_MS = 60_000
/** Motivo das ações paradas no portal do cliente quando o servidor não está pronto (sem detalhes do servidor). */
export const PORTAL_SERVER_UNAVAILABLE = "O servidor dos ambientes está indisponível no momento: avise o responsável pelo projeto"
/** Ambientes em outros servidores (OPE-242): o PC só vale com o Servidor do Opex por enquanto. */
export const PC_REMOTE_REASON = "O PC com outros servidores chega na OPE-243: neste servidor, o build e a execução ficam nele"
/** Portal: o dono trocou o servidor e ainda não implantou (só ele decide o que fazer com os dados da origem). */
/** Falha do comando no servidor numa ação do portal (OPE-264): sem a saída, que traz caminhos e arquivos do servidor. */
export const PORTAL_ACTION_FAILED = "Não foi possível concluir a ação no ambiente. Tente novamente; se continuar, avise o responsável pelo projeto"
export const PORTAL_SERVER_CHANGE_PENDING = "Há uma mudança de servidor pendente: o responsável precisa implantar pelo Opex"
/** Leitura do Docker de um servidor na lista: prazo por servidor (um servidor lento não segura os outros). */
export const SERVER_SNAPSHOT_TIMEOUT_MS = 15_000
/** Código das Centrais em servidores remotos no modo Transferir: manifesto e commit por ambiente. */
export const CODE_STORE = ".opex/environments-code"
/** Valor revelado some sozinho da tela depois disto. */
export const REVEAL_TTL_MS = 60_000

/** Evento em `private-app`: `{ id, change }` (um ambiente ou a lista mudou). */
export const ENVIRONMENTS_EVENT = "environments"
export const ENVIRONMENTS_AUDIT_ENTITY = "Ambiente"
export const ENVIRONMENTS_QUERY_KEY = "environments" as const

/** Portal do cliente (`/cliente/ambientes`): evento `{ id, change }` em `private-client-{clientId}`. */
export const CLIENTE_ENVIRONMENTS_EVENT = "cliente-environments-updated"
/** Ações do portal: implantar a ref salva, levantar ou reiniciar (só admin do cliente). */
export const PORTAL_ENVIRONMENT_ACTIONS = ["deploy", "up", "down", "restart"] as const
export type PortalEnvironmentAction = (typeof PORTAL_ENVIRONMENT_ACTIONS)[number]
export const PORTAL_ACTION_LABELS: Record<PortalEnvironmentAction, string> = { deploy: "Implantar", up: "Levantar", down: "Derrubar", restart: "Reiniciar" }
/** Toast de sucesso de cada ação do portal (exaustivo: ação nova sem texto não compila). */
export const PORTAL_ACTION_SUCCESS: Record<PortalEnvironmentAction, string> = { deploy: "Deploy iniciado", up: "Ambiente levantado", down: "Ambiente derrubado", restart: "Ambiente reiniciado" }

/** Container do registry no servidor (só em `127.0.0.1:<porta>`). */
export const REGISTRY_CONTAINER = "opex-registry"
export const REGISTRY_IMAGE = "registry:2"
/** Repositório das imagens no registry: `opex-env/<slug>-<serviço>`. */
export const REGISTRY_NAMESPACE = "opex-env"

/** Arquivos gerados na pasta do ambiente. */
export const OVERRIDE_FILE = "docker-compose.opex.yml"
export const ENV_FILE = ".env.opex"
/**
 * Cópias do override e do `.env.opex` do último deploy concluído (restauradas quando um deploy falha antes de
 * subir), em `$HOME/<isto>/<id do ambiente>` na máquina dos arquivos: pasta só do Opex, nunca a do projeto.
 */
export const DEPLOYED_STORE = ".opex/environments-deployed"
/** Compose gerenciado (OPE-191): a revisão vigente é gravada com este nome na pasta do ambiente a cada deploy. */
export const MANAGED_COMPOSE_FILE = "docker-compose.yml"
/** Tamanho máximo de uma revisão do compose gerenciado (bytes em UTF-8). */
export const MANAGED_COMPOSE_MAX_BYTES = 256 * 1024
/** Revisões do compose gerenciado devolvidas na lista (as mais novas). */
export const COMPOSE_REVISIONS_LIMIT = 50

/** Deploys ficam 90 dias (TTL em `environment_deploys`). */
export const DEPLOY_TTL_SECONDS = 90 * 24 * 60 * 60
/** Log guardado por deploy (o fim, quando passar). */
export const DEPLOY_LOG_MAX = 400_000
/** Intervalo do sinal de vida (e da gravação do log) do deploy em andamento. */
export const DEPLOY_HEARTBEAT_MS = 5_000
/** Sinal de vida mais velho que isto: o processo do deploy morreu e outro pode retomá-lo. */
export const DEPLOY_STALE_MS = 60_000
/** Espera pela URL de saúde depois de subir. */
export const HEALTH_TIMEOUT_MS = 120_000

/** Label do compose usado na descoberta. */
export const COMPOSE_LABELS = {
    project: "com.docker.compose.project",
    service: "com.docker.compose.service",
    workingDir: "com.docker.compose.project.working_dir",
    configFiles: "com.docker.compose.project.config_files",
} as const
export const ENVIRONMENT_VOLUME_LABEL = "dev.opex.environment.id"
