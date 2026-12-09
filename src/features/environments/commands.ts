import { posix } from "node:path"
import { cancelForwardCommand, cancelReverseForwardCommand, forwardPortCommand, muxCommand, quote, reverseForwardCommand } from "@/features/local-docker/commands"
import { CODE_STORE, COMPOSE_LABELS, DEPLOYED_STORE, ENV_FILE, ENVIRONMENT_VOLUME_LABEL, OVERRIDE_FILE, REGISTRY_CONTAINER, REGISTRY_IMAGE, REGISTRY_NAMESPACE } from "./constants"
import { parseContainerPorts, type ContainerPort } from "./container-ports"
import { appliedLimits, round2, type ResourceLimits } from "./resource-limits"
import { parseDockerBytes } from "./resource-usage"
import type { EnvironmentsBuilder, EnvironmentsSettings, Machine } from "./schemas"

/**
 * Comandos (puros) do módulo Ambientes. Rodam no host do OpenCode; o Docker do PC é alcançado pelo
 * contexto do Builder Machine (`DOCKER_CONTEXT`) e a pasta de um projeto adotado no PC, pela conexão
 * mestra (`muxCommand`). Todo valor variável vem de schema validado ou passa por `quote`.
 */

/** Onde o comando roda e com qual Docker. */
export interface DockerTarget {
    /** Máquina do daemon. */
    machine: Machine
    /** Contexto do Docker do PC no host (Builder Machine). */
    context: string
    /** Builder do buildx do PC (build no PC). */
    builder: string
    /** Builder do buildx do servidor configurado em Ambientes (`null`/ausente = o padrão do host). */
    serverBuilder?: EnvironmentsBuilder | null
}

/** Pasta e arquivos do compose de um ambiente. */
export interface ComposePlan {
    projectName: string
    /** Pasta (já pronta para o shell: entre aspas ou com `$HOME`). */
    dir: string
    /** Onde estão os arquivos: `server` (host do OpenCode) ou `pc` (projeto adotado do PC). */
    filesOn: Machine
    composeFiles: string[]
    services: string[]
}

/** Pasta de um ambiente de central no servidor. */
export const envDir = (settings: EnvironmentsSettings, slug: string) => `"$HOME/${settings.baseDir}/${slug}"`
export const envBase = (settings: EnvironmentsSettings) => `"$HOME/${settings.baseDir}"`

/** `docker` apontando para a máquina certa (vale só para arquivos no servidor). */
function dockerPrefix(target: DockerTarget, build = false): string {
    if (target.machine === "server") return build && target.serverBuilder ? `BUILDX_BUILDER=${target.serverBuilder.name} ` : ""
    return `DOCKER_CONTEXT=${target.context} ${build ? `BUILDX_BUILDER=${target.builder} ` : ""}`
}

const ENV_FILES = `$( [ -f .env ] && echo --env-file .env ) $( [ -f ${ENV_FILE} ] && echo --env-file ${ENV_FILE} )`
/** O override só entra quando existe (projeto adotado ainda não implantado pelo app não tem). */
const OVERRIDE_ARG = `$( [ -f ${OVERRIDE_FILE} ] && echo -f ${OVERRIDE_FILE} )`

/** `docker compose` do ambiente com os arquivos dele (e o override gerado, quando pedido). */
export function composeCommand(plan: ComposePlan, target: DockerTarget, args: string, options: { override?: boolean; build?: boolean } = {}): string {
    const files = plan.composeFiles.map((file) => `-f ${quote(file)}`).join(" ")
    const compose = `docker compose -p ${plan.projectName} ${ENV_FILES} ${files}${options.override === false ? "" : ` ${OVERRIDE_ARG}`} ${args}`
    if (plan.filesOn === "pc") return muxCommand(`cd ${plan.dir} && ${compose}`)
    return `cd ${plan.dir} && ${dockerPrefix(target, options.build)}${compose}`
}

const servicesArg = (plan: ComposePlan) => plan.services.map(quote).join(" ")

export const configCommand = (plan: ComposePlan, target: DockerTarget) => composeCommand(plan, target, "config --format json", { override: false })
/** Build só dos serviços que buildam (os com imagem própria ficam de fora; OPE-211). */
export const buildCommand = (plan: ComposePlan, target: DockerTarget, services: readonly string[]) => composeCommand(plan, target, `build ${services.map(quote).join(" ")}`.trim(), { build: true })
export const upCommand = (plan: ComposePlan, target: DockerTarget, build: boolean) => composeCommand(plan, target, `up -d ${build ? "--build" : "--no-build"} --remove-orphans ${servicesArg(plan)}`.trim(), { build })
export const pushCommand = (plan: ComposePlan, target: DockerTarget, services: string[]) => composeCommand(plan, target, `push ${services.map(quote).join(" ")}`.trim())
export const pullCommand = (plan: ComposePlan, target: DockerTarget) => composeCommand(plan, target, `pull ${servicesArg(plan)}`.trim())
/** `pull` só dos serviços com imagem própria (OPE-211; build e execução na mesma máquina). */
export const pullServicesCommand = (plan: ComposePlan, target: DockerTarget, services: string[]) => composeCommand(plan, target, `pull ${services.map(quote).join(" ")}`.trim())
/** Confere o compose com o override do app (OPE-211), sem imprimir nada (a saída traria as variáveis). */
export const overrideCheckCommand = (plan: ComposePlan, target: DockerTarget) => composeCommand(plan, target, "config --quiet")
export const startCommand = (plan: ComposePlan, target: DockerTarget) => composeCommand(plan, target, `up -d --no-build ${servicesArg(plan)}`.trim())
export const downCommand = (plan: ComposePlan, target: DockerTarget, volumes = false) => composeCommand(plan, target, `down --remove-orphans${volumes ? " -v" : ""}`)
export const restartCommand = (plan: ComposePlan, target: DockerTarget) => composeCommand(plan, target, `restart ${servicesArg(plan)}`.trim())

/** Linha com a pasta esperada do projeto na saída de `composeOwnersCommand`. */
export const OWNER_WANT = "@@opex-want"
export const OWNER_VOLUME = "@@opex-volume"
/** Linha de `mountedVolumesCommand`: um volume montado pelos containers do ambiente (nome e criação). */
export const MOUNTED_VOLUME = "@@opex-mounted"

/** Volume do ambiente reconhecido num servidor: o nome e o instante de criação no Docker (recriado = outro volume). */
export interface KnownVolume {
    name: string
    createdAt: string
}

/**
 * Volumes montados pelos containers do ambiente (os do projeto com a pasta dele) na máquina de origem (OPE-242, F10):
 * registrados antes de derrubar a origem, para o retorno reconhecer os volumes legados (sem o label do Opex) que ficaram
 * lá com "Manter". Imprime `@@opex-mounted <nome> <criação>`; falha do Docker = saída não zero.
 */
