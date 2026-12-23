
// TSX · RecurringSyncGate.tsx · brings recurring entries up to date before the screens open · React
import { useEffect, useState, type ReactNode } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { localDateIn } from "../lib/dates";
import { supabase } from "../lib/supabase";
import { LoadingState } from "./ui";

export function RecurringSyncGate({ children }: { children: ReactNode }) {
  const { activeCompany } = useCompany();
  const [syncing, setSyncing] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function sync() {
      if (!supabase || !activeCompany) {
        if (!cancelled) setSyncing(false);
        return;
      }

      setSyncing(true);
      await supabase.rpc("materialize_recurring_transactions", {
        p_company_id: activeCompany.id,
        p_through_date: localDateIn(90),
      });

      if (!cancelled) setSyncing(false);
    }

    void sync();

    return () => {
      cancelled = true;
    };
  }, [activeCompany?.id]);

  if (syncing) {
    return <LoadingState label="Atualizando previsões recorrentes" shape="page" />;
  }

  return <>{children}</>;
}
