import { AlertTriangle, Archive, ArrowRightLeft, CircleDot, ClipboardCheck, FilePlus2, Flag, GitBranch, GitPullRequest, History, Link2, ListOrdered, Lock, MessageCircleQuestion, MonitorPlay, PanelsTopLeft, Play, Plus, SlidersHorizontal, SquareArrowOutUpRight, Unlink, Wand2, Workflow, type LucideIcon } from "lucide-react"
import type { GraphActionId } from "../../graph/actions"

export const GRAPH_ACTION_ICONS: Record<GraphActionId, LucideIcon> = {
    "view-dependencies": Lock,
    start: Play,
    "view-queue": ListOrdered,
    follow: PanelsTopLeft,
    "review-plan": ClipboardCheck,
    resolve: MessageCircleQuestion,
    "open-preview": MonitorPlay,
    "open-pr": GitPullRequest,
    "view-error": AlertTriangle,
    "view-delivery": Flag,
    "view-history": History,
    "open-epic": Workflow,
    "open-task": SquareArrowOutUpRight,
    "open-issue": CircleDot,
    "open-workbench": PanelsTopLeft,
    refine: Wand2,
    "edit-details": SlidersHorizontal,
    "focus-chain": GitBranch,
    "add-dependency": Plus,
    "create-dependent": FilePlus2,
    "link-existing": Link2,
    transfer: ArrowRightLeft,
    unlink: Unlink,
    archive: Archive,
}