export function mountedVolumesCommand(plan: Pick<ComposePlan, "projectName" | "dir">, target: Pick<DockerTarget, "machine" | "context">): string {
    const label = quote(`label=${COMPOSE_LABELS.project}=${plan.projectName}`)
    const workingDir = quote(`{{index .Config.Labels "${COMPOSE_LABELS.workingDir}"}}`)
    const mounts = quote(`{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name}}{{end}}{{end}}`)
    return [
        "set -o pipefail",
        ...(target.machine === "pc" ? [`export DOCKER_CONTEXT=${target.context}`] : []),
        `want=${plan.dir}`,
        `ids=$(docker ps -a -q --filter ${label}) || exit 1`,
        `for id in $ids; do wd=$(docker inspect --format ${workingDir} "$id") || exit 1; [ "\${wd%/}" = "\${want%/}" ] || continue; docker inspect --format ${mounts} "$id" || exit 1; done | LC_ALL=C sort -u | while IFS= read -r volume; do
            [ -n "$volume" ] || continue
            created=$(docker volume inspect --format '{{.CreatedAt}}' "$volume") || exit 1
            printf '%s %s %s\\n' ${MOUNTED_VOLUME} "$volume" "$created"
        done`,
    ].join("; ")
}

/** Os volumes de `mountedVolumesCommand`. */
export function parseMountedVolumes(output: string): KnownVolume[] {
    return output
        .split("\n")
        .filter((line) => line.startsWith(`${MOUNTED_VOLUME} `))
        .map((line) => line.slice(MOUNTED_VOLUME.length + 1).trim().split(/\s+/))
        .filter((parts): parts is [string, string] => parts.length === 2 && Boolean(parts[0]) && Boolean(parts[1]))
        .map(([name, createdAt]) => ({ name, createdAt }))
}

/**
 * Dono do projeto do Compose com o nome do ambiente no Docker do destino (OPE-242, F4): imprime a pasta esperada (a do
 * ambiente), as pastas (`working_dir`) dos containers e cada volume do projeto sem o label deste ambiente, com o instante
 * de criação quando ele não tem dono nenhum (`-` quando é de outro ambiente).
 */
export function composeOwnersCommand(plan: Pick<ComposePlan, "projectName" | "dir">, environmentId: string): string {
    const label = quote(`label=${COMPOSE_LABELS.project}=${plan.projectName}`)
    const ownerFormat = quote(`{{index .Labels "${ENVIRONMENT_VOLUME_LABEL}"}}|{{.CreatedAt}}`)
    // Falha do Docker (ps ou volumes) = saída não zero: o deploy não segue sem saber se o nome está livre.
    return [
        "set -o pipefail",
        `printf '%s %s\\n' ${OWNER_WANT} ${plan.dir}`,
        `docker ps -a --filter ${label} --format ${quote(`{{.Label "${COMPOSE_LABELS.workingDir}"}}`)} | LC_ALL=C sort -u && volumes=$(docker volume ls -q --filter ${label}) && while IFS= read -r volume; do
            [ -n "$volume" ] || continue
            info=$(docker volume inspect --format ${ownerFormat} "$volume") || exit 1
            owner="\${info%%|*}"; created="\${info#*|}"
            [ "$owner" = ${quote(environmentId)} ] && continue
            [ -z "$owner" ] || created=-
            printf '%s %s %s\\n' ${OWNER_VOLUME} "$volume" "$created"
        done <<< "$volumes"`,
    ].join("; ")
}

/** Colisões do projeto do Compose no destino, separadas pelo que o dono pode resolver (OPE-242). */
export interface ComposeCollisions {
    /** Pastas de containers de outro projeto com o mesmo nome. */
    dirs: string[]
    /** Volumes com o label de outro ambiente (nunca vinculáveis). */
    labeled: string[]
    /** Volumes sem dono nem registro: só um vínculo confirmado pelo dono os torna do ambiente. */
    unclaimed: KnownVolume[]
}

/**
 * As colisões de `composeOwnersCommand`. Um volume sem label vale como do ambiente só se foi registrado montado pelos
 * containers dele naquele servidor ou vinculado pelo dono (`known`: mesmo nome e mesma criação). A idade do volume não
 * prova nada.
 */
export function composeCollisions(output: string, known: readonly KnownVolume[] = []): ComposeCollisions {
    const lines = output.split("\n").map((line) => line.replace(/\r$/, ""))
    const want = lines.find((line) => line.startsWith(`${OWNER_WANT} `))?.slice(OWNER_WANT.length + 1).replace(/\/+$/, "") ?? null
    const dirs = lines.filter((line) => !line.startsWith("@@opex-") && line.trim() !== "").map((line) => line.trim().replace(/\/+$/, ""))
    const foreign = dirs
        .filter((dir) => dir !== want)
        .map((dir) => (dir === "<no value>" ? "pasta desconhecida" : dir))
        .filter((dir, index, all) => all.indexOf(dir) === index)
    const volumes = lines.filter((line) => line.startsWith(`${OWNER_VOLUME} `)).map((line) => line.slice(OWNER_VOLUME.length + 1).trim().split(/\s+/))
    const labeled = volumes.filter(([, created]) => !created || created === "-").map(([name]) => name!)
    const unclaimed = volumes
        .filter(([, created]) => created && created !== "-")
        .filter(([name, created]) => !known.some((volume) => volume.name === name && volume.createdAt === created))
        .map(([name, created]) => ({ name: name!, createdAt: created! }))
    return { dirs: foreign, labeled, unclaimed }
}

/** Pastas de containers alheios e volumes que não são deste ambiente (ver `composeCollisions`). */
export function foreignComposeOwners(output: string, known: readonly KnownVolume[] = []): string[] {
    const { dirs, labeled, unclaimed } = composeCollisions(output, known)
    return [...dirs, ...[...labeled, ...unclaimed.map((volume) => volume.name)].sort().map((name) => `volume ${name}`)]
}
/** Imprime `present` quando todas as imagens existem no Docker da máquina (`missing` senão). */
export function imagesExistCommand(plan: Pick<ComposePlan, "filesOn">, target: DockerTarget, images: string[]): string {
    const inspect = `docker image inspect ${images.map(quote).join(" ")} > /dev/null 2>&1 && echo present || echo missing`
    if (plan.filesOn === "pc") return muxCommand(inspect)
    return `${dockerPrefix(target)}${inspect}`
}

export const logsCommand = (plan: ComposePlan, target: DockerTarget) => composeCommand(plan, target, "logs --tail 200 --no-color")

/**
 * `config` sem resolver os `env_file` nem interpolar: não falha quando falta um arquivo de
 * variáveis ou uma variável obrigatória, e traz o caminho absoluto de cada `env_file` declarado.
 */
export const envFilesConfigCommand = (plan: ComposePlan, target: DockerTarget) => composeCommand(plan, target, "config --no-env-resolution --no-interpolate --format json", { override: false })

/**
 * Arquivos de variáveis obrigatórios (`env_file` com `required` diferente de `false`) declarados
 * pelo compose do projeto, sem repetição. Fica de fora caminho ainda com `$` (não dá para saber o
 * nome) e o `.env.opex`, que é do app.
 */
