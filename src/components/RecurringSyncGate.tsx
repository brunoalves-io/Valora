// TSX · RecurringSyncGate.tsx · brings recurring entries up to date, and says when it could not · React
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { localDateIn } from "../lib/dates";
import { supabase } from "../lib/supabase";
import { describeError, LoadingState, Notice } from "./ui";

const RecurringSyncContext = createContext({ sync: async () => false, synced: 0 });

/**
 * Creates the entries of the next 90 days, and answers whether it could. A recurrence the database refuses becomes
 * an alert; a failure shows above the screen.
 */
export function useRecurringSync() {
  return useContext(RecurringSyncContext).sync;
}

/** For the screens that show those entries: reads them again when they were created after the screen opened. */
export function useAfterRecurringSync(read: () => void) {
  const { synced } = useContext(RecurringSyncContext);
  const seen = useRef(synced);

  useEffect(() => {
    if (seen.current === synced) return;
    seen.current = synced;
    read();
  }, [synced]);
}

export function RecurringSyncGate({ onSynced, children }: { onSynced: () => void; children: ReactNode }) {
  const { activeCompany, activeRole } = useCompany();
  const companyId = activeCompany?.id;
  const [opening, setOpening] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState(0);
  const [error, setError] = useState("");

  // An older update that answers after a newer one is dropped: the newer one speaks for both.
  const latestSync = useRef(0);

  const sync = useCallback(async () => {
    const current = ++latestSync.current;
    let updated = false;

    // The database only takes entries from who can edit.
    if (supabase && companyId && activeRole !== "viewer") {
      setSyncing(true);
      const { error: rpcError } = await supabase.rpc("materialize_recurring_transactions", {
        p_company_id: companyId,
        p_through_date: localDateIn(90),
      });
      if (current !== latestSync.current) return true;

      updated = !rpcError;
      if (updated) setSynced((count) => count + 1);
      setError(
        rpcError
          ? describeError(rpcError.message, "O servidor não respondeu como esperado. Tente de novo em instantes.")
          : "",
      );
      setSyncing(false);
      onSynced();
    }

    setOpening(false);
    return updated;
  }, [companyId, activeRole, onSynced]);

  useEffect(() => {
    setOpening(true);
    setError("");
    void sync();
  }, [sync]);

  // Its button is not `disabled` meanwhile: that would take the keyboard away from it, and it may be needed again.
  function retry() {
    if (!syncing) void sync();
  }

  const context = useMemo(() => ({ sync, synced }), [sync, synced]);

  if (opening) {
    return <LoadingState label="Atualizando previsões recorrentes" shape="page" />;
  }

  return (
    <RecurringSyncContext.Provider value={context}>
      {error && (
        <Notice
          tone="warning"
          title="As recorrências não foram atualizadas"
          action={
            <button
              type="button"
              className="ghost"
              onClick={retry}
              aria-disabled={syncing || undefined}
              aria-busy={syncing || undefined}
            >
              {syncing ? "Atualizando..." : "Tentar novamente"}
            </button>
          }
        >
          {error}
        </Notice>
      )}
      {children}
    </RecurringSyncContext.Provider>
  );
}
