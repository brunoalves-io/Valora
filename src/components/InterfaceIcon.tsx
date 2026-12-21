// TSX · InterfaceIcon.tsx · decorative interface vectors · Windows/WebView2 · React
type InterfaceIconName = "plus" | "bank" | "link" | "upload" | "sync" | "reconcile" | "rules" | "help" | "sparkle" | "close" | "chevron-right" | "chevron-left" | "chevron-down" | "subitem" | "trash" | "calendar";

/** These icons accompany visible labels; they never add focus stops or duplicate names. */
export function InterfaceIcon({ name }: { name: InterfaceIconName }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {name === "plus" && <path d="M12 5v14M5 12h14" />}
      {name === "bank" && <><path d="m12 3-9 5h18ZM5 11v7m5-7v7m4-7v7m5-7v7M3 21h18" /></>}
      {name === "link" && <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>}
      {name === "upload" && <><path d="M6 3h8l4 4v14H6ZM14 3v5h4M12 17v-6m-3 3 3-3 3 3" /></>}
      {name === "sync" && <><path d="M20 8a8 8 0 0 0-14-2L4 8m0-4v4h4M4 16a8 8 0 0 0 14 2l2-2m0 4v-4h-4" /></>}
      {name === "reconcile" && <><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" /></>}
      {name === "rules" && <><path d="M4 6h9m4 0h3M4 12h3m4 0h9M4 18h9m4 0h3" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="15" cy="18" r="2" /></>}
      {name === "sparkle" && <><path d="m12 3 1.2 3.3L16.5 7.5l-3.3 1.2L12 12l-1.2-3.3-3.3-1.2 3.3-1.2L12 3Z" /><path d="m18.5 13 1 2.5L22 16.5l-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1 1-2.5Z" /><path d="m5 14 .7 1.8 1.8.7-1.8.7L5 19l-.7-1.8-1.8-.7 1.8-.7L5 14Z" /></>}
      {name === "chevron-right" && <path d="m9.5 6 6 6-6 6" />}
      {name === "chevron-left" && <path d="m14.5 6-6 6 6 6" />}
      {name === "chevron-down" && <path d="m6 9.5 6 6 6-6" />}
      {name === "calendar" && <><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M8 3v4M16 3v4M3.5 10h17M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01" /></>}
      {name === "subitem" && <path d="M7 4v8a3 3 0 0 0 3 3h8m-3-3 3 3-3 3" />}
      {name === "trash" && <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10.5 11v5M13.5 11v5" />}
      {name === "close" && <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />}
      {name === "help" && <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .6-1.5 1-1.5 2M12 16h.01" /></>}
    </svg>
  );
}