export function parseEnvFiles(output: string): string[] {
    const start = output.indexOf("{")
    if (start < 0) return []
    let parsed: { services?: Record<string, { env_file?: unknown }> }
    try {
        parsed = JSON.parse(output.slice(start)) as { services?: Record<string, { env_file?: unknown }> }
    } catch {
        return []
    }
    const files = new Set<string>()
    for (const service of Object.values(parsed.services ?? {})) {
        const raw = service?.env_file
        const entries = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw]
        for (const entry of entries) {
            const item = typeof entry === "string" ? { path: entry, required: true } : (entry as { path?: unknown; required?: unknown } | null)
            if (!item || typeof item.path !== "string" || item.required === false) continue
            const path = item.path.trim()
            if (!path || path.includes("$") || posix.basename(path) === ENV_FILE) continue
            files.add(path)
        }
    }
    return [...files]
}

const CREATED_MARK = "@@opex-env-file-created "

/**
 * Cria vazio (com a pasta) cada arquivo de variáveis que ainda não existe; nunca toca num arquivo
 * que existe. Imprime `@@opex-env-file-created <caminho>` por arquivo criado (relativo à pasta do
 * ambiente quando está dentro dela).
 */
export function ensureEnvFilesCommand(plan: Pick<ComposePlan, "dir" | "filesOn">, files: string[]): string {
    if (!files.length) return "true"
    const command = `cd ${plan.dir} && umask 077 && for f in ${files.map(quote).join(" ")}; do if [ ! -e "$f" ]; then mkdir -p "$(dirname "$f")" && : >> "$f" && printf '${CREATED_MARK}%s\\n' "\${f#"$PWD"/}"; fi; done; true`
    return plan.filesOn === "pc" ? muxCommand(command) : command
}

export function parseCreatedEnvFiles(output: string): string[] {
    return output
        .split("\n")
        .map((line) => line.replace(/\r$/, ""))
        .filter((line) => line.startsWith(CREATED_MARK))
        .map((line) => line.slice(CREATED_MARK.length).trim())
        .filter(Boolean)
}

/** Grava um arquivo na pasta (em base64, sem depender de aspas; o debug mostra só o nome). */
export function writeFileCommand(plan: Pick<ComposePlan, "dir" | "filesOn">, file: string, content: string): string {
    const encoded = Buffer.from(content, "utf8").toString("base64")
    const write = `umask 077 && printf %s ${quote(encoded)} | base64 -d > ${plan.dir}/${file}`
    return plan.filesOn === "pc" ? muxCommand(write) : write
}

/**
 * `.env.opex` (variáveis extras do ambiente). O compose interpola `$` em valores com aspas
 * duplas: `$` vira `$$` para o valor chegar literal ao container.
 */
export function envFileContent(vars: { key: string; value: string }[]): string {
    return vars.map(({ key, value }) => `${key}=${JSON.stringify(value).replace(/\$/g, "$$$$")}`).join("\n") + (vars.length ? "\n" : "")
}

/**
 * Caminho do `.env.opex` (gravado na pasta do ambiente) visto do diretório do projeto do compose,
 * que é a pasta do primeiro `-f` (ex.: `deploy/docker-compose.yml` → `../.env.opex`).
 */
export function envFileFromProject(plan: Pick<ComposePlan, "composeFiles">): string {
    const first = plan.composeFiles[0] ?? ""
    if (!first || first.startsWith("/")) return ENV_FILE
    return posix.join(posix.relative(posix.dirname(first), "."), ENV_FILE)
}

/**
 * Commit da ref no repositório: branch remota (`origin/<ref>`), tag (`refs/tags/<ref>`) ou commit,
 * nessa ordem; falha com mensagem quando nenhuma existe.
 */
function resolveRefCommand(repo: string, ref: string): string {
    const git = `git -C ${quote(repo)} rev-parse --verify --quiet`
    return `sha=$(${git} ${quote(`origin/${ref}^{commit}`)} || ${git} ${quote(`refs/tags/${ref}^{commit}`)} || ${git} ${quote(`${ref}^{commit}`)}) || { echo "Ref não encontrada: ${ref.replace(/"/g, "")}" >&2; exit 1; }`
}

/** Prepara o worktree do ambiente de central (cria na 1ª vez; depois só `checkout --detach`) e imprime o commit. */
export function centralCheckoutCommand(settings: EnvironmentsSettings, repo: string, slug: string, ref: string): string {
    const dir = envDir(settings, slug)
    return [
        `git -C ${quote(repo)} fetch origin --prune --tags`,
        resolveRefCommand(repo, ref),
        `if [ -e ${dir}/.git ]; then git -C ${dir} checkout --detach "$sha"; else mkdir -p ${envBase(settings)} && git -C ${quote(repo)} worktree add --detach ${dir} "$sha"; fi`,
        `git -C ${dir} rev-parse --short=12 HEAD`,
    ].join(" && ")
}

/**
 * "Ler compose" de uma central (OPE-193): o `config` sem interpolação nem variáveis do compose da ref,
 * numa pasta temporária com só os YAML da ref (`git archive`), apagada no fim. O worktree do ambiente
 * no ar não é tocado.
 */
export function centralComposeConfigCommand(repo: string, ref: string, composeFile: string): string {
    const read = [
        `git -C ${quote(repo)} archive "$sha" -- ${quote(composeFile)} ${quote(":(glob)**/*.y*ml")} | tar -x -C "$tmp"`,
        `cd "$tmp"`,
        `docker compose -p opex-read -f ${quote(composeFile)} config --no-env-resolution --no-interpolate --format json`,
    ].join(" && ")
    return [`git -C ${quote(repo)} fetch origin --prune --tags`, resolveRefCommand(repo, ref), `tmp=$(mktemp -d)`, `{ ${read}; }; rc=$?; cd / && rm -rf "$tmp"; exit $rc`].join(" && ")
}

/** Adotado com git: `pull` opcional e o commit; sem git: nada (o redeploy só refaz o build). */
export function adoptedRevisionCommand(plan: Pick<ComposePlan, "dir" | "filesOn">, pull: boolean): string {
    const command = `${pull ? `git -C ${plan.dir} pull --ff-only && ` : ""}git -C ${plan.dir} rev-parse --short=12 HEAD`
    return plan.filesOn === "pc" ? muxCommand(command) : command
}

/**
 * Quais pastas são repositórios git e o `origin` delas (`yes<TAB>pasta<TAB>origin` por linha; OPE-264). A URL do
 * `origin` pode trazer credencial: o `sed` tira o `usuário[:token]@` ainda no host (a saída não leva o segredo) e só
 * `parseGitDirs` a lê, em memória, guardando o `owner/repo`. Rode com `quiet` (a saída não vai ao debug).
 */
export function gitDirsCommand(machine: Machine, dirs: string[]): string {
    const command = `for d in ${dirs.map(quote).join(" ")}; do if git -C "$d" rev-parse --is-inside-work-tree >/dev/null 2>&1; then printf 'yes\\t%s\\t%s\\n' "$d" "$(git -C "$d" remote get-url origin 2>/dev/null | head -n 1 | sed -E 's#^([A-Za-z][A-Za-z0-9+.-]*://)[^/@]*@#\\1#')"; fi; done; true`
    return machine === "pc" ? muxCommand(command) : command
}

/** Pastas com git → `owner/repo` do GitHub do `origin` (`null` = sem `origin` ou outro host). Nunca a URL crua. */
export function parseGitDirs(output: string): Map<string, string | null> {
    return new Map(
        output
            .split("\n")
            .map((line) => line.split("\t"))
            .filter(([flag, dir]) => flag === "yes" && dir?.trim())
            .map(([, dir, remote]) => [dir!.trim(), githubRepoOfRemote(remote ?? "")] as const),
    )
}

