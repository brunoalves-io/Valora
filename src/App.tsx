
import { useCallback, useEffect, useRef, useState } from "react";
import { AppUpdateGate } from "./components/AppUpdateGate";
import { AccountsPage } from "./components/AccountsPage";
import { BankConnectionsPage } from "./components/BankConnectionsPage";
import { BankReconciliationPage } from "./components/BankReconciliationPage";
import { AuthScreen } from "./components/AuthScreen";
import { CategoriesPage } from "./components/CategoriesPage";
import { BusinessPartnersPage } from "./components/BusinessPartnersPage";
import { CompanyGate } from "./components/CompanyGate";
import { CostCentersPage } from "./components/CostCentersPage";
import { Dashboard } from "./components/Dashboard";
import { FinancialObligationsPage } from "./components/FinancialObligationsPage";
import { ProposalsPage } from "./components/ProposalsPage";
import { PlanningPage } from "./components/PlanningPage";
import { MonthlyClosingPage } from "./components/MonthlyClosingPage";
import { ReportsPage, type ReportView } from "./components/ReportsPage";
import { CardsPage } from "./components/CardsPage";
import { RecurrencesPage } from "./components/RecurrencesPage";
import { RecurringSyncGate } from "./components/RecurringSyncGate";
import { TeamPage } from "./components/TeamPage";
import { AuditPage } from "./components/AuditPage";
import { AlertsPage } from "./components/AlertsPage";
import { ValoraAIPage } from "./components/ValoraAIPage";
import { CompanySettingsPage } from "./components/CompanySettingsPage";
import { CommandPalette } from "./components/CommandPalette";
import { HelpDrawer } from "./components/HelpDrawer";
import { Sidebar, useSidebarCollapsed, type NavSection } from "./components/Sidebar";
import { EntryHeading, EntryLayout } from "./components/EntryLayout";
import { SplashScreen } from "./components/SplashScreen";
import { Notice } from "./components/ui";
import { innermostPlace } from "./components/ui/rowFocus";
import { TransactionsPage } from "./components/TransactionsPage";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { CompanyProvider, useCompany } from "./contexts/CompanyContext";
import { NO_ALERTS_YET, type AlertFeed, type CompanyAlert } from "./lib/alerts";
import { isSupabaseConfigured, supabase } from "./lib/supabase";

type Page =
  | "dashboard"
  | "transactions"
  | "payables"
  | "receivables"
  | "accounts"
  | "bank-connections"
  | "reconciliation"
  | "categories"
  | "cost-centers"
  | "customers"
  | "suppliers"
  | "proposals"
  | "planning"
  | "closing"
  | "reports"
  | "cards"
  | "recurrences"
  | "team"
  | "audit"
  | "alerts"
  | "ai"
  | "settings";

const activeNavSections: NavSection<Page>[] = [
  {
    label: "Visão geral",
    items: [
      { label: "Início", page: "dashboard", icon: "home" },
      { label: "Alertas", page: "alerts", icon: "bell" },
      { label: "Valora IA", page: "ai", icon: "sparkle" },
    ],
  },
  {
    label: "Financeiro",
    items: [
      { label: "Lançamentos", page: "transactions", icon: "transactions" },
      { label: "Contas a pagar", page: "payables", icon: "payable" },
      { label: "Contas a receber", page: "receivables", icon: "receivable" },
      { label: "Contas e caixas", page: "accounts", icon: "wallet" },
      { label: "Cartões", page: "cards", icon: "card" },
      { label: "Recorrências", page: "recurrences", icon: "repeat" },
    ],
  },
  {
    label: "Bancos",
    items: [
      { label: "Conexões bancárias", page: "bank-connections", icon: "bank" },
      { label: "Conciliação bancária", page: "reconciliation", icon: "reconcile" },
    ],
  },
  {
    label: "Gestão",
    items: [
      { label: "Planejamento", page: "planning", icon: "target" },
      { label: "Fechamento mensal", page: "closing", icon: "closing" },
      { label: "Relatórios", page: "reports", icon: "chart" },
      { label: "Propostas", page: "proposals", icon: "document" },
    ],
  },
  {
    label: "Cadastros",
    items: [
      { label: "Categorias", page: "categories", icon: "tag" },
      { label: "Centros de custo", page: "cost-centers", icon: "pie" },
      { label: "Clientes", page: "customers", icon: "person" },
      { label: "Fornecedores", page: "suppliers", icon: "truck" },
    ],
  },
];

const adminNavSection: NavSection<Page> = {
  label: "Administração",
  items: [
    { label: "Equipe", page: "team", icon: "people" },
    { label: "Auditoria", page: "audit", icon: "shield" },
  ],
};

function MissingConfiguration() {
  return (
    <EntryLayout
      notes={[
        { icon: "lock", text: "As chaves ficam somente neste computador" },
        { icon: "document", text: "O passo a passo completo está no README do projeto" },
      ]}
    >
      <div className="entry-form">
        <EntryHeading title="Falta conectar o banco de dados">
          Crie o arquivo <code>.env.local</code> com as variáveis abaixo e aplique as migrations
          da pasta <code>supabase/migrations</code>.
        </EntryHeading>
        <pre>{`VITE_SUPABASE_URL=...
VITE_SUPABASE_PUBLISHABLE_KEY=...`}</pre>
      </div>
    </EntryLayout>
  );
}

