// TSX · StatementBankNotice.tsx · the file is of a bank, and the account that is chosen seems to be of another place · React
import { Notice } from "./ui";
import type { Bank } from "../lib/banks";
import { otherAccountOf, type InvestmentChoice } from "../lib/investments";

type StatementBankNoticeProps = {
  /** Of the file, when it says it. */
  bank?: Bank;
  accountId: string;
  accounts: Array<InvestmentChoice & { active?: boolean }>;
  onChoose: (accountId: string) => void;
  disabled?: boolean;
};

export function StatementBankNotice({ bank, accountId, accounts, onChoose, disabled }: StatementBankNoticeProps) {
  const other = bank && otherAccountOf(bank, accountId, accounts);
  if (!other) return null;
  const { chosen, fits } = other;
  return (
    <Notice
      tone="warning"
      title={`Este extrato é ${bank.of}`}
      action={fits.length === 1 && <button type="button" className="ghost" onClick={() => onChoose(fits[0].id)} disabled={disabled}>Trocar de conta</button>}
    >
      {`A conta escolhida é “${chosen.name}”. `}
      {fits.length === 1
        ? `Se ele é da conta “${fits[0].name}”, troque antes de continuar.`
        : fits.length
          ? `Se não é dela, escolha acima a conta ${bank.of}.`
          : `Se a conta ${bank.of} ainda não está no Valora, crie-a em Contas e caixas antes de continuar.`}
    </Notice>
  );
}