const GITHUB_PART = /^[A-Za-z0-9_.-]{1,100}$/

/**
 * `owner/repo` (minúsculo) de uma URL de remote do GitHub (OPE-264, puro): `git@github.com:o/r(.git)`,
 * `ssh://git@github.com[:22]/o/r(.git)` e `https://[usuário[:token]@]github.com/o/r(.git)`. Usuário e token são
 * descartados; outro host ou formato inválido = `null`.
 */
export function githubRepoOfRemote(remote: string): string | null {
    const value = remote.trim()
    if (!value) return null
    let path: string | null = null
    const scp = /^[A-Za-z0-9_.-]+@github\.com:(.+)$/i.exec(value)
    if (scp) path = scp[1]!
    else {
        try {
            const url = new URL(value)
            if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol) || url.hostname.toLowerCase() !== "github.com") return null
            path = url.pathname
        } catch {
            return null
        }
    }
    const parts = path
        .replace(/^\/+/, "")
        .replace(/\/+$/, "")
        .replace(/\.git$/i, "")
        .split("/")
    if (parts.length !== 2 || !parts.every((part) => GITHUB_PART.test(part) && part !== "." && part !== "..")) return null
    return `${parts[0]}/${parts[1]}`.toLowerCase()
}

/** Tags de um repositório do registry e o catálogo. */
export const registryTagsCommand = (settings: EnvironmentsSettings, repository: string) => `curl -fsS http://127.0.0.1:${settings.registryPort}/v2/${repository}/tags/list`
export const registryCatalogCommand = (settings: EnvironmentsSettings) => `curl -fsS 'http://127.0.0.1:${settings.registryPort}/v2/_catalog?n=1000'`

export function removeWorktreeCommand(settings: EnvironmentsSettings, repo: string, slug: string): string {
    return `git -C ${quote(repo)} worktree remove --force ${envDir(settings, slug)} 2>/dev/null || rm -rf ${envDir(settings, slug)}; git -C ${quote(repo)} worktree prune; true`
}

// --- Central em servidor remoto (OPE-242) ------------------------------------------------------------------------

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "")

/** Pasta só do Opex com o manifesto e o commit do código transferido de um ambiente (no servidor remoto). */
export const codeStore = (environmentId: string) => `"$HOME/${CODE_STORE}/${safeId(environmentId)}"`

/** URL do repositório aceita para clonar (https, sem credencial embutida). */
export function repoUrlProblem(url: string): string | null {
    if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[A-Za-z0-9._~/-]+$/.test(url)) return "O repositório da central não tem uma URL https válida (confira o projeto vinculado)"
    return null
}

/**
 * Credencial do git lida da variável `OPEX_GIT_TOKEN` (chega pela entrada padrão do executor, nunca no texto do comando,
 * no arquivo temporário nem no `.git/config`). O helper vazio antes zera os helpers do servidor.
 */
const GIT_CREDENTIAL = `-c credential.helper= -c credential.helper='!f() { echo username=x-access-token; echo "password=$OPEX_GIT_TOKEN"; }; f'`

/** Variável que o modo Clonar recebe pela entrada padrão (`HostRunOptions.secretEnv`). */
export const GIT_TOKEN_ENV = "OPEX_GIT_TOKEN"

/** Commit da ref na pasta `dir` (já pronta para o shell): branch remota, tag ou commit, nessa ordem. */
function resolveRefIn(dir: string, ref: string): string {
    const git = `git -C ${dir} rev-parse --verify --quiet`
    return `sha=$(${git} ${quote(`origin/${ref}^{commit}`)} || ${git} ${quote(`refs/tags/${ref}^{commit}`)} || ${git} ${quote(`${ref}^{commit}`)}) || { echo "Ref não encontrada: ${ref.replace(/"/g, "")}" >&2; exit 1; }`
}

/**
 * Clonar no servidor: a pasta do ambiente vira um repositório do GitHub (a primeira vez com `init` + `remote add`, inclusive
 * quando a pasta veio de uma transferência), busca a ref com a credencial do Opex e faz `checkout --detach -f` (os arquivos
 * não rastreados que o Opex gera ficam). Imprime o commit.
 *
 * Inventário do código instalado (o mesmo manifesto do Transferir): antes do checkout, os arquivos do manifesto anterior
 * que não estão no commit novo saem (vindos de uma transferência, o git não os conhece); depois, o manifesto passa a ser
 * os arquivos rastreados do commit. Assim trocar de modo nunca deixa arquivos de uma ref anterior na pasta.
 */
export function remoteCentralCloneCommand(settings: EnvironmentsSettings, slug: string, repoUrl: string, ref: string, environmentId: string): string {
    const dir = envDir(settings, slug)
    return [
        `mkdir -p ${dir}`,
        `s=${codeStore(environmentId)}`,
        `d=${dir}`,
        `mkdir -p "$s"`,
        `if [ -d ${dir}/.git ]; then git -C ${dir} remote set-url origin ${quote(repoUrl)} 2>/dev/null || git -C ${dir} remote add origin ${quote(repoUrl)}; else git -C ${dir} init -q && git -C ${dir} remote add origin ${quote(repoUrl)}; fi`,
        `GIT_TERMINAL_PROMPT=0 git -C ${dir} ${GIT_CREDENTIAL} fetch origin --prune --tags`,
        resolveRefIn(dir, ref),
        `{ if [ -f "$s/files0" ]; then git -C ${dir} ls-tree -r -z --name-only "$sha" | LC_ALL=C sort -z > "$s/files0.new" && ${REMOVE_LEFT_FILES}; rm -f "$s/files0.new"; fi; }`,
        `git -C ${dir} checkout -q --detach -f "$sha"`,
        `git -C ${dir} ls-files -z | LC_ALL=C sort -z > "$s/files0"`,
        `printf %s "$sha" > "$s/commit"`,
        `git -C ${dir} rev-parse --short=12 HEAD`,
    ].join(" && ")
}

/** Transferir pelo Opex, no Servidor do Opex: busca e resolve a ref no repositório da central e imprime o commit inteiro. */
export function centralResolveCommand(repo: string, ref: string): string {
    const resolve = `sha=$(git -C ${quote(repo)} rev-parse --verify --quiet ${quote(`origin/${ref}^{commit}`)} || git -C ${quote(repo)} rev-parse --verify --quiet ${quote(`refs/tags/${ref}^{commit}`)} || git -C ${quote(repo)} rev-parse --verify --quiet ${quote(`${ref}^{commit}`)}) || { echo "Ref não encontrada: ${ref.replace(/"/g, "")}" >&2; exit 1; }`
    return [`git -C ${quote(repo)} fetch origin --prune --tags`, resolve, `echo "$sha"`].join(" && ")
}

/** Commit inteiro (40 hex) na saída (`null` sem ele). */
export function parseFullCommit(output: string): string | null {
    const match = /\b([0-9a-f]{40})\b/.exec(output)
    return match ? match[1]! : null
}