function CurrentPage({
  page,
  reportView,
  alerts,
  onNavigate,
  onRefreshAlerts,
}: {
  page: Page;
  /** The tab that Relatórios opens on, when not the first one. */
  reportView?: ReportView;
  alerts: AlertFeed;
  onNavigate: (page: Page, reportView?: ReportView) => void;
  onRefreshAlerts: () => void;
}) {
  // What was done on the last screen may have changed the alerts. This one only opens after the
  // recurring entries are up to date, so the alerts about them are counted too.
  useEffect(() => {
    onRefreshAlerts();
  }, [page, onRefreshAlerts]);

  switch (page) {
    case "transactions":
      return <TransactionsPage />;
    // A screen used for two pages has a key for each one: a form open in one of them does not follow to the other.
    case "payables":
      return <FinancialObligationsPage key="payables" type="expense" onOpenSettings={() => onNavigate("settings")} />;
    case "receivables":
      return <FinancialObligationsPage key="receivables" type="income" onOpenSettings={() => onNavigate("settings")} />;
    case "accounts":
      return <AccountsPage />;
    case "bank-connections":
      return <BankConnectionsPage />;
    case "reconciliation":
      return <BankReconciliationPage />;
    case "categories":
      return <CategoriesPage />;
    case "cost-centers":
      return <CostCentersPage />;
    case "customers":
      return <BusinessPartnersPage key="customers" view="customer" />;
    case "suppliers":
      return <BusinessPartnersPage key="suppliers" view="supplier" />;
    case "proposals":
      return <ProposalsPage />;
    case "planning":
      return <PlanningPage />;
    case "closing":
      return <MonthlyClosingPage />;
    case "reports":
      return <ReportsPage initialView={reportView} />;
    case "cards":
      return <CardsPage />;
    case "recurrences":
      return <RecurrencesPage />;
    case "team":
      return <TeamPage />;
    case "audit":
      return <AuditPage />;
    case "alerts":
      return (
        <AlertsPage
          onNavigate={(target) => onNavigate(target)}
          onChanged={onRefreshAlerts}
        />
      );
    case "ai":
      return <ValoraAIPage />;
    case "settings":
      return <CompanySettingsPage />;
    default:
      return (
        <Dashboard
          alerts={alerts}
          onRefreshAlerts={onRefreshAlerts}
          onNavigate={(target) =>
            target === "projection" ? onNavigate("reports", "projection") : onNavigate(target)
          }
        />
      );
  }
}

