import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { describeError } from "../components/ui/text";
import { NO_ANSWER } from "../lib/settlements";
import { supabase } from "../lib/supabase";
import { useAuth } from "./AuthContext";

export type Company = {
  id: string;
  name: string;
  slug: string;
  created_at: string;
  logo_url: string | null;
};

export type CompanyMembership = {
  role: "owner" | "admin" | "member" | "viewer";
  company: Company;
};

/** What a form that creates companies remembers while it is open: the ones there were, and the names it already tried. */
export type CompanyTries = { seen: string[]; names: string[] };

type CompanyContextValue = {
  /** `null` until they are read: still loading or, once `loading` is over, the reading failed. */
  companies: CompanyMembership[] | null;
  activeCompany: Company | null;
  activeRole: CompanyMembership["role"] | null;
  loading: boolean;
  refreshCompanies: () => Promise<void>;
  /** `tries` belongs to the form: it is emptied when the form closes. */
  createCompany: (name: string, tries?: { current: CompanyTries | null }) => Promise<string>;
  selectCompany: (companyId: string) => void;
};

const CompanyContext = createContext<CompanyContextValue | null>(null);
const STORAGE_KEY = "valora.activeCompanyId";

export function CompanyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [companies, setCompanies] = useState<CompanyMembership[] | null>(null);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(
    () => localStorage.getItem(STORAGE_KEY),
  );
  const [loading, setLoading] = useState(true);

  const refreshCompanies = useCallback(async () => {
    if (!supabase || !user) {
      setCompanies([]);
      setLoading(false);
      return;
    }

    // Accept pending invitations that match the authenticated user's e-mail.
    // This keeps invitation onboarding inside Valora without requiring a separate e-mail service.
    await supabase.rpc("accept_my_company_invitations");

    const { data, error } = await supabase
      .from("company_members")
      .select("role, created_at, company:companies(id, name, slug, created_at, logo_url)")
      .eq("user_id", user.id)
      .order("created_at", { ascending: true });

    if (error) {
      setLoading(false);
      throw error;
    }

    const memberships = (data ?? [])
      .map((row) => {
        const company = row.company as unknown as Company | null;
        if (!company) return null;
        return {
          role: row.role as CompanyMembership["role"],
          company,
        };
      })
      .filter((item): item is CompanyMembership => Boolean(item));

    setCompanies(memberships);

    const storedStillExists = memberships.some(
      (item) => item.company.id === activeCompanyId,
    );
    if (!storedStillExists) {
      const firstId = memberships[0]?.company.id ?? null;
      setActiveCompanyId(firstId);
      if (firstId) localStorage.setItem(STORAGE_KEY, firstId);
      else localStorage.removeItem(STORAGE_KEY);
    }

    setLoading(false);
  }, [activeCompanyId, user]);

  // `loading` puts the opening screen in place of the whole app: the page starts over and what was typed
  // is lost. Only another person or another company is worth that. Reading again after a save, or when
  // the session renews itself (same person, new `user` object), happens behind the open page.
  useEffect(() => {
    setLoading(true);
  }, [activeCompanyId, user?.id]);

  useEffect(() => {
    // Without an answer, `companies` stays as it was, and the opening screen offers to try again.
    void refreshCompanies().catch(() => undefined);
  }, [refreshCompanies]);

  const activeMembership =
    companies?.find((item) => item.company.id === activeCompanyId) ?? null;

  const value = useMemo<CompanyContextValue>(
    () => ({
      companies,
      activeCompany: activeMembership?.company ?? null,
      activeRole: activeMembership?.role ?? null,
      loading,
      refreshCompanies,
      async createCompany(name, tries = { current: null }) {
        if (!supabase) throw new Error("Supabase não configurado.");
        const cleanName = name.trim();
        if (cleanName.length < 2) throw new Error("Informe um nome válido para a empresa.");

        const client = supabase;
        const known = (tries.current ??= { seen: (companies ?? []).map(({ company }) => company.id), names: [] });
        /** The one that an earlier try created without an answer: out of the list, with a name that was asked for here. */
        const findCreated = async () => {
          const { data: owned, error: ownedError } = await client
            .from("companies")
            .select("id, name, slug, created_at, logo_url")
            .eq("created_by", user?.id ?? "")
            .retry(false) // offline, it says so at once
            .overrideTypes<Company[], { merge: false }>();
          if (ownedError) throw new Error(known.names.length ? NO_ANSWER : describeError(ownedError.message));
          const others = owned.filter(({ id }) => !known.seen.includes(id));
          const found = others.find((company) => company.name === cleanName) ?? others.find((company) => known.names.includes(company.name));
          if (!found || found.name === cleanName) return found;
          const { error: nameError } = await client.from("companies").update({ name: cleanName }).eq("id", found.id);
          if (nameError) throw new Error(nameError.code ? nameError.message : NO_ANSWER);
          return { ...found, name: cleanName };
        };

        let created = await findCreated();
        if (!created) {
          known.names.push(cleanName);
          const { data, error } = await client.rpc("create_company_with_owner", { company_name: cleanName });
          if (error?.code) {
            // Not created by this try. An earlier one with this name is still there.
            known.names.pop();
            throw error;
          }
          created = error
            ? await findCreated()
            : { id: String(data), name: cleanName, slug: "", created_at: new Date().toISOString(), logo_url: null };
          if (!created) throw new Error(NO_ANSWER);
        }
        const { id: companyId } = created;
        tries.current = null;
        // It exists, even if the list cannot be read now: out of it, it would be created again.
        const membership: CompanyMembership = { role: "owner", company: created };
        setCompanies((current) => [...(current ?? []).filter(({ company }) => company.id !== companyId), membership]);
        setLoading(true);
        setActiveCompanyId(companyId);
        localStorage.setItem(STORAGE_KEY, companyId);
        await refreshCompanies().catch(() => undefined);
        return companyId;
      },
      selectCompany(companyId) {
        setActiveCompanyId(companyId);
        localStorage.setItem(STORAGE_KEY, companyId);
      },
    }),
    [activeMembership, companies, loading, refreshCompanies, user?.id],
  );

  return <CompanyContext.Provider value={value}>{children}</CompanyContext.Provider>;
}

export function useCompany() {
  const context = useContext(CompanyContext);
  if (!context) throw new Error("useCompany deve ser usado dentro de CompanyProvider.");
  return context;
}
