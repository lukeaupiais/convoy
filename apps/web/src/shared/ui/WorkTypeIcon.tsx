import {
  Beaker,
  Bookmark,
  Bug,
  Circle,
  FileText,
  Flag,
  ListTree,
  Rocket,
  SquareCheck,
  Star,
  Target,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { WorkType } from '../api/runtime';
import './work-type-icon.css';

const icons: Record<string, LucideIcon> = {
  zap: Zap,
  flag: Flag,
  bookmark: Bookmark,
  'square-check': SquareCheck,
  bug: Bug,
  'list-tree': ListTree,
  circle: Circle,
  star: Star,
  rocket: Rocket,
  beaker: Beaker,
  'file-text': FileText,
  target: Target,
};

/** A work type's coloured icon, as Jira shows it before a ticket key. */
export function WorkTypeIcon({
  type,
  size = 14,
}: {
  type: Pick<WorkType, 'name' | 'icon' | 'color'>;
  size?: number;
}) {
  const Icon = icons[type.icon] ?? Circle;
  return (
    <Icon
      size={size}
      className={`work-type-icon work-type-${type.color}`}
      aria-label={type.name}
      role="img"
    />
  );
}