function Workspace() {
  const sidebar = useSidebarCollapsed();
  const [page, setPage] = useState<Page>("dashboard");
  const [reportView, setReportView] = useState<ReportView>();
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpShown = useRef(false);
  helpShown.current = helpOpen;
  const [online, setOnline] = useState(() => navigator.onLine);
  const { companies, activeCompany, activeRole, selectCompany, createCompany, refreshCompanies } = useCompany();
  const { user, signOut } = useAuth();

  const companyId = activeCompany?.id;
  const [alertFeed, setAlertFeed] = useState<AlertFeed & { companyId?: string }>(NO_ALERTS_YET);
  // Each company has its own alerts: right after a change, those of the last one do not show.
  const alerts = alertFeed.companyId === companyId ? alertFeed : NO_ALERTS_YET;

  // An older read that answers after a newer one is dropped.
  const latestAlertRead = useRef(0);

  const readAlerts = useCallback(async () => {
    if (!supabase || !companyId) return;
    const read = ++latestAlertRead.current;

    // The list only knows what the last refresh found: one without the other can be out of date.
    const refreshes = await Promise.all([
      supabase.rpc("refresh_company_alerts", { p_company_id: companyId }),
      supabase.rpc("refresh_financial_planning_alerts", { p_company_id: companyId }),
    ]);
    const list = refreshes.some(({ error }) => error)
      ? null
      : await supabase.rpc("list_company_alerts", { p_company_id: companyId, p_include_dismissed: false });
    if (read !== latestAlertRead.current) return;

    setAlertFeed((feed) =>
      list && !list.error
        ? { companyId, status: "ready", items: (list.data ?? []) as CompanyAlert[] }
        : { companyId, status: "failed", items: feed.companyId === companyId ? feed.items : [] },
    );
  }, [companyId]);

  /** For when the list may have changed: until the new one arrives, the old one is not taken as true. */
  const refreshAlerts = useCallback(() => {
    setAlertFeed((feed) => ({
      companyId,
      status: "loading",
      items: feed.companyId === companyId ? feed.items : [],
    }));
    void readAlerts();
  }, [companyId, readAlerts]);

  useEffect(() => {
    const timer = window.setInterval(() => void readAlerts(), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [readAlerts]);

  const navigationSections =
    activeRole === "owner" || activeRole === "admin"
      ? [...activeNavSections, adminNavSection]
      : activeNavSections;

  const commandItems = navigationSections.flatMap((section) =>
    section.items.map(({ label, page: target, icon }) => ({
      id: target,
      label,
      icon,
      group: section.label,
      keywords:
        target === "dashboard"
          ? "painel resumo visão"
          : target === "accounts"
            ? "saldo caixa banco conta"
            : target === "reconciliation"
              ? "extrato conciliar banco"
              : target === "closing"
                ? "mês mensal desempenho performance"
                : target === "ai"
                  ? "inteligência assistente pergunta"
                  : target === "reports"
                    ? "dre fluxo projeção cenários"
                    : "",
    })),
  );

  useEffect(() => {
    /** The notice of a new version is outside this screen, and over all of it: what opened here would be hidden. */
    const behindAnotherWindow = () =>
      Array.from(document.querySelectorAll('[aria-modal="true"]')).some((dialog) => !dialog.closest(".shell"));

    function handleGlobalShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (behindAnotherWindow()) return;
        // The search takes the place of the help: behind it, nothing typed would get there.
        const overHelp = helpShown.current;
        setHelpOpen(false);
        setCommandPaletteOpen((open) => overHelp || !open);
      }

      if (event.key === "F1") {
        event.preventDefault();
        if (behindAnotherWindow()) return;
        setHelpOpen(true);
      }
    }

    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, []);

  useEffect(() => {
    function markOnline() {
      setOnline(true);
    }

    function markOffline() {
      setOnline(false);
    }

    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);

    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  // A new screen always starts at its top, whatever the scroll position of the last one.
  const navigate = useCallback((target: Page, view?: ReportView) => {
    setPage(target);
    setReportView(view);
    window.scrollTo({ top: 0 });
  }, []);

  // A link inside a screen leaves with it: the focus goes to the new one, and its name is read. In the menu, it stays there.
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    if (document.activeElement === document.body) innermostPlace()?.focus({ preventScroll: true });
  }, [page]);

  return (
    <div className={`shell${activeRole === "viewer" ? " role-viewer" : ""}${sidebar.collapsed ? " sidebar-collapsed" : ""}`}>
      <a className="skip-link" href="#workspace">Ir para o conteúdo</a>
      <Sidebar
        page={page}
        settingsPage="settings"
        alertsPage="alerts"
        sections={navigationSections}
        unreadAlerts={alerts.items.filter((alert) => !alert.is_read).length}
        collapsed={sidebar.collapsed}
        canToggle={!sidebar.narrow}
        companies={companies ?? []}
        activeCompany={activeCompany}
        activeRole={activeRole}
        userName={user?.user_metadata?.full_name || "Usuário"}
        userEmail={user?.email ?? ""}
        onToggle={sidebar.toggle}
        onNavigate={navigate}
        onSearch={() => setCommandPaletteOpen(true)}
        onHelp={() => setHelpOpen(true)}
        onSignOut={() => void signOut()}
        onSelectCompany={(companyId) => {
          selectCompany(companyId);
          navigate("dashboard");
        }}
        onRereadCompanies={() => void refreshCompanies().catch(() => undefined)}
        onCreateCompany={async (name, tries) => {
          await createCompany(name, tries);
          navigate("settings");
        }}
      />

      <main
        className="workspace"
        id="workspace"
        tabIndex={-1}
        aria-label={page === "settings" ? "Configurações" : commandItems.find((item) => item.id === page)?.label}
      >
        <div className="workspace-content">
          {!online && (
            <Notice tone="warning" title="Sem conexão com a internet">
              Algumas ações podem falhar até a conexão voltar. O que está na tela não será apagado.
            </Notice>
          )}
          {activeRole === "viewer" && (
            <Notice title="Modo somente leitura">
              Você pode consultar os dados desta empresa, mas não alterar registros.
            </Notice>
          )}
          <RecurringSyncGate onSynced={refreshAlerts}>
            <CurrentPage
              page={page}
              reportView={reportView}
              alerts={alerts}
              onNavigate={navigate}
              onRefreshAlerts={refreshAlerts}
            />
          </RecurringSyncGate>
        </div>
      </main>

      <CommandPalette
        open={commandPaletteOpen}
        items={commandItems}
        onClose={() => setCommandPaletteOpen(false)}
        onSelect={(target) => navigate(target as Page)}
      />

      <HelpDrawer
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
      />
    </div>
  );
}

function AuthenticatedApp() {
  const { user, loading } = useAuth();

  if (loading) return <SplashScreen label="Abrindo o Valora" />;
  if (!user) return <AuthScreen />;

  return (
    <CompanyProvider>
      <CompanyGate>
        <AppUpdateGate>
          <Workspace />
        </AppUpdateGate>
      </CompanyGate>
    </CompanyProvider>
  );
}

export default function App() {
  if (!isSupabaseConfigured) return <MissingConfiguration />;

  return (
    <AuthProvider>
      <AuthenticatedApp />
    </AuthProvider>
  );
}
