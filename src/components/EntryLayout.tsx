// TSX · EntryLayout.tsx · brand panel and content of sign-in, first access and setup · React
import type { ReactNode } from "react";
import valoraLogo from "../assets/valora-logo.svg";
import { lens } from "../lib/liquidGlass";
import { InterfaceIcon, type InterfaceIconName } from "./InterfaceIcon";

export function EntryLayout({
  headline,
  description,
  points,
  wide = false,
  children,
}: {
  headline: string;
  description: string;
  points: ReadonlyArray<{ icon: InterfaceIconName; text: string }>;
  /** Room for forms with fields side by side. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="entry">
      <aside className="entry-brand">
        <div className="entry-logo">
          <img src={valoraLogo} alt="" aria-hidden="true" />
          <strong>Valora</strong>
        </div>
        <div className="entry-copy">
          <p className="entry-headline">{headline}</p>
          <p>{description}</p>
          <ul>
            {points.map((point) => (
              <li key={point.text}>
                <InterfaceIcon name={point.icon} />
                {point.text}
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <main className={wide ? "entry-main entry-main--wide" : "entry-main"}>
        <div className="entry-card" ref={lens}>{children}</div>
      </main>
    </div>
  );
}

/** One question per screen: its title and the sentence that explains it. */
export function EntryHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="entry-heading">
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </header>
  );
}
