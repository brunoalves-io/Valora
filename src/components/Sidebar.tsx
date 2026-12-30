// TSX · Sidebar.tsx · company, module search, navigation and account · React
import { useEffect, useRef, useState } from "react";
import valoraLogo from "../assets/valora-logo.svg";
import type { CompanyTries } from "../contexts/CompanyContext";
import { InterfaceIcon, type InterfaceIconName } from "./InterfaceIcon";
import { StatusIcon } from "./StatusIcon";
import { plural } from "./ui/text";

type CompanyRole = "owner" | "admin" | "member" | "viewer";
type SidebarCompany = { id: string; name: string; logo_url?: string | null };

export type NavItem<Page extends string> = { label: string; page: Page; icon: InterfaceIconName };
export type NavSection<Page extends string> = { label: string; items: NavItem<Page>[] };

const COLLAPSED_KEY = "valora:sidebar-collapsed";
const CLOSED_GROUPS_KEY = "valora:sidebar-closed-groups";

export function roleLabel(role: CompanyRole) {
  if (role === "owner") return "Líder";
  if (role === "admin") return "Administrador";
  if (role === "member") return "Membro";
  return "Somente leitura";
}

function readPreference<Value>(key: string, fallback: Value): Value {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : (JSON.parse(stored) as Value);
  } catch {
    return fallback;
  }
}

function savePreference(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Layout preferences are a convenience; a full or blocked storage must not stop the app.
  }
}

/** Icons only when the person asks for it, or when the window is too narrow for names. */
export function useSidebarCollapsed() {
  const [preferred, setPreferred] = useState(() => readPreference(COLLAPSED_KEY, false));
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width: 900px)").matches);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");
    const update = () => setNarrow(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const toggle = () => {
    savePreference(COLLAPSED_KEY, !preferred);
    setPreferred(!preferred);
  };

  return { collapsed: preferred || narrow, narrow, toggle };
}

function CompanyAvatar({ company, className }: { company: SidebarCompany | null; className: string }) {
  const name = company?.name?.trim() || "Empresa";
  const logoUrl = company?.logo_url?.trim();

  return (
    <span className={className} aria-hidden="true">
      <span>{name.slice(0, 1).toUpperCase()}</span>
      {logoUrl && (
        <img
          className="company-avatar-image"
          src={logoUrl}
          alt=""
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      )}
    </span>
  );
}

type SidebarProps<Page extends string> = {
  page: Page;
  settingsPage: Page;
  alertsPage: Page;
  sections: NavSection<Page>[];
  unreadAlerts: number;
  collapsed: boolean;
  canToggle: boolean;
  companies: Array<{ company: SidebarCompany; role: CompanyRole }>;
  activeCompany: SidebarCompany | null;
  activeRole: CompanyRole | null;
  userName: string;
  userEmail: string;
  onToggle: () => void;
  onNavigate: (page: Page) => void;
  onSearch: () => void;
  onHelp: () => void;
  onSignOut: () => void;
  onSelectCompany: (companyId: string) => void;
  onCreateCompany: (name: string, tries: { current: CompanyTries | null }) => Promise<void>;
  onRereadCompanies: () => void;
};

