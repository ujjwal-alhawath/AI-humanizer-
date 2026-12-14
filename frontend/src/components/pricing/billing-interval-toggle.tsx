"use client";

import type { BillingInterval } from "@/lib/plans";
import { cn } from "@/lib/utils";

interface BillingIntervalToggleProps {
  readonly value: BillingInterval;
  readonly onChange: (nextValue: BillingInterval) => void;
  readonly disabled?: boolean;
}

export function BillingIntervalToggle({
  value,
  onChange,
  disabled = false,
}: BillingIntervalToggleProps) {
  return (
    <div className="mb-7 flex flex-col items-center gap-2">
      <div
        role="group"
        aria-label="Billing interval"
        className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-1"
      >
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value === "monthly"}
          onClick={() => onChange("monthly")}
          className={cn(
            "cursor-pointer rounded-md px-4 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:text-sm",
            value === "monthly"
              ? "bg-primary text-primary-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          Monthly
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value === "yearly"}
          onClick={() => onChange("yearly")}
          className={cn(
            "cursor-pointer rounded-md px-4 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:text-sm",
            value === "yearly"
              ? "bg-primary text-primary-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          Yearly
        </button>
      </div>

      <div className="flex min-h-4 items-center justify-center">
        {value === "yearly" && (
          <p className="text-xs font-medium text-primary">Save with yearly billing</p>
        )}
      </div>
    </div>
  );
}
