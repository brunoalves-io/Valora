// TypeScript · ui/text.ts · wording helpers for the interface · no business rules here

/** `plural(1, "meta", "metas")` → "1 meta"; replaces the "(s)" shortcut. */
export function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`;
}

/** What is said of the lines of a bank statement that are not in the list. */
export function leftOutOfStatement({ balances, upcoming, skipped }: { balances: number; upcoming: number; skipped: number }) {
  return [
    balances > 0 &&
      `${plural(balances, "linha de saldo ficou", "linhas de saldo ficaram")} de fora: ${balances === 1 ? "não é um movimento" : "não são movimentos"}.`,
    upcoming > 0 &&
      `${plural(upcoming, "lançamento futuro ficou", "lançamentos futuros ficaram")} de fora: ${upcoming === 1 ? "ainda não aconteceu" : "ainda não aconteceram"}.`,
    skipped > 0 && `${plural(skipped, "linha não foi lida", "linhas não foram lidas")}, por falta de dados válidos.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** For the lines of a statement that do not say it, as the ones of a list of what was received. */
export function sidelessStatement(count: number) {
  return `${plural(count, "linha deste arquivo não diz", "linhas deste arquivo não dizem")} se o dinheiro entrou ou saiu. ${count === 1 ? "Ela aparece" : "Elas aparecem"} como entrada.`;
}

/** For when only the reading that comes after a change fails: "try again" would make it twice. */
export const SAVED_UNREAD =
  "A mudança foi salva, mas não foi possível atualizar a lista. Verifique sua internet e abra esta tela de novo para conferir.";

/** For when the record was deleted while it was open in the form: nothing is saved, and what was typed stays there. */
export const RECORD_GONE = "Este cadastro não existe mais. Ele pode ter sido excluído por outra pessoa.";

/** For when the record is still there as it was, and the database no longer lets this person change it. */
export const NO_ACCESS =
  "Nada foi salvo: seu acesso a esta empresa mudou e não permite mais esta alteração. Fale com quem administra a empresa.";

/** For when an entry that is a part of a bill would get another amount, or be open by itself. */
export const PART_OF_BILL = "Este lançamento é parte de uma conta. Para mudar o valor ou voltar para Pendente, use “Desfazer baixa” na lista.";

/** From the functions that save what the AI prepared, by what they call what they refuse. They only take what is active. */
const REFUSED: Record<string, string> = {
  account: "A conta usada aqui está inativa ou foi excluída. Use outra ou reative o cadastro.",
  category: "A categoria usada aqui está inativa, foi excluída ou não aceita este tipo. Use outra ou reative o cadastro.",
  "cost center": "O centro de custo usado aqui está inativo ou foi excluído. Use outro ou reative o cadastro.",
  partner: "O cliente ou fornecedor usado aqui está inativo, foi excluído ou mudou de relação. Use outro ou reative o cadastro.",
  tag: "Uma tag usada aqui foi excluída. Tire essa tag para continuar.",
};

