import { cn } from "@/lib/utils";

interface BrandSymbolProps {
  readonly className?: string;
  readonly variant?: "light" | "dark" | "auto";
}

/**
 * Simplified H-monogram with golden quill cross-stroke for compact UI contexts,
 * headers, dashboards, and small tiles.
 */
export function BrandSymbol({
  className = "size-8",
  variant = "auto",
}: BrandSymbolProps) {
  const greenPrimary =
    variant === "dark"
      ? "fill-[#4D9B74]"
      : variant === "light"
        ? "fill-[#183A2B]"
        : "fill-[#183A2B] dark:fill-[#4D9B74]";

  const greenShadow =
    variant === "dark"
      ? "fill-[#377757]"
      : variant === "light"
        ? "fill-[#11291E]"
        : "fill-[#11291E] dark:fill-[#377757]";

  const goldPrimary =
    variant === "dark"
      ? "fill-[#DFB664]"
      : variant === "light"
        ? "fill-[#CCA050]"
        : "fill-[#CCA050] dark:fill-[#DFB664]";

  const goldShade =
    variant === "dark"
      ? "fill-[#B88839]"
      : variant === "light"
        ? "fill-[#A87A30]"
        : "fill-[#A87A30] dark:fill-[#B88839]";

  const goldVein =
    variant === "dark"
      ? "stroke-[#F2D794]"
      : variant === "light"
        ? "stroke-[#E8C982]"
        : "stroke-[#E8C982] dark:stroke-[#F2D794]";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <path
        d="M30.8 11.4 C23.6 11.6 18.8 16.4 17.2 25.4 C16.0 32.0 14.4 40.4 10.2 49.0 C9.5 50.5 9.8 51.4 11.4 51.1 C16.8 50.1 21.4 46.6 22.9 39.0 C24.2 32.6 25.4 25.8 26.9 19.6 C27.8 15.8 29.4 13.0 31.6 11.9 C32.0 11.6 31.6 11.4 30.8 11.4 Z"
        className={greenPrimary}
      />
      <path
        d="M44.8 21.4 C42.2 23.8 40.4 27.8 39.0 33.4 C37.3 40.4 35.1 46.0 29.7 50.4 C28.8 51.2 29.1 51.8 30.6 51.6 C36.8 50.6 41.8 47.0 43.8 38.8 C45.2 32.8 46.4 27.6 47.8 22.4 C48.2 20.6 46.5 19.8 44.8 21.4 Z"
        className={greenPrimary}
      />
      <path
        d="M18.3 31.8 C17.6 35.8 16.4 41.0 14.3 45.8 C17.4 44.2 20.0 41.2 21.4 36.2 C22.0 33.8 22.4 31.6 22.8 29.8 C21.2 30.6 19.7 31.2 18.3 31.8 Z"
        className={greenShadow}
      />
      <path
        d="M7.6 48.8 C11.4 40.2 18.4 33.4 28.0 30.1 C31.2 29.0 33.8 28.0 35.0 26.8 C36.6 20.2 40.8 15.6 44.8 13.8 L43.9 16.6 L46.6 13.4 C50.4 11.6 53.9 9.4 56.6 6.2 C55.8 13.4 52.6 20.8 47.2 25.4 C43.2 28.8 38.2 30.2 33.6 31.3 C24.6 33.4 16.0 38.4 9.0 49.4 C8.3 50.5 7.0 50.1 7.6 48.8 Z"
        className={goldPrimary}
      />
      <path
        d="M8.0 49.2 C15.2 37.6 23.6 32.5 33.6 30.2 C39.0 28.9 43.9 27.3 47.6 24.0 C51.2 20.7 54.3 15.0 56.4 6.6 C52.4 15.4 45.4 22.4 36.4 26.5 C35.0 27.1 34.0 27.9 33.0 28.6 C24.6 31.8 15.8 36.4 8.0 49.2 Z"
        className={goldShade}
      />
      <path
        d="M10.4 46.6 C17.4 37.2 26.0 32.4 35.8 28.6 C43.6 25.5 49.6 19.4 54.6 10.4"
        strokeWidth="1.15"
        strokeLinecap="round"
        className={goldVein}
      />
    </svg>
  );
}

interface BrandLogoProps {
  readonly className?: string;
  readonly size?: "sm" | "md" | "lg";
  readonly showTagline?: boolean;
  readonly variant?: "light" | "dark" | "auto";
}

const SIZE_STYLES = {
  sm: {
    gap: "gap-2",
    symbol: "size-7",
    wordmark: "text-base leading-none",
    tagline: "text-[7px] tracking-[0.18em]",
    rule: "w-3",
  },
  md: {
    gap: "gap-2",
    symbol: "size-8",
    wordmark: "text-[1.2rem] leading-none",
    tagline: "text-[7.5px] tracking-[0.2em]",
    rule: "w-3.5",
  },
  lg: {
    gap: "gap-3",
    symbol: "size-11",
    wordmark: "text-2xl leading-none",
    tagline: "text-[8.5px] tracking-[0.22em]",
    rule: "w-4",
  },
} as const;

/**
 * Full horizontal Humanize AI lockup pairing the custom H-monogram + golden quill
 * symbol with high-contrast charcoal editorial serif wordmark and optional tagline.
 */
export function BrandLogo({
  className,
  size = "md",
  showTagline = false,
  variant = "auto",
}: BrandLogoProps) {
  const styles = SIZE_STYLES[size];
  const wordmarkColor =
    variant === "dark"
      ? "text-[#F5F3EE]"
      : variant === "light"
        ? "text-[#1B1F1D]"
        : "text-foreground";

  const taglineColor =
    variant === "dark"
      ? "text-[#C5C4BE]"
      : variant === "light"
        ? "text-[#545955]"
        : "text-muted-foreground";

  return (
    <span className={cn("inline-flex items-center select-none", styles.gap, className)}>
      <BrandSymbol className={styles.symbol} variant={variant} />
      <span className="flex flex-col">
        <span
          className={cn(
            "font-serif font-semibold tracking-[-0.02em] whitespace-nowrap",
            styles.wordmark,
            wordmarkColor,
          )}
        >
          Humanize AI
        </span>
        {showTagline && (
          <span
            className={cn(
              "mt-1 inline-flex items-center gap-1.5 font-sans font-medium uppercase whitespace-nowrap",
              styles.tagline,
              taglineColor,
            )}
          >
            <span aria-hidden="true" className={cn("h-px bg-border", styles.rule)} />
            <span>Make AI Text Sound Human</span>
            <span aria-hidden="true" className={cn("h-px bg-border", styles.rule)} />
          </span>
        )}
      </span>
    </span>
  );
}