export function Sidebar<Page extends string>({
  page,
  settingsPage,
  alertsPage,
  sections,
  unreadAlerts,
  collapsed,
  canToggle,
  companies,
  activeCompany,
  activeRole,
  userName,
  userEmail,
  onToggle,
  onNavigate,
  onSearch,
  onHelp,
  onSignOut,
  onSelectCompany,
  onCreateCompany,
  onRereadCompanies,
}: SidebarProps<Page>) {
  const [closedGroups, setClosedGroups] = useState<string[]>(() => readPreference(CLOSED_GROUPS_KEY, []));
  const activeGroup = sections.find((section) => section.items.some((item) => item.page === page))?.label;
  const activeGroupOpen = !activeGroup || !closedGroups.includes(activeGroup);
  const navRef = useRef<HTMLElement>(null);

  // Arriving somewhere by search or shortcut always shows where that place lives in the menu.
  useEffect(() => {
    if (!activeGroup) return;
    setClosedGroups((current) => (current.includes(activeGroup) ? current.filter((label) => label !== activeGroup) : current));
  }, [page, activeGroup]);

  // Not scrollIntoView: it also moves where Tab starts, so the first Tab would skip "Ir para o conteúdo".
  useEffect(() => {
    const nav = navRef.current;
    const item = nav?.querySelector(".nav-item.active");
    if (!nav || !item) return;

    const view = nav.getBoundingClientRect();
    const target = item.getBoundingClientRect();
    const padding = parseFloat(getComputedStyle(nav).scrollPaddingBlockStart) || 0;
    const margin = parseFloat(getComputedStyle(item).scrollMarginBlockStart) || 0;
    const above = target.top - margin - (view.top + padding);
    const below = target.bottom - (view.bottom - padding);

    if (above < 0) nav.scrollTop += above;
    else if (below > 0) nav.scrollTop += below;
  }, [page, activeGroupOpen]);

  function setGroupOpen(label: string, open: boolean) {
    if (collapsed) return;
    setClosedGroups((current) => {
      if (open !== current.includes(label)) return current;
      const next = open ? current.filter((item) => item !== label) : [...new Set([...current, label])];
      savePreference(CLOSED_GROUPS_KEY, next);
      return next;
    });
  }

  return (
    <aside className="sidebar">
      {canToggle && (
        <button
          type="button"
          className="sidebar-collapse-toggle"
          aria-label={collapsed ? "Expandir navegação" : "Recolher navegação"}
          title={collapsed ? "Expandir navegação" : "Recolher navegação"}
          aria-expanded={!collapsed}
          aria-controls="primary-navigation"
          onClick={onToggle}
        >
          <InterfaceIcon name="panel" />
        </button>
      )}
      <div className="sidebar-wordmark">
        <span className="sidebar-logo-mark">
          <img src={valoraLogo} alt="" aria-hidden="true" />
        </span>
        <strong>Valora</strong>
      </div>

      <CompanySwitcher
        companies={companies}
        activeCompany={activeCompany}
        activeRole={activeRole}
        onSelect={onSelectCompany}
        onCreate={onCreateCompany}
        onReread={onRereadCompanies}
        onSettings={() => onNavigate(settingsPage)}
      />

      <button
        type="button"
        className="sidebar-command-trigger"
        onClick={onSearch}
        aria-label="Buscar módulos do Valora"
        title="Buscar módulos (Ctrl K)"
      >
        <InterfaceIcon name="search" />
        <span>Buscar</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>

      <nav ref={navRef} id="primary-navigation" aria-label="Navegação principal">
        {sections.map((section) => (
          <details
            className="nav-section"
            key={section.label}
            open={collapsed || !closedGroups.includes(section.label)}
            onToggle={(event) => setGroupOpen(section.label, event.currentTarget.open)}
          >
            <summary>
              {section.label}
              <InterfaceIcon name="chevron-down" />
            </summary>
            <div className="nav-section-items">
              {section.items.map((item) => {
                const hasAlerts = item.page === alertsPage && unreadAlerts > 0;
                return (
                  <button
                    type="button"
                    className={page === item.page ? "nav-item active" : "nav-item"}
                    key={item.page}
                    onClick={() => onNavigate(item.page)}
                    aria-current={page === item.page ? "page" : undefined}
                    aria-label={hasAlerts ? `${item.label}, ${plural(unreadAlerts, "não lido", "não lidos")}` : item.label}
                    title={collapsed ? item.label : undefined}
                  >
                    <span className="nav-icon"><InterfaceIcon name={item.icon} /></span>
                    <span className="nav-label">{item.label}</span>
                    {hasAlerts && <b className="nav-alert-badge" aria-hidden="true">{unreadAlerts > 99 ? "99+" : unreadAlerts}</b>}
                  </button>
                );
              })}
            </div>
          </details>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div className="sidebar-footer-row">
          <button
            type="button"
            className={page === settingsPage ? "settings active" : "settings"}
            onClick={() => onNavigate(settingsPage)}
            aria-current={page === settingsPage ? "page" : undefined}
            aria-label="Configurações"
            title={collapsed ? "Configurações" : undefined}
          >
            <span className="nav-icon"><InterfaceIcon name="settings" /></span>
            <span className="nav-label">Configurações</span>
          </button>
          <button
            type="button"
            className="sidebar-icon-button"
            onClick={onHelp}
            title="Ajuda rápida (F1)"
            aria-label="Ajuda rápida (F1)"
          >
            <InterfaceIcon name="help" />
          </button>
        </div>
        <div className="sidebar-footer-row">
          <div className="user-mini">
            <span className="user-avatar" aria-hidden="true">{(userName || userEmail || "U").slice(0, 1).toUpperCase()}</span>
            <div className="user-mini-copy">
              <strong title={userName}>{userName}</strong>
              <small title={userEmail}>{userEmail}</small>
            </div>
          </div>
          <button type="button" className="sidebar-icon-button" onClick={onSignOut} aria-label="Sair" title="Sair">
            <InterfaceIcon name="logout" />
          </button>
        </div>
      </div>
    </aside>
  );
}

function CompanySwitcher({
  companies,
  activeCompany,
  activeRole,
  onSelect,
  onCreate,
  onReread,
  onSettings,
}: {
  companies: Array<{ company: SidebarCompany; role: CompanyRole }>;
  activeCompany: SidebarCompany | null;
  activeRole: CompanyRole | null;
  onSelect: (companyId: string) => void;
  onCreate: (name: string, tries: { current: CompanyTries | null }) => Promise<void>;
  onReread: () => void;
  onSettings: () => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  // While it is being created: a second press would create another one with the same name.
  const [saving, setSaving] = useState(false);
  const asked = useRef(false);

  const tries = useRef<CompanyTries | null>(null);

  /** Left without an answer, it may have been created: the list says so, and the next one is another. */
  function forget() {
    const tried = tries.current?.names.length;
    tries.current = null;
    if (!tried) return;
    setName("");
    onReread();
  }

  function close() {
    forget();
    setOpen(false);
    setCreating(false);
    setError("");
  }

  // With the focus in another field while the answer came, leaving it does not close the menu: the next click does,
  // or the next field that has the focus.
  useEffect(() => {
    if (!open) return;
    const closeFromOutside = ({ target }: Event) => {
      if (!asked.current && !triggerRef.current?.parentElement?.contains(target as Node)) close();
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("focusin", closeFromOutside);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("focusin", closeFromOutside);
    };
  }, [open]);

  /** Giving up on a new company returns the focus to the trigger: left nowhere, nothing else closes the menu. */
  function stopCreating() {
    if (asked.current) return;
    forget();
    triggerRef.current?.focus();
    setCreating(false);
    setError("");
  }

  async function addCompany() {
    if (asked.current) return;
    const cleanName = name.trim();
    if (cleanName.length < 2) {
      setError("Informe um nome válido para a empresa.");
      return;
    }

    setError("");
    asked.current = true;
    setSaving(true);

    try {
      await onCreate(cleanName, tries);
      setName("");
      close();
    } catch (createError) {
      setError(
        createError instanceof Error ? createError.message : "Não foi possível criar a empresa.",
      );
      // A click outside left the focus nowhere, or on the page around: it comes back to the name. Not from another field.
      if (document.activeElement?.matches("body, main")) nameField.current?.focus();
    } finally {
      asked.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className="company-switcher"
      onBlur={(event) => {
        // What is being created is still on its way: the menu stays, to show how it ended.
        if (asked.current) return;
        const next = event.relatedTarget as Node | null;
        // The window lost the focus, not the field: someone who went to check the internet comes back to what was typed.
        if (!next && event.currentTarget.contains(document.activeElement)) return;
        if (!next || !event.currentTarget.contains(next)) close();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open || creating) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <button
        type="button"
        className={open ? "company-switcher-trigger open" : "company-switcher-trigger"}
        ref={triggerRef}
        onClick={() => {
          if (asked.current) return;
          setOpen((value) => !value);
          setError("");
        }}
        aria-expanded={open}
        aria-controls={open ? "company-menu" : undefined}
        aria-label={`Empresa ativa: ${activeCompany?.name ?? "Empresa"}${activeRole ? `, ${roleLabel(activeRole)}` : ""}. Trocar empresa`}
        title={activeCompany?.name ?? "Trocar empresa"}
      >
        <CompanyAvatar company={activeCompany} className="company-switcher-avatar" />
        <span className="company-switcher-copy">
          <span className="company-switcher-name">{activeCompany?.name ?? "Empresa"}</span>
          {activeRole && <small className="company-switcher-role">{roleLabel(activeRole)}</small>}
        </span>
        <span className="company-switcher-chevron"><InterfaceIcon name="chevron-up-down" /></span>
      </button>

      {open && (
        <div
          className="company-menu"
          id="company-menu"
          role="region"
          aria-label="Empresas vinculadas"
        >
          <div className="company-menu-heading">
            <strong>Suas empresas</strong>
            <span>{plural(companies.length, "vinculada", "vinculadas")}</span>
          </div>

          <div className="company-menu-list">
            {companies.map(({ company, role }) => {
              const active = company.id === activeCompany?.id;
              return (
                <button
                  type="button"
                  key={company.id}
                  className={active ? "company-menu-item active" : "company-menu-item"}
                  // Another company takes this menu away, and with it the answer about the new one.
                  disabled={saving}
                  onClick={() => {
                    // The one already open: the person stays where they are, with what they were typing.
                    if (active) triggerRef.current?.focus();
                    else onSelect(company.id);
                    close();
                  }}
                  aria-current={active ? "true" : undefined}
                >
                  <CompanyAvatar company={company} className="company-menu-avatar" />
                  <span className="company-menu-copy">
                    <strong>{company.name}</strong>
                    <small>{roleLabel(role)}</small>
                  </span>
                  {active && <span className="company-menu-check" aria-hidden="true"><StatusIcon kind="check" /></span>}
                </button>
              );
            })}
          </div>

          <div className="company-menu-divider" />

          {!creating ? (
            <>
              <button
                type="button"
                className="company-menu-action"
                onClick={() => {
                  onSettings();
                  close();
                }}
              >
                <span className="company-menu-plus" aria-hidden="true"><InterfaceIcon name="settings" /></span>
                <span>
                  <strong>Configurações da empresa</strong>
                  <small>Dados cadastrais, contato e identidade</small>
                </span>
              </button>
              <button
                type="button"
                className="company-menu-action create"
                onClick={() => {
                  setCreating(true);
                  setError("");
                }}
              >
                <span className="company-menu-plus" aria-hidden="true"><InterfaceIcon name="plus" /></span>
                <span>
                  <strong>Nova empresa</strong>
                  <small>Crie outro ambiente financeiro separado</small>
                </span>
              </button>
            </>
          ) : (
            <div className="company-create-inline">
              <label>
                Nome da nova empresa
                <input
                  ref={nameField}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setError("");
                  }}
                  placeholder="Ex.: Nova empresa"
                  readOnly={saving}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "company-create-error" : undefined}
                  autoFocus
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void addCompany();
                    }
                    if (event.key === "Escape") {
                      stopCreating();
                    }
                  }}
                />
              </label>

              {error && <small className="company-menu-error" id="company-create-error" role="alert">{error}</small>}

              <div className="company-create-actions">
                <button
                  type="button"
                  className="company-create-cancel"
                  disabled={saving}
                  onClick={() => {
                    stopCreating();
                    setName("");
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="company-create-confirm"
                  onClick={() => void addCompany()}
                  aria-busy={saving || undefined}
                >
                  {saving ? "Criando…" : "Criar empresa"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