/** Technical messages that say nothing to the person using the app, in plain words. `unknown` stands for the others. */
export function describeError(message: string, unknown = message) {
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed|failed to send a request|script_load_failed/i.test(message)) {
    return "Não foi possível falar com o servidor. Verifique sua internet e tente de novo.";
  }
  if (/jwt expired|invalid jwt|session.*expired/i.test(message)) {
    return "Sua sessão expirou. Saia e entre novamente para continuar.";
  }
  if (/statement timeout/i.test(message)) {
    return "O servidor demorou demais para responder. Tente de novo em instantes.";
  }
  if (/^(not authorized|insufficient permission)$|row-level security/i.test(message)) {
    return "Seu acesso a esta empresa não permite esta ação. Fale com quem administra a empresa.";
  }
  if (/already a member of the company/i.test(message)) {
    return "Esta pessoa já faz parte da empresa. Para mudar o acesso dela, altere o papel na lista de membros.";
  }
  if (/^only the owner can manage administrator invitations$/i.test(message)) {
    return "Esta pessoa foi convidada como Administrador, e só o Líder pode mudar ou cancelar esse convite.";
  }
  if (/^only the owner can (invite|manage|remove) administrators$/i.test(message)) {
    return "Só o Líder pode convidar, mudar ou remover um Administrador.";
  }
  if (/^invitation was already accepted$/i.test(message)) {
    return "Este convite já foi aceito, e a pessoa está na equipe. Para tirar o acesso dela, use Remover na lista de membros.";
  }
  if (/^invitation not found$/i.test(message)) return "Este convite não existe mais.";
  if (/^member not found$/i.test(message)) return "Esta pessoa não está mais na equipe.";
  if (/^invalid email address$/i.test(message)) return "Confira o e-mail. Ele precisa estar completo, como nome@empresa.com.br.";
  // From the database, when an entry or a recurrence no longer matches a register that it uses.
  if (/(partner|customer) must belong/i.test(message)) {
    return "Um cliente ou fornecedor usado aqui mudou de relação ou foi excluído. Veja o nome no lançamento, na recorrência ou na proposta e, em Clientes ou em Fornecedores, mude a relação para “Cliente e fornecedor”. Se ele foi excluído, escolha outro.";
  }
  if (/category must belong.*match/i.test(message)) {
    return "A categoria foi excluída ou mudou de tipo e não aceita este lançamento. Escolha outra.";
  }
  const refused = /^invalid (?:recurrence |business )?(account|category|cost center|partner|tag)$/i.exec(message);
  if (refused) return REFUSED[refused[1].toLowerCase()];
  if (/ai action is no longer available/i.test(message)) {
    return "Esta proposta já tinha sido cancelada ou recusada. Se ainda precisar dela, peça outra.";
  }
  // From the bank reconciliation, when what it was sent is no longer as the screen shows it.
  if (/category is invalid for this transaction/i.test(message)) return REFUSED.category;
  if (/^(transaction (is already reconciled|not found|must belong to the selected|type does|amount does)|only paid transactions)/i.test(message)) {
    return "O lançamento escolhido mudou, foi excluído ou já foi conciliado. Confira a linha e tente de novo.";
  }
  if (/^invalid settlement date$/i.test(message)) return "A baixa não pode ter uma data que ainda não chegou.";
  if (/^amount of a part cannot change$/i.test(message)) return PART_OF_BILL;
  // From the transfers between accounts.
  if (/^transfer is reconciled$/i.test(message)) return "O extrato do banco já confirmou esta transferência: o valor, a data e a conta confirmada não podem mudar.";
  if (/^transfer changed$/i.test(message)) return "Um dos lançamentos mudou em outro lugar, e nada foi feito agora. Confira como ele está e tente de novo.";
  if (/^transfer not found$/i.test(message)) return "A transferência ou um dos lançamentos não existe mais. Pode ter sido excluído por outra pessoa.";
  if (/^a transfer needs two accounts$/i.test(message)) return "A transferência precisa de duas contas diferentes.";
  if (/^invalid transfer date$/i.test(message)) return "A transferência não pode ter uma data que ainda não chegou.";
  if (/^invalid transfer amount$/i.test(message)) return "Informe um valor válido, com até dois centavos depois da vírgula.";
  if (/^entry cannot be part of a transfer$/i.test(message)) {
    return "Este lançamento não pode fazer parte de uma transferência: ele mudou, já é de outra ou veio de uma conta, cartão, recorrência, parcelamento ou proposta.";
  }
  if (/^statement line is already reconciled$/i.test(message)) return "Esta linha já tinha sido conciliada. Confira a lista, que foi lida de novo.";
  if (/recurring rule must belong/i.test(message)) {
    return "Um lançamento criado por uma recorrência precisa ter o mesmo tipo dela: receita ou despesa. Acerte o tipo em Recorrências ou em Lançamentos, ou exclua o lançamento.";
  }
  return unknown;
}
