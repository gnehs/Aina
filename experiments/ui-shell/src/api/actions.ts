import type {
  NodeId,
  NodeKind,
  Project,
  ProjectId,
  RestorePoint,
  RestorePointId,
  Session,
  TreeNode,
} from "../domain"

/**
 * Every action the shell calls, by name. The real server is one generic route
 * that takes `{ action, input }`, so this map is the whole contract.
 */
export type Actions = {
  "auth.redeemLink": { input: { token: string }; output: Session }
  "auth.session": { input: Record<string, never>; output: Session | null }
  "auth.signOut": { input: Record<string, never>; output: null }
  "workspace.load": { input: Record<string, never>; output: { projects: Project[]; nodes: TreeNode[] } }
  "project.create": { input: { name: string; emoji: string }; output: Project }
  "node.create": {
    input: { projectId: ProjectId; parentId: NodeId | null; kind: NodeKind; name: string; emoji: string }
    output: TreeNode
  }
  "node.rename": { input: { id: NodeId; name: string; rev: number }; output: TreeNode }
  "node.setEmoji": { input: { id: NodeId; emoji: string; rev: number }; output: TreeNode }
  "node.move": { input: { id: NodeId; parentId: NodeId | null; index: number; rev: number }; output: TreeNode[] }
  "node.delete": { input: { id: NodeId; rev: number }; output: { deleted: NodeId[] } }
  "node.restore": { input: { id: NodeId }; output: TreeNode[] }
  "restorePoint.list": { input: { projectId: ProjectId }; output: RestorePoint[] }
  "restorePoint.create": { input: { projectId: ProjectId; name: string }; output: RestorePoint }
  "project.rewind": {
    input: { projectId: ProjectId; restorePointId: RestorePointId }
    output: { nodes: TreeNode[]; undoPoint: RestorePoint }
  }
}

export type ActionName = keyof Actions
export type ActionInput<A extends ActionName> = Actions[A]["input"]
export type ActionOutput<A extends ActionName> = Actions[A]["output"]

export type ApiErrorCode =
  | "conflict"
  | "network"
  | "forbidden"
  | "not_found"
  | "invalid"
  | "link_expired"
  | "link_used"
  | "link_invalid"
  | "unauthenticated"

export class ApiError extends Error {
  readonly code: ApiErrorCode
  /** For `conflict`: what the unit holds now, and who wrote it. */
  readonly current?: TreeNode
  constructor(code: ApiErrorCode, message: string, current?: TreeNode) {
    super(message)
    this.code = code
    this.current = current
  }
}

export type Transport = <A extends ActionName>(action: A, input: ActionInput<A>) => Promise<ActionOutput<A>>