/** O código da ref em `tar.gz` na saída padrão (só os arquivos rastreados, sem `.git`). */
export function archiveCommand(repo: string, sha: string): string {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("Commit inválido para o git archive")
    return `git -C ${quote(repo)} archive --format=tar.gz ${sha}`
}

/**
 * Inventário do código (manifesto) delimitado por NUL (OPE-242, F5): os nomes vão crus, sem aspas nem escapes (aspas,
 * quebra de linha), nos dois modos e na comparação. Remove da pasta (`$d`) o que estava em `$s/files0` e não está em
 * `$s/files0.new`.
 */
const REMOVE_LEFT_FILES = `LC_ALL=C comm -z -23 "$s/files0" "$s/files0.new" | while IFS= read -r -d '' f; do rm -f -- "$d/$f"; done`

/** Recebe o `tar.gz` pela entrada padrão numa pasta de preparo (no servidor remoto). */
export function transferReceiveCommand(environmentId: string): string {
    return `umask 022 && s=${codeStore(environmentId)} && rm -rf "$s/incoming" && mkdir -p "$s/incoming" && tar -xzf - -C "$s/incoming"`
}

/**
 * Aplica o código recebido na pasta do ambiente: remove os arquivos que estavam no manifesto anterior e saíram da ref,
 * copia os novos por cima (os arquivos gerados pelo Opex, fora do manifesto, ficam), troca o manifesto e grava o
 * commit. Imprime o commit curto.
 */
export function transferApplyCommand(settings: EnvironmentsSettings, slug: string, environmentId: string, sha: string): string {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("Commit inválido")
    const dir = envDir(settings, slug)
    return [
        `s=${codeStore(environmentId)}`,
        `d=${dir}`,
        `[ -d "$s/incoming" ]`,
        `mkdir -p "$d"`,
        `(cd "$s/incoming" && find . \\( -type f -o -type l \\) -print0 | sed -z 's|^\\./||' | LC_ALL=C sort -z) > "$s/files0.new"`,
        // Sem manifesto mas com o código de um clone (troca de modo): o inventário são os arquivos rastreados por ele.
        `{ if [ ! -f "$s/files0" ] && [ -d "$d/.git" ]; then git -C "$d" ls-files -z | LC_ALL=C sort -z > "$s/files0"; fi; }`,
        `{ if [ -f "$s/files0" ]; then ${REMOVE_LEFT_FILES}; fi; }`,
        // O código agora é o transferido: o `.git` de um clone antigo (outro commit) não fica na pasta do build.
        `rm -rf "$d/.git"`,
        `cp -a "$s/incoming/." "$d/"`,
        `mv "$s/files0.new" "$s/files0"`,
        `printf %s ${sha} > "$s/commit"`,
        `rm -rf "$s/incoming"`,
        `echo ${sha.slice(0, 12)}`,
    ].join(" && ")
}

/**
 * Limpa a origem depois de um mover entre servidores com "Apagar na origem" (OPE-242): `down -v` (idempotente, mesmo com
 * a origem já derrubada), a pasta do ambiente (`removeFiles`) e as pastas só do Opex (cópias do último deploy e o
 * manifesto do código). Cada fase é conferida e o que ficou na origem é impresso; com a pasta não removida, as pastas
 * auxiliares ficam (para repetir a limpeza). Sai com falha se qualquer fase falhar.
 */
export function originCleanupCommand(input: { down: string; removeFiles: string; environmentId: string; dir?: string }): string {
    const aux = `${deployedStore(input.environmentId)} ${codeStore(input.environmentId)}`
    // A remoção da pasta pode "passar" sem apagar (ex.: worktree com `|| rm -rf ...; true`): confere que ela sumiu.
    const removed = input.dir ? `{ ${input.removeFiles}; } && [ ! -e ${input.dir} ]` : `{ ${input.removeFiles}; }`
    return [
        "rc=0",
        `{ ${input.down}; } || { rc=1; echo "Ficou na origem: os containers e os volumes do projeto (o down -v falhou)."; }`,
        `if ${removed}; then rm -rf ${aux} || { rc=1; echo "Ficou na origem: as cópias do último deploy e o manifesto do código (.opex)."; }; else rc=1; echo "Ficou na origem: a pasta do ambiente (sem permissão ou em uso); as cópias do Opex ficam para repetir a limpeza."; fi`,
        "exit $rc",
    ].join("; ")
}

/** Apaga a pasta do ambiente e o manifesto do código (Central num servidor remoto). */
export const removeRemoteCentralCommand = (settings: EnvironmentsSettings, slug: string, environmentId: string) => `rm -rf ${envDir(settings, slug)} ${codeStore(environmentId)}`

/** Cria (se faltar) a pasta do ambiente no servidor (compose gerenciado). */
export const ensureEnvDirCommand = (settings: EnvironmentsSettings, slug: string) => `mkdir -p ${envDir(settings, slug)}`

/** Apaga a pasta do ambiente no servidor inteira (compose gerenciado: compose, `.env.opex`, override e o que mais estiver nela). */
export const removeEnvDirCommand = (settings: EnvironmentsSettings, slug: string) => `rm -rf ${envDir(settings, slug)}`

export function removeGeneratedCommand(plan: Pick<ComposePlan, "dir" | "filesOn">): string {
    const command = `rm -f ${plan.dir}/${OVERRIDE_FILE} ${plan.dir}/${ENV_FILE}`
    return plan.filesOn === "pc" ? muxCommand(command) : command
}

const GENERATED = `${OVERRIDE_FILE} ${ENV_FILE}`

/**
 * Arquivos extras guardados com o override e o `.env.opex` (ex.: o `docker-compose.yml` do compose gerenciado, que o
 * deploy regrava antes de subir). Só nomes de arquivo da pasta do ambiente.
 */
export type DeployedExtras = readonly string[]
const extrasArg = (extras: DeployedExtras) => extras.filter((name) => /^[A-Za-z0-9._-]+$/.test(name)).join(" ")

/**
 * Cópias do override e do `.env.opex` (OPE-211), numa pasta só do Opex, fora da pasta do projeto, na máquina
 * dos arquivos: `current` (o último deploy concluído) e `pending` (o deploy em andamento, promovida no fim).
 */
export const deployedStore = (environmentId: string) => `"$HOME/${DEPLOYED_STORE}/${environmentId.replace(/[^a-zA-Z0-9_-]/g, "")}"`

const onFiles = (plan: Pick<ComposePlan, "filesOn">, command: string) => (plan.filesOn === "pc" ? muxCommand(command) : command)
const copyInto = (plan: Pick<ComposePlan, "dir">, to: string, extras: DeployedExtras) => `cd ${plan.dir} && for f in ${GENERATED} ${extrasArg(extras)}; do if [ -f "$f" ]; then cp -p "$f" ${to}/"$f"; fi; done`

/** Ambiente implantado antes das cópias existirem: os arquivos de agora viram a cópia `current` (só se não houver). */
export function bootstrapDeployedFilesCommand(plan: Pick<ComposePlan, "dir" | "filesOn">, environmentId: string, extras: DeployedExtras = []): string {
    const store = deployedStore(environmentId)
    return onFiles(plan, `umask 077 && s=${store} && if [ ! -d "$s/current" ]; then mkdir -p "$s/current" && ${copyInto(plan, '"$s/current"', extras)}; fi`)
}

