import {
  AppWindow,
  Database,
  FileText,
  LayoutDashboard,
  type LucideIcon,
  Monitor,
  Sheet,
} from "lucide-react"
import type { NodeKind } from "../domain"

export const kindIcon: Record<NodeKind, LucideIcon> = {
  doc: FileText,
  sheet: Sheet,
  database: Database,
  dashboard: LayoutDashboard,
  app: AppWindow,
  window: Monitor,
}
