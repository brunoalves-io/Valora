// TSX · CommandPalette.tsx · keyboard search for any module (Ctrl K) · React
import { useEffect, useMemo, useRef, useState } from "react";
import { InterfaceIcon, type InterfaceIconName } from "./InterfaceIcon";
import { useModal } from "./ui/useModal";

export type CommandPaletteItem = {
  id: string;
  label: string;
  group: string;
  icon: InterfaceIconName;
  keywords?: string;
};

type Props = {
  open: boolean;
  items: CommandPaletteItem[];
  onClose: () => void;
  onSelect: (id: string) => void;
};

/** "relatorio" finds "Relatórios": people do not type accents when they are in a hurry. */
function searchable(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

export function CommandPalette({ open, items, onClose, onSelect }: Props) {
  const resultsRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const { dialogRef, onBackdropMouseDown } = useModal({ open, onClose });

  const filtered = useMemo(() => {
    const normalized = searchable(query.trim());
    if (!normalized) return items;
    return items.filter((item) =>
      searchable(`${item.label} ${item.group} ${item.keywords ?? ""}`).includes(normalized),
    );
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    setActiveIndex((current) =>
      filtered.length === 0 ? 0 : Math.min(current, filtered.length - 1),
    );
  }, [filtered.length]);

  if (!open) return null;

  function choose(id: string) {
    onSelect(id);
    onClose();
  }

  function moveTo(index: number) {
    if (!filtered.length) return;
    const next = (index + filtered.length) % filtered.length;
    setActiveIndex(next);
    resultsRef.current?.querySelector(`#command-option-${next}`)?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className="command-palette-backdrop" role="presentation" onMouseDown={onBackdropMouseDown}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            moveTo(activeIndex + 1);
          }

          if (event.key === "ArrowUp") {
            event.preventDefault();
            moveTo(activeIndex - 1);
          }

          if (event.key === "Enter" && filtered[activeIndex]) {
            event.preventDefault();
            choose(filtered[activeIndex].id);
          }
        }}
      >
        <header className="command-palette-header">
          <InterfaceIcon name="search" />
          <label id="command-palette-title" className="visually-hidden" htmlFor="command-palette-input">
            Ir para
          </label>
          <input
            id="command-palette-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-results"
            aria-activedescendant={filtered.length ? `command-option-${activeIndex}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Ir para uma tela, como Relatórios"
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </header>

        {filtered.length === 0 ? (
          <div className="empty-state" role="status">
            <strong>Nenhuma tela com este nome</strong>
            <p>Para achar um cliente, um fornecedor ou uma proposta, use a busca dentro da tela dele.</p>
          </div>
        ) : (
          <div className="command-palette-results" id="command-palette-results" role="listbox" aria-label="Telas" ref={resultsRef}>
            {filtered.map((item, index) => (
              <div role="presentation" key={item.id}>
                {(index === 0 || filtered[index - 1]?.group !== item.group) && (
                  <span className="command-palette-group-label" role="presentation">{item.group}</span>
                )}
                <button
                  type="button"
                  role="option"
                  id={`command-option-${index}`}
                  tabIndex={-1}
                  aria-selected={index === activeIndex}
                  className={index === activeIndex ? "command-palette-item active" : "command-palette-item"}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => choose(item.id)}
                >
                  <InterfaceIcon name={item.icon} />
                  <span>{item.label}</span>
                  <kbd aria-hidden="true">Enter</kbd>
                </button>
              </div>
            ))}
          </div>
        )}

        <footer className="command-palette-footer" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> navegar</span>
          <span><kbd>Enter</kbd> abrir</span>
          <span><kbd>Esc</kbd> fechar</span>
        </footer>
      </section>
    </div>
  );
}
