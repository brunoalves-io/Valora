// TSX · AppUpdateGate.tsx · update notice around the signed-in app · React/Tauri
import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dialog, Notice } from "./ui";

type UpdateCheckResult = {
  enabled: boolean;
  currentVersion: string;
  available: boolean;
  version: string | null;
};

export function AppUpdateGate({ children }: { children: ReactNode }) {
  const [update, setUpdate] = useState<UpdateCheckResult | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    const timer = window.setTimeout(() => {
      void invoke<UpdateCheckResult>("check_for_update")
        .then((result) => {
          if (active && result.enabled && result.available) {
            setUpdate(result);
          }
        })
        .catch(() => {
          // Update checks must never block normal use of Valora.
        });
    }, 2200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  async function install() {
    if (installing) return;

    setInstalling(true);
    setError("");

    try {
      await invoke("install_update");
    } catch (installError) {
      setError(
        installError instanceof Error
          ? installError.message
          : String(installError || "Não foi possível instalar a atualização."),
      );
      setInstalling(false);
    }
  }

  return (
    <>
      {children}

      <Dialog
        open={Boolean(update)}
        size="sm"
        title="Nova versão disponível"
        description={
          update?.version
            ? `A versão ${update.version} está pronta para instalar.`
            : "Uma nova versão do Valora está pronta para instalar."
        }
        busy={installing}
        closeOnBackdrop={false}
        onClose={() => setUpdate(null)}
        actions={
          <>
            <button type="button" className="ghost" onClick={() => setUpdate(null)} disabled={installing}>
              Agora não
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void install()}
              disabled={installing}
              aria-busy={installing || undefined}
            >
              {installing ? "Preparando atualização..." : "Atualizar Valora"}
            </button>
          </>
        }
      >
        <p className="dialog-text">
          Você está na versão {update?.currentVersion}. A atualização é baixada e verificada antes da
          instalação. Seus dados não mudam.
        </p>
        {error && <Notice tone="error" title="Não foi possível atualizar">{error}</Notice>}
      </Dialog>
    </>
  );
}