/** Cópia `pending` dos arquivos deste deploy, feita antes de subir os containers. */
export function stageDeployedFilesCommand(plan: Pick<ComposePlan, "dir" | "filesOn">, environmentId: string, extras: DeployedExtras = []): string {
    const store = deployedStore(environmentId)
    return onFiles(plan, `umask 077 && s=${store} && rm -rf "$s/pending" && mkdir -p "$s/pending" && ${copyInto(plan, '"$s/pending"', extras)}`)
}

/** `pending` vira `current` (a anterior só sai depois da troca; se a troca falha, ela volta). */
export function promoteDeployedFilesCommand(plan: Pick<ComposePlan, "filesOn">, environmentId: string): string {
    const store = deployedStore(environmentId)
    return onFiles(plan, `s=${store} && [ -d "$s/pending" ] && rm -rf "$s/old" && { [ ! -d "$s/current" ] || mv "$s/current" "$s/old"; } && if mv "$s/pending" "$s/current"; then rm -rf "$s/old"; else [ ! -d "$s/old" ] || mv "$s/old" "$s/current"; exit 1; fi`)
}

/** Sem cópia confiável (a promoção falhou): tira as cópias, e a próxima falha não volta arquivos de outro deploy. */
export function dropDeployedFilesCommand(plan: Pick<ComposePlan, "filesOn">, environmentId: string): string {
    return onFiles(plan, `rm -rf ${deployedStore(environmentId)}; true`)
}

/**
 * Volta o override, o `.env.opex` e os extras aos da cópia `current` (sem a cópia, não mexe em nada). Override e
 * `.env.opex` ausentes na cópia são apagados (o deploy implantado não os tinha); um extra ausente na cópia fica como
 * está (cópia antiga, sem ele).
 */
export function restoreDeployedFilesCommand(plan: Pick<ComposePlan, "dir" | "filesOn">, environmentId: string, extras: DeployedExtras = []): string {
    const store = deployedStore(environmentId)
    const extra = extrasArg(extras)
    const restoreExtras = extra ? ` for f in ${extra}; do if [ -f "$s/current/$f" ]; then cp -p "$s/current/$f" "$f"; fi; done;` : ""
    return onFiles(plan, `s=${store} && if [ -d "$s/current" ]; then cd ${plan.dir} && for f in ${GENERATED}; do if [ -f "$s/current/$f" ]; then cp -p "$s/current/$f" "$f"; else rm -f "$f"; fi; done;${restoreExtras} rm -rf "$s/pending"; echo restored; fi`)
}

/** Apaga só o `.env.opex` (ambiente sem variáveis extras: o do deploy anterior não pode valer). */
export function removeEnvFileCommand(plan: Pick<ComposePlan, "dir" | "filesOn">): string {
    const command = `rm -f ${plan.dir}/${ENV_FILE}`
    return plan.filesOn === "pc" ? muxCommand(command) : command
}

/**
 * Árvore de trabalho sem alterações (fora os arquivos gerados pelo app): imprime `clean` ou `dirty`.
 * Inclui os arquivos não rastreados, que também entram no contexto do build.
 */
export function cleanTreeCommand(plan: Pick<ComposePlan, "dir" | "filesOn">, envFiles: string[] = []): string {
    const command = envFiles.length
        ? // Arquivo de variáveis do compose vazio e não rastreado (o que o app cria quando falta) não suja a
          // pasta; os de fora da pasta já não entram no `git status` dela.
          `cd ${plan.dir} && set -- . ':!${ENV_FILE}' ':!${OVERRIDE_FILE}' && for f in ${envFiles.map(quote).join(" ")}; do case "$f" in "$PWD"/*) if [ -f "$f" ] && [ ! -s "$f" ] && ! git ls-files --error-unmatch -- "$f" >/dev/null 2>&1; then set -- "$@" ":!\${f#"$PWD"/}"; fi ;; esac; done; if [ -z "$(git status --porcelain -- "$@" 2>/dev/null)" ]; then echo clean; else echo dirty; fi`
        : `if [ -z "$(git -C ${plan.dir} status --porcelain -- . ':!${ENV_FILE}' ':!${OVERRIDE_FILE}' 2>/dev/null)" ]; then echo clean; else echo dirty; fi`
    return plan.filesOn === "pc" ? muxCommand(command) : command
}

/** `package.json` da raiz da pasta do ambiente (vazio quando não há). */
export function packageVersionCommand(plan: Pick<ComposePlan, "dir" | "filesOn">): string {
    const command = `head -c 200000 ${plan.dir}/package.json 2>/dev/null; true`
    return plan.filesOn === "pc" ? muxCommand(command) : command
}

const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/

/** `version` de um `package.json` (texto); `null` sem arquivo, JSON inválido ou versão estranha. */
export function parsePackageVersion(text: string): string | null {
    const trimmed = text.trim()
    if (!trimmed) return null
    let version: unknown = null
    try {
        version = (JSON.parse(trimmed) as { version?: unknown }).version
    } catch {
        version = /"version"\s*:\s*"([^"]+)"/.exec(trimmed)?.[1] ?? null
    }
    return typeof version === "string" && VERSION.test(version) ? version : null
}

const CONTAINER_ID = /^[0-9a-f]{6,64}$/
const VERSION_MARK = "@@opex-version "

/**
 * `package.json` do `WORKDIR` de cada container (o `docker exec` roda nele), um bloco por id:
 * `@@opex-version <id>` e o conteúdo. Container sem o arquivo deixa o bloco vazio.
 */
export function containerVersionsCommand(machine: Machine, context: string, ids: string[]): string {
    const valid = ids.filter((id) => CONTAINER_ID.test(id))
    if (!valid.length) return "true"
    return `for c in ${valid.join(" ")}; do printf '\\n${VERSION_MARK}%s\\n' "$c"; ${docker(machine, context)} exec "$c" head -c 200000 package.json 2>/dev/null; done; true`
}

export function parseContainerVersions(output: string): Map<string, string | null> {
    const versions = new Map<string, string | null>()
    for (const block of output.replace(/\r/g, "").split(`\n${VERSION_MARK}`).slice(1)) {
        const newline = block.indexOf("\n")
        const id = (newline === -1 ? block : block.slice(0, newline)).trim()
        if (CONTAINER_ID.test(id)) versions.set(id, parsePackageVersion(newline === -1 ? "" : block.slice(newline + 1)))
    }
    return versions
}

export const parseCommit = (output: string) =>
    output
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^[0-9a-f]{7,40}$/.test(line))
        .pop() ?? null

// --- Registry ------------------------------------------------------------------------------------

export const registryImage = (settings: EnvironmentsSettings, slug: string, service: string, tag: string) =>
    `localhost:${settings.registryPort}/${REGISTRY_NAMESPACE}/${slug}-${service.toLowerCase()}:${tag}`
export const registryRepository = (slug: string, service: string) => `${REGISTRY_NAMESPACE}/${slug}-${service.toLowerCase()}`

