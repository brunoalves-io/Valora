// TSX · EntryLayout.tsx · brand, content and notes of sign-in, first access and setup · React
import type { ReactNode } from "react";
import valoraLogo from "../assets/valora-logo.svg";
import { InterfaceIcon, type InterfaceIconName } from "./InterfaceIcon";

export function EntryLayout({
  notes,
  wide = false,
  children,
}: {
  /** What is worth knowing at this point, below the form. */
  notes?: ReadonlyArray<{ icon: InterfaceIconName; text: string }>;
  /** Room for forms with fields side by side. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={wide ? "entry entry--wide" : "entry"}>
      <header className="entry-logo">
        <img src={valoraLogo} alt="" aria-hidden="true" />
        <strong>Valora</strong>
      </header>
      <main className="entry-main">
        <div className="entry-card">{children}</div>
        {notes && (
          <ul className="entry-notes">
            {notes.map((note) => (
              <li key={note.text}>
                <InterfaceIcon name={note.icon} />
                {note.text}
              </li>
            ))}
          </ul>
        )}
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
