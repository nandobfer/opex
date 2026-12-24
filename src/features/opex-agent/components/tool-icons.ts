import { Activity, AlarmClock, Eye, Globe, Repeat, BookOpen, Terminal, Bot, Boxes, Brain, BrainCircuit, Cable, CalendarClock, Clock, Compass, FolderGit2, GitPullRequest, LayoutDashboard, Network, ListTodo, PanelsTopLeft, Palette, Paperclip, Plug, PlugZap, Puzzle, Receipt, Rocket, Server, Sparkles, SquareTerminal, Users, Wallet, Workflow, Wrench, Blocks, Hammer, Layers, MessageCircle, FileText, type LucideIcon } from "lucide-react"
import type { OpexToolGroup } from "../constants"
import type { OpexClientToolGroup } from "../client-tools"
import { OPEX_MCP_TOOL_GROUP } from "../mcp"
import { OPEX_SKILL_TOOL_GROUP } from "../skills"
import { MADDOX_NATIVE_TOOL_GROUP } from "@/features/maddox-agent/constants"
import type { OpexToolPartGroup } from "../types"

export const OPEX_TOOL_GROUP_ICONS: Record<OpexToolGroup, LucideIcon> = {
    context: Compass,
    docs: BookOpen,
    files: Paperclip,
    documents: FileText,
    memories: Brain,
    tasks: ListTodo,
    epics: Layers,
    previews: Sparkles,
    time: Clock,
    workbenches: Workflow,
    centrals: Server,
    "project-bootstrap": Rocket,
    github: FolderGit2,
    issues: Network,
    integrations: Plug,
    routines: CalendarClock,
    jobs: AlarmClock,
    watches: Eye,
    "routine-agents": Repeat,
    "routine-murals": PanelsTopLeft,
    http: Globe,
    "ai-settings": BrainCircuit,
    "pr-reviews": GitPullRequest,
    dashboard: LayoutDashboard,
    observability: Activity,
    services: Receipt,
    host: SquareTerminal,
    finance: Wallet,
    clients: Users,
    environments: Boxes,
    appearance: Palette,
    secretary: MessageCircle,
    engramind: Network,
    "opencode-service": Bot,
    "opencode-resources": Puzzle,
    mcps: PlugZap,
    plugins: Blocks,
    "plugin-tools": Hammer,
}

const OPEX_CLIENT_GROUP_ICONS: Record<OpexClientToolGroup, LucideIcon> = {
    context: Compass,
    tasks: ListTodo,
    previews: Sparkles,
    files: Paperclip,
    dashboard: LayoutDashboard,
    environments: Boxes,
    finance: Wallet,
    users: Users,
    jobs: AlarmClock,
    watches: Eye,
}

export const toolIcon = (group: OpexToolPartGroup | null): LucideIcon => {
    if (!group) return Wrench
    if (group === OPEX_MCP_TOOL_GROUP) return Cable
    if (group === OPEX_SKILL_TOOL_GROUP) return Sparkles
    // Agente Maddox: ferramentas nativas do OpenCode (terminal, arquivos, MCPs do OpenCode…).
    if (group === MADDOX_NATIVE_TOOL_GROUP) return Terminal
    return OPEX_TOOL_GROUP_ICONS[group as OpexToolGroup] ?? OPEX_CLIENT_GROUP_ICONS[group as OpexClientToolGroup] ?? Wrench
}