/** Garante o registry no servidor (só em 127.0.0.1, com exclusão de manifests ligada). */
export function ensureRegistryCommand(settings: EnvironmentsSettings): string {
    const run = `docker run -d --restart=always --name ${REGISTRY_CONTAINER} -p 127.0.0.1:${settings.registryPort}:5000 -e REGISTRY_STORAGE_DELETE_ENABLED=true -v ${REGISTRY_CONTAINER}:/var/lib/registry ${REGISTRY_IMAGE}`
    return `if docker inspect ${REGISTRY_CONTAINER} >/dev/null 2>&1; then docker start ${REGISTRY_CONTAINER} >/dev/null; else ${run} >/dev/null; fi && docker inspect -f '{{.State.Running}}' ${REGISTRY_CONTAINER}`
}

export const registryStatusCommand = () => `docker inspect -f '{{.State.Running}}' ${REGISTRY_CONTAINER} 2>/dev/null || echo missing`

const MANIFEST_ACCEPT = [
    "application/vnd.docker.distribution.manifest.v2+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.oci.image.index.v1+json",
]
    .map((type) => `-H 'Accept: ${type}'`)
    .join(" ")

/** Apaga a tag do registry (pelo digest do manifest). */
export function deleteTagCommand(settings: EnvironmentsSettings, repository: string, tag: string): string {
    const base = `http://127.0.0.1:${settings.registryPort}/v2/${repository}/manifests`
    return `digest=$(curl -fsSI ${MANIFEST_ACCEPT} ${base}/${quote(tag)} | tr -d '\\r' | awk -F': ' 'tolower($1)=="docker-content-digest"{print $2}') && [ -n "$digest" ] && curl -fsS -X DELETE ${base}/$digest`
}

export const garbageCollectCommand = () => `docker exec ${REGISTRY_CONTAINER} bin/registry garbage-collect --delete-untagged /etc/docker/registry/config.yml`

// --- Repasses pelo túnel ---------------------------------------------------------------------------

export const forwardPorts = (ports: number[]) => ports.map((port) => forwardPortCommand(port)).join("; ")
export const cancelPorts = (ports: number[]) => ports.map((port) => cancelForwardCommand(port)).join("; ") || "true"
export const reverseRegistry = (settings: EnvironmentsSettings) => reverseForwardCommand(settings.registryPort)
export const cancelReverseRegistry = (settings: EnvironmentsSettings) => cancelReverseForwardCommand(settings.registryPort)

/** Espera a URL de saúde responder (2xx/3xx). */
export function healthCommand(url: string, timeoutMs: number): string {
    const tries = Math.max(1, Math.round(timeoutMs / 3000))
    return `for i in $(seq 1 ${tries}); do curl -fsS -o /dev/null -m 5 ${quote(url)} && exit 0; sleep 3; done; exit 1`
}

// --- Snapshot dos containers ----------------------------------------------------------------------

const SEP = "\t"
const PS_FORMAT = [`{{.Label "${COMPOSE_LABELS.project}"}}`, `{{.Label "${COMPOSE_LABELS.service}"}}`, "{{.Names}}", "{{.State}}", "{{.Status}}", "{{.Ports}}", `{{.Label "${COMPOSE_LABELS.workingDir}"}}`, `{{.Label "${COMPOSE_LABELS.configFiles}"}}`, "{{.ID}}"].join(SEP)

const docker = (machine: Machine, context: string) => (machine === "pc" ? `docker --context ${context}` : "docker")

const LIMITS_FORMAT = ["{{.Name}}", "{{.HostConfig.Memory}}", "{{.HostConfig.MemorySwap}}", "{{.HostConfig.NanoCpus}}", "{{.HostConfig.CpuPeriod}}", "{{.HostConfig.CpuQuota}}", "{{json .Config.ExposedPorts}}", "{{json .HostConfig.PortBindings}}"].join(SEP)

/**
 * Leituras na própria máquina dos containers (OPE-211): o swap de cada container no ar pelo cgroup v2 do
 * processo (`/proc/<pid>/cgroup` → `memory.swap.current`, sem `docker exec`; vale no rootless) e, depois de
 * `---`, o swap total da máquina e o disco onde o Docker guarda os dados (`total|usado`). No PC vai pela
 * conexão mestra do túnel (os pids e o `/proc` são do PC).
 */
const HOST_READS = [
    `docker ps -q --filter label=${COMPOSE_LABELS.project} | xargs -r docker inspect -f '{{.Name}} {{.State.Pid}}' 2>/dev/null | while read -r n p; do [ "$p" -gt 0 ] 2>/dev/null || continue; c=$(sed -n 's/^0:://p' /proc/$p/cgroup 2>/dev/null); f=/sys/fs/cgroup$c/memory.swap.current; [ -n "$c" ] && [ -r "$f" ] && printf '%s\\t%s\\n' "\${n#/}" "$(cat "$f")"; done`,
    "echo ---",
    `printf '%s|%s\\n' "$(awk '/^SwapTotal:/{print $2*1024}' /proc/meminfo 2>/dev/null)" "$(df -B1 --output=size,used "$(docker info -f '{{.DockerRootDir}}' 2>/dev/null)" 2>/dev/null | tail -n 1 | awk '{print $1"|"$2}')"`,
    "true",
].join("; ")

const hostReads = (machine: Machine) => (machine === "pc" ? muxCommand(HOST_READS) : HOST_READS)

/**
 * Containers de projetos do compose, o uso de CPU/RAM, os limites aplicados (`docker inspect`), a
 * capacidade da máquina (`docker info`) e as leituras da máquina (`HOST_READS`: swap por container,
 * swap total e disco), em blocos separados por uma linha `---`.
 */
export function snapshotCommand(machine: Machine, context: string): string {
    const cli = docker(machine, context)
    return [
        // A leitura principal: se o `docker ps` falha (daemon parado, sem acesso ao socket), uma linha marcada diz por quê.
        `{ ${cli} ps -a --filter label=${COMPOSE_LABELS.project} --format ${quote(PS_FORMAT)} 2>/tmp/.opex-ps-err.$$ || echo "${SNAPSHOT_PS_FAILED} $(tail -n 1 /tmp/.opex-ps-err.$$ 2>/dev/null)"; rm -f /tmp/.opex-ps-err.$$; }`,
        "echo ---",
        `${cli} stats --no-stream --format ${quote(`{{.Name}}${SEP}{{.CPUPerc}}${SEP}{{.MemUsage}}`)} 2>/dev/null`,
        "echo ---",
        `${cli} ps -aq --filter label=${COMPOSE_LABELS.project} | xargs -r ${cli} inspect -f ${quote(LIMITS_FORMAT)} 2>/dev/null`,
        "echo ---",
        `${cli} info --format ${quote("{{.NCPU}}|{{.MemTotal}}")} 2>/dev/null`,
        "echo ---",
        `{ ${hostReads(machine)}; } 2>/dev/null`,
        "true",
    ].join("; ")
}

/** Marca da saída do snapshot quando o `docker ps` falhou (OPE-242). */
export const SNAPSHOT_PS_FAILED = "@@opex-docker-ps-failed"

/** O motivo da falha da leitura principal do Docker (`null` = leu). */
export function snapshotFailure(output: string): string | null {
    const line = output.split("\n").find((item) => item.startsWith(SNAPSHOT_PS_FAILED))
    if (line === undefined) return null
    return line.slice(SNAPSHOT_PS_FAILED.length).trim() || "o docker ps falhou"
}

