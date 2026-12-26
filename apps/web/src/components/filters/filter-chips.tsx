import { Button } from '@nocoo/basalt';

export type ChipOption = {
  value: string;
  label: string;
};

export function FilterChips({
  label,
  value,
  options,
  onChange,
  includeAll = false,
  allValue = 'all',
  allLabel = '全部',
}: {
  label?: string;
  value: string;
  options: ChipOption[];
  onChange: (value: string) => void;
  includeAll?: boolean;
  allValue?: string;
  allLabel?: string;
}) {
  const items: ChipOption[] = includeAll
    ? [{ value: allValue, label: allLabel }, ...options]
    : options;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-filter-chips="">
      {label ? (
        <span className="mr-1 text-xs font-medium text-basalt-muted-foreground">{label}</span>
      ) : null}
      {items.map((item) => {
        const active = item.value === value;
        return (
          <Button
            variant={active ? 'secondary' : 'ghost'}
            size="sm"
            key={item.value}
            aria-pressed={active}
            onClick={() => onChange(item.value)}
          >
            {item.label}
          </Button>
        );
      })}
    </div>
  );
}
