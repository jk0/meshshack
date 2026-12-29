import { useId, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '../ui/button';

const SHORT = 5;

/** A part of the statistics page. What its numbers mean stays folded away until asked for. */
export function StatSection({
  title,
  help,
  children,
}: {
  title: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const helpId = useId();
  return (
    <section className="rounded-lg border border-border bg-card/40 p-3 sm:p-4">
      <div className="mb-3 flex items-center gap-1">
        <h3 className="text-base font-semibold tracking-tight">{title}</h3>
        {help && (
          <button
            type="button"
            aria-label={`About ${title}`}
            aria-expanded={open}
            aria-controls={helpId}
            onClick={() => setOpen((value) => !value)}
            className={cn(
              '-my-1.5 rounded-md p-1.5 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              open ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {help && (
        <p
          id={helpId}
          hidden={!open}
          className="mb-3 rounded-md bg-muted/50 p-3 text-[0.8125rem] text-muted-foreground"
        >
          {help}
        </p>
      )}
      {children}
    </section>
  );
}

/** A number with what it counts. */
export function StatTile({
  value,
  label,
  note,
}: {
  value: number;
  label: string;
  note?: string | null;
}) {
  return (
    <div className="rounded-md bg-muted/50 px-2 py-3 text-center">
      <div className="text-xl font-bold leading-tight tabular-nums sm:text-2xl">
        {value.toLocaleString()}
      </div>
      <div className="text-xs text-muted-foreground">{label}</div>
      {note && <div className="mt-0.5 text-[0.6875rem] text-muted-foreground">{note}</div>}
    </div>
  );
}

/** The first few items, and a button for the rest. */
export function useShortList<T>(items: T[], label = `Show all ${items.length}`): [T[], ReactNode] {
  const [all, setAll] = useState(false);
  const more =
    items.length > SHORT ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-3 mt-1"
        aria-expanded={all}
        onClick={() => setAll((value) => !value)}
      >
        {all ? 'Show fewer' : label}
      </Button>
    ) : null;
  return [all ? items : items.slice(0, SHORT), more];
}