export interface ComposeContainer {
    /** Id (curto) do container: muda quando o compose o recria. */
    id: string
    project: string
    service: string
    name: string
    state: string
    status: string
    ports: string
    /** Portas que o container escuta e onde estão publicadas (inclusive parado; OPE-211). */
    listen: ContainerPort[]
    workingDir: string
    configFiles: string[]
    cpu: string | null
    memory: string | null
    /** Limites aplicados (`null` = não lidos). */
    limits: ResourceLimits | null
    /** Swap em uso pelo container (cgroup v2; `null` = parado ou não lido). */
    swapBytes: number | null
}

const integer = (value: string | undefined) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

export function parseSnapshot(output: string): ComposeContainer[] {
    const [ps = "", stats = "", inspect = "", , swapBlock = ""] = output.split(/^---$/m)
    const swap = new Map<string, number>()
    for (const line of swapBlock.split("\n")) {
        const [name, bytes] = line.trim().split(SEP)
        if (name && bytes !== undefined && /^\d+$/.test(bytes.trim())) swap.set(name, Number(bytes))
    }
    const usage = new Map<string, { cpu: string; memory: string }>()
    for (const line of stats.split("\n")) {
        const [name, cpu, memory] = line.trim().split(SEP)
        if (name && cpu) usage.set(name, { cpu, memory: memory ?? "" })
    }
    const limits = new Map<string, ResourceLimits>()
    const declared = new Map<string, { exposed?: string; bindings?: string }>()
    for (const line of inspect.split("\n")) {
        const [name = "", memory, swap, nano, period, quota, exposed, bindings] = line.trim().split(SEP)
        if (!name || memory === undefined) continue
        const key = name.replace(/^\//, "")
        limits.set(key, appliedLimits({ memoryBytes: integer(memory), memorySwapBytes: integer(swap), nanoCpus: integer(nano), cpuPeriod: integer(period), cpuQuota: integer(quota) }))
        declared.set(key, { exposed, bindings })
    }
    return ps
        .split("\n")
        .map((line) => line.replace(/\r$/, ""))
        .filter((line) => line.includes(SEP))
        .map((line) => {
            const [project = "", service = "", name = "", state = "", status = "", ports = "", workingDir = "", configFiles = "", id = ""] = line.split(SEP)
            const stat = usage.get(name)
            const inspected = declared.get(name)
            return { id: id.trim(), project, service, name, state, status, ports, listen: parseContainerPorts(ports, inspected?.exposed, inspected?.bindings), workingDir, configFiles: configFiles ? configFiles.split(",").filter(Boolean) : [], cpu: stat?.cpu ?? null, memory: stat?.memory ?? null, limits: limits.get(name) ?? null, swapBytes: swap.get(name) ?? null }
        })
        .filter((item) => item.project)
}

export interface SnapshotHost {
    cpus: number
    memoryGb: number
    /** Swap total da máquina (`0` = sem swap; `null` = não lido). */
    swapGb: number | null
    /** Disco onde o Docker guarda os dados (`null` = não lido). */
    disk: { totalBytes: number; usedBytes: number } | null
}

/** Capacidade da máquina: CPUs e memória (`docker info`), swap total e disco (último bloco); `null` = não lidos. */
export function parseSnapshotHost(output: string): SnapshotHost | null {
    const blocks = output.split(/^---$/m)
    const line = (blocks[3] ?? "").split("\n").find((item) => item.includes("|"))
    const [ncpu, total] = line?.trim().split("|") ?? []
    if (!(integer(ncpu) > 0)) return null
    const reads = (blocks[5] ?? "").split("\n").find((item) => item.includes("|"))
    const [swapTotal = "", diskTotal = "", diskUsed = ""] = reads?.trim().split("|") ?? []
    const number = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : null)
    const swapBytes = number(swapTotal)
    const totalBytes = number(diskTotal)
    const usedBytes = number(diskUsed)
    return {
        cpus: integer(ncpu),
        memoryGb: round2(integer(total) / 1024 ** 3),
        swapGb: swapBytes === null ? null : round2(swapBytes / 1024 ** 3),
        disk: totalBytes && usedBytes !== null ? { totalBytes, usedBytes } : null,
    }
}

/**
 * Disco dos containers (OPE-211, lento: lido no máximo a cada 5 min, fora da lista): a camada gravável
 * (`ps --size`), o tamanho dos volumes (`system df -v`) e os volumes nomeados que cada container monta.
 */
export function diskUsageCommand(machine: Machine, context: string): string {
    const cli = docker(machine, context)
    return [
        `${cli} ps -a --size --filter label=${COMPOSE_LABELS.project} --format ${quote(`{{.Names}}${SEP}{{.Size}}`)} 2>/dev/null`,
        "echo ---",
        `${cli} system df -v --format ${quote("{{json .Volumes}}")} 2>/dev/null`,
        "echo ---",
        `${cli} ps -aq --filter label=${COMPOSE_LABELS.project} | xargs -r ${cli} inspect -f ${quote(`{{.Name}}${SEP}{{json .Mounts}}`)} 2>/dev/null`,
        "true",
    ].join("; ")
}

export interface ContainerDisk {
    /** Camada gravável + volumes nomeados montados. */
    bytes: number
    volumes: { name: string; bytes: number }[]
}

const dockerBytes = parseDockerBytes

/** Disco por nome de container (bind mount não entra: não é do Docker). */
export function parseDiskUsage(output: string): Map<string, ContainerDisk> {
    const [sizes = "", df = "", mounts = ""] = output.split(/^---$/m)
    const volumeSizes = new Map<string, number>()
    try {
        const parsed: unknown = JSON.parse(df.trim() || "[]")
        if (Array.isArray(parsed)) for (const item of parsed as { Name?: unknown; Size?: unknown }[]) if (typeof item.Name === "string") volumeSizes.set(item.Name, dockerBytes(String(item.Size ?? "")) ?? 0)
    } catch {
        // Sem o tamanho dos volumes: conta só a camada gravável.
    }
    const volumesOf = new Map<string, { name: string; bytes: number }[]>()
    for (const line of mounts.split("\n")) {
        const [name = "", json = ""] = line.trim().split(SEP)
        if (!name || !json) continue
        try {
            const list: unknown = JSON.parse(json)
            const named = Array.isArray(list) ? (list as { Type?: unknown; Name?: unknown }[]).filter((item) => item.Type === "volume" && typeof item.Name === "string").map((item) => String(item.Name)) : []
            volumesOf.set(name.replace(/^\//, ""), [...new Set(named)].map((volume) => ({ name: volume, bytes: volumeSizes.get(volume) ?? 0 })))
        } catch {
            continue
        }
    }
    const result = new Map<string, ContainerDisk>()
    for (const line of sizes.split("\n")) {
        const [name = "", size = ""] = line.trim().split(SEP)
        const layer = dockerBytes(size.split("(")[0])
        if (!name || layer === null) continue
        const volumes = volumesOf.get(name) ?? []
        result.set(name, { bytes: layer + volumes.reduce((total, item) => total + item.bytes, 0), volumes })
    }
    return result
}
