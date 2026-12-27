// TSX · AppearanceSettings.tsx · light or dark, on this computer only · React
import { useState } from "react";
import { chooseTheme, themeChoice, type ThemeChoice } from "../lib/theme";
import { Segmented } from "./ui";

const options: ReadonlyArray<{ value: ThemeChoice; label: string }> = [
  { value: "system", label: "Igual ao Windows" },
  { value: "light", label: "Claro" },
  { value: "dark", label: "Escuro" },
];

/** Not part of the company record: it changes at once, needs no permission and nobody else sees it. */
export function AppearanceSettings() {
  const [choice, setChoice] = useState(themeChoice);

  return (
    <section className="panel form-panel">
      <div className="form-section">
        <div className="form-section-heading">
          <h2>Aparência</h2>
          <p>Vale só neste computador e muda na hora.</p>
        </div>
        <div>
          <Segmented
            label="Tema do Valora"
            value={choice}
            options={options}
            onChange={(next) => {
              chooseTheme(next);
              setChoice(next);
            }}
          />
        </div>
      </div>
    </section>
  );
}
