import type { LucideIcon } from 'lucide-react';
import { INK, INK_3, RULE } from '../../admin-ui';

/** Icon chip + title that opens each group of fields; the colour tells the groups apart at a glance. */
export function SectionIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-full"
      style={{ backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`, color }}
    >
      <Icon size={16} strokeWidth={1.5} />
    </span>
  );
}

export function SectionHeading({
  icon,
  color,
  title,
  note,
  first = false,
  span = 'md:col-span-2',
}: {
  icon: LucideIcon;
  color: string;
  title: string;
  note?: string;
  first?: boolean;
  /** Grid span when the heading sits inside a field grid; pass '' outside a grid. */
  span?: string;
}) {
  return (
    <div
      className={`flex items-center gap-3 ${span} ${first ? '' : 'mt-3 border-t pt-6'}`}
      style={first ? undefined : { borderColor: RULE }}
    >
      <SectionIcon icon={icon} color={color} />
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold leading-6" style={{ color: INK }}>
          {title}
        </h3>
        {note && (
          <p className="text-xs leading-5" style={{ color: INK_3 }}>
            {note}
          </p>
        )}
      </div>
    </div>
  );
}
