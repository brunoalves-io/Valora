// TSX · HelpDrawer.tsx · quick reference opened with F1 · React
import { InterfaceIcon } from "./InterfaceIcon";
import { Badge, useModal } from "./ui";

type Props = {
  open: boolean;
  onClose: () => void;
};

const shortcuts = [
  { title: "Buscar qualquer módulo", copy: "Digite o nome da área que deseja abrir.", keys: "Ctrl K" },
  { title: "Fechar janelas e menus", copy: "Cancela sem salvar, exceto durante uma gravação.", keys: "Esc" },
  { title: "Abrir esta ajuda", copy: "Disponível em qualquer tela.", keys: "F1" },
];

const flow = [
  { title: "Lançamentos", copy: "Registre receitas e despesas, organize categorias, contas e tags." },
  { title: "Contas a pagar e a receber", copy: "Acompanhe o que está pendente, vencido e concluído." },
  { title: "Conciliação bancária", copy: "Compare o extrato com os registros do Valora antes de confirmar vínculos." },
  { title: "Planejamento", copy: "Defina orçamentos e metas para acompanhar o mês antes do fechamento." },
  { title: "Fechamento mensal", copy: "Registre a foto gerencial de meses concluídos e compare o desempenho." },
  { title: "Valora IA", copy: "Consulte os dados e prepare ações, sempre revisando antes de confirmar." },
];

const states = [
  { tone: "neutral", label: "Sem cor", copy: "Como esperado: pago, pendente ou ativo." },
  { tone: "info", label: "Azul", copy: "Em andamento ou à espera de uma resposta." },
  { tone: "warning", label: "Âmbar", copy: "Atenção ou perto de um limite." },
  { tone: "danger", label: "Vermelho", copy: "Atraso, falha ou situação crítica." },
] as const;

export function HelpDrawer({ open, onClose }: Props) {
  const { dialogRef, onBackdropMouseDown } = useModal({ open, onClose });

  if (!open) return null;

  return (
    <div className="help-drawer-backdrop" role="presentation" onMouseDown={onBackdropMouseDown}>
      <aside
        ref={dialogRef}
        tabIndex={-1}
        className="help-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-drawer-title"
      >
        <header className="dialog-header">
          <div className="dialog-heading">
            <h2 id="help-drawer-title">Como se orientar no Valora</h2>
            <p>Atalhos e referências para concluir tarefas sem decorar caminhos.</p>
          </div>
          <button type="button" className="icon-button dialog-close" onClick={onClose} aria-label="Fechar ajuda" title="Fechar (Esc)">
            <InterfaceIcon name="close" />
          </button>
        </header>

        <div className="dialog-body" tabIndex={0} role="group" aria-label="Conteúdo da ajuda">
          <section className="help-section">
            <h3>Atalhos</h3>
            <dl className="help-list">
              {shortcuts.map((item) => (
                <div key={item.title}><dt>{item.title}</dt><dd>{item.copy}</dd><dd className="help-aside"><kbd>{item.keys}</kbd></dd></div>
              ))}
            </dl>
          </section>

          <section className="help-section">
            <h3>Fluxo financeiro</h3>
            <dl className="help-list">
              {flow.map((item) => (
                <div key={item.title}><dt>{item.title}</dt><dd>{item.copy}</dd></div>
              ))}
            </dl>
          </section>

          <section className="help-section">
            <h3>Como ler os estados</h3>
            <dl className="help-list">
              {states.map((item) => (
                <div key={item.label}><dt>{item.copy}</dt><dd className="help-aside"><Badge tone={item.tone}>{item.label}</Badge></dd></div>
              ))}
            </dl>
          </section>
        </div>

        <footer className="dialog-footer">
          <p className="dialog-note">O Valora prioriza a confirmação antes de ações com impacto financeiro.</p>
          <button type="button" className="ghost" onClick={onClose}>Entendi</button>
        </footer>
      </aside>
    </div>
  );
}
