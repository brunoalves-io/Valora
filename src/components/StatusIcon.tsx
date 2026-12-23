// TSX · StatusIcon.tsx · shared status vector · Windows/WebView2 · React/TypeScript
type StatusIconProps = { kind: "attention" | "check" | "info" | "tick" | "cross" | "exclaim" | "trend-down" | "flow-in" | "flow-out"; className?: string };

/** Decorative status symbol; the adjacent title supplies its accessible meaning. */
export function StatusIcon({ kind, className }: StatusIconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {kind === "tick" ? <path d="m5 12.5 4.5 4.5L19 7.5" />
      : kind === "cross" ? <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
      : kind === "exclaim" ? <path d="M12 5v9M12 18.5h.01" />
      : kind === "flow-in" ? <path d="M17 7 7 17M7 9v8h8" />
      : kind === "flow-out" ? <path d="M7 17 17 7M9 7h8v8" />
      : kind === "trend-down" ? <path d="M4 7l6 6 4-4 6 6M20 10v5h-5" />
      : kind === "attention" ? (
        <>
          <path d="M10.3 4.4a2 2 0 0 1 3.4 0l7.2 12.5A2 2 0 0 1 19.2 20H4.8a2 2 0 0 1-1.7-3.1Z" />
          <path d="M12 9v4M12 16h.01" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="9" />
          {kind === "check" ? <path d="m8 12 2.5 2.5L16 9" /> : <path d="M12 11v5M12 8h.01" />}
        </>
      )}
    </svg>
  );
}
