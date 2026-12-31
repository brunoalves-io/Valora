// JavaScript · the lines of a statement that put money in an investment of the bank or take it back, and where that is · Windows/Node · existing Vite
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const {runnerImport} = await import('vite');
const {investmentAccountOf, investmentsIn, mayBeCounted, movesInvestment, soundsInvested, startingAccount} = (await runnerImport(fileURLToPath(new URL('../src/lib/investments.ts', import.meta.url)), {configFile: false, logLevel: 'error'})).module;

let checks = 0;
const same = (...sides) => { assert.deepEqual(...sides); checks += 1; };
const out = description => ({type: 'expense', description}), back = description => ({type: 'income', description});

// 1. How the banks write it, each one in its way.
const put = ['Aplicação RDB', 'APLICACAO RDB', 'Aplica\uFFFD\uFFFDo RDB', 'APLICA??O CDB', 'Aplicação em CDB', 'APL APLIC AUT MAIS', 'APLICACAO CDB DI', 'Aplicação: "Cdb Porq Obj Banco Inter SA"', 'APLICACAO INVEST FACIL', 'APLIC.INVEST FACIL', 'APLICACAO CONTAMAX',
  'BB Rende Fácil', 'Rende Facil', 'BB-APLIC C.PRZ-APL.AUT', 'APLICAÇÃO RDC', 'DÉB. APLICAÇÃO FINANCEIRA', 'APLIC.FINANC.AVISO PREVIO', 'APLICACAO', 'Aplicação automática', 'APLICACAO POUPANCA', 'Aplicação em poupança', 'APLICACAO FUNDO RF 001234', 'APL FUNDO',
  'Dinheiro guardado', 'Dinheiro guardado Viagem de fim de ano', 'Dinheiro reservado Impostos do ano', 'Aplicação RDB • Nu Financeira', 'Investimento CDB', 'APLICACAO TESOURO DIRETO', 'APLICACAO RENDA FIXA',
  'Aplicacao Cdb', 'Dinheiro guardado Imposto', 'Dinheiro reservado IR 2027', 'Dinheiro reservado Cartão', 'Aplicação caixinha Seguro', 'Valor aplicado', 'Dinheiro guardado Reserva de caixa', 'Dinheiro guardado Impostos e taxas', 'Dinheiro guardado Lucros', 'Aplicação caixinha Impostos e taxas', 'BB Rende F?cil', 'Aplicação Poupan?a', 'Aplicação autom?tica', 'D?B. APLICAÇÃO RDC'];
for (const text of put) same([text, movesInvestment(out(text)), movesInvestment(back(text))], [text, true, /^(?:BB )?Rende/i.test(text)]);
const taken = ['Resgate RDB', 'RESGATE RDB', 'Resgate de CDB', 'RES APLIC AUT MAIS', 'RESGATE CDB', 'Resgate: "Cdb Porq Obj Banco Inter SA"', 'RESGATE INVEST FACIL', 'RESGATE INV FAC', 'RESGATE CONTAMAX', 'BB Rende Fácil', 'BX AUTOM POUPANCA', 'BAIXA AUTOMATICA APLICACOES', 'BX AUT APLICACAO',
  'RESG.APLIC.FIN.AVISO PREV', 'RESGATE RDC', 'CRÉD. RESGATE APLICAÇÃO', 'RESGATE', 'Resgate Automático', 'RESGATE POUPANCA', 'RESG FUNDO', 'Dinheiro resgatado', 'Dinheiro retirado Viagem de fim de ano',
  'Resg/vencto Cdb', 'RESGATE ANTECIPADO CDB', 'RESGATE VENCTO CDB', 'RESGATE VENCIMENTO RDB', 'RESGATE FINAL CDB', 'CREDITO VENCIMENTO CDB', 'LIQUIDACAO CDB', 'VENCIMENTO DE RDB', 'Resgate Caixinha Imposto', 'Dinheiro resgatado Imposto', 'Dinheiro resgatado Fluxo de caixa', 'Valor resgatado'];
for (const text of taken) same([text, movesInvestment(back(text)), movesInvestment(out(text))], [text, true, /^BB Rende/.test(text)]);

// 2. What it yields and costs, what else is redeemed, and what only has one of those words.
const other = ['Rendimentos', 'REND PAGO APLIC AUT MAIS', 'Rendimento RDB', 'REND.FACIL', 'REMUNERACAO APLICACAO AUTOMATICA', 'IR S/ RESGATE', 'IOF S/ RESGATE CDB', 'IRRF APLICACAO', 'JUROS POUPANCA', 'CREDITO JUROS POUPANCA', 'TARIFA APLICACAO', 'TAXA RESGATE FUNDO',
  'Resgate de empréstimo', 'RESGATE FGTS', 'Resgate de pontos', 'Resgate de cashback', 'RESGATE TITULO CAPITALIZACAO', 'ESTORNO APLICACAO', 'Devolução de aplicação', 'SALDO APLIC AUT MAIS', 'PIX ENVIADO APLICACAO', 'TED APLICACAO XP',
  'APLICATIVO UBER', 'APLICATIVOS LTDA', 'APLICACAO DE INSULFILM CARRO', 'APL COMERCIO LTDA', 'Aplicações Gráficas Silva', 'INVESTIMENTOS IMOBILIARIOS SOUZA', 'RESGATE SAO PAULO GUINCHOS', 'RESTAURANTE', 'RES APTO 12', 'LIVRARIA', 'POUPATEMPO', 'CDB PECAS', 'COMPRA CARTAO CDB', 'Dinheiro', 'FUNDO DE GARANTIA', 'CONTA DE LUZ', '',
  'Dinheiro reservado por disputa', 'Dinheiro reservado por contestação', 'Valor reservado para disputa', 'Valor investido Google Ads', 'Dinheiro investido em anúncios', 'APLICACAO RDC CONSTRUTORA', 'INVESTIMENTO RDC ENGENHARIA', 'Aplicação caixinha organizadora', 'Valor resgatado cliente', 'Dinheiro retirado do caixa',
  'LIQUIDACAO BOLETO', 'VENCIMENTO CONTRATO', 'LIQUIDACAO DE COBRANCA', 'RENDIMENTO VENCTO CDB', 'IOF RESGATE CAIXINHA', 'Estorno dinheiro guardado', 'Dinheiro guardado estorno', 'Dinheiro reservado em garantia'];
for (const text of other) same([text, movesInvestment(out(text)), movesInvestment(back(text))], [text, false, false]);

// 3. Where the money is: the account of the last time, or the only one with a name that says it.
const side = (transfer_id, type, account_id, paid_at, description, created_at = paid_at) => ({transfer_id, type, account_id, paid_at, description, created_at});
const moved = (id, from, to, day, text) => [side(id, 'expense', from, day, text), side(id, 'income', to, day, text)];
const known = investmentsIn([...moved('1', 'nu', 'old', '2026-10-01', 'Aplicação RDB'), ...moved('2', 'nu', 'rdb', '2026-11-01', 'Aplicação RDB'), ...moved('3', 'mais', 'itau', '2026-11-02', 'RES APLIC AUT MAIS'), ...moved('4', 'nu', 'cash', '2026-12-01', 'Saque'), side('5', 'expense', 'cash', '2026-12-02', 'Aplicação RDB')]);
same([...known].map(([account, moves]) => [account, moves.map(({to}) => to)]), [['nu', ['old', 'rdb']], ['itau', ['mais']]]);
// The opening balance may count what is of before the first of them, or what is the first of all in an account that did not start empty.
same([['rdb', '2026-10-31'], ['rdb', '2026-11-01'], ['old', '2026-09-30'], ['cash', '2026-10-01', 0], ['cash', '2026-10-01'], ['cash', '2026-10-01', '10.00']].map(([id, day, opening_balance]) => mayBeCounted(day, {id, name: id, opening_balance}, known)), [true, false, true, false, false, true]);
// A screen does not start with the account of the investments while there is another.
const starts = (...accounts) => startingAccount(accounts.map(([name, kind = 'checking']) => ({id: name, name, kind})))?.name;
same([starts(['Aplicação Banco', 'other'], ['Banco']), starts(['Aplicação', 'savings'], ['Loja']), starts(['Bradesco', 'savings'], ['Gaveta', 'cash']), starts(['Conta poupança', 'savings'], ['Dinheiro', 'cash']), starts(['Caixinha', 'cash'], ['Loja']), starts(['Aplicação Banco', 'other']), starts()], ['Banco', 'Loja', 'Bradesco', 'Conta poupança', 'Caixinha', 'Aplicação Banco', undefined]);
const accounts = (...names) => ['Banco', ...names].map(name => ({id: name, name}));
const where = (names, lines = [out('Aplicação RDB')], before = new Map(), of = 'Banco') => investmentAccountOf(of, accounts(...names), before, lines).account;
same([where([]), where(['Caixa', 'Itaú']), where(['Caixa', 'Aplicação']), where(['Investimentos', 'Caixa']), where(['RDB']), where(['Caixinha da reforma'])], ['', '', 'Aplicação', 'Investimentos', 'RDB', 'Caixinha da reforma']);
// The petty cash of a shop has the name of a box of the bank, and is not one.
same(['cash', 'wallet', 'other'].map(kind => investmentAccountOf('Banco', [{id: 'Banco', name: 'Banco'}, {id: 'Caixinha', name: 'Caixinha', kind}], new Map(), [out('Aplicação RDB')]).account), ['', '', 'Caixinha']);
same([where(['Aplicação', 'RDB']), where(['Poupança']), where(['Poupança'], [out('APLICACAO POUPANCA')]), where(['CDB']), where(['Aplicativo'])], ['', '', 'Poupança', '', '']);
// The name of another bank, or of another account of the company, says that it is of that one.
const ofBanks = ['Nubank', 'Itaú', 'Loja Centro'];
same([where([...ofBanks, 'Aplicação Nubank'], undefined, undefined, 'Itaú'), where([...ofBanks, 'Aplicação Nubank'], undefined, undefined, 'Nubank'), where([...ofBanks, 'Investimentos XP'], undefined, undefined, 'Nubank'), where([...ofBanks, 'Aplicação Loja Centro'], undefined, undefined, 'Nubank'), where([...ofBanks, 'Aplicação Loja Centro'], undefined, undefined, 'Loja Centro')], ['', 'Aplicação Nubank', '', '', 'Aplicação Loja Centro']);
// The one that another account already uses is not guessed, and one that was turned off is not offered.
const went = (account, ...moves) => new Map([[account, moves.map(([to, day, of = 'rdb', made = '2026-12-01']) => ({to, day, of, made}))]]);
same([where(['Aplicação'], undefined, went('Itaú', ['Aplicação', '2026-11-01'])), where(['Aplicação', 'RDB'], undefined, went('Banco', ['RDB', '2026-11-01'])), where(['Aplicação'], undefined, went('Banco', ['Desligada', '2026-11-01']))], ['', 'RDB', 'Aplicação']);
// The name of a product is only for the lines of it.
const cdb = out('APLICACAO CDB'), savings = out('APLICACAO POUPANCA');
same(investmentAccountOf('Banco', accounts('Poupança'), new Map(), [cdb, savings, cdb]), {account: '', of: ['', 'Poupança', ''], known: false});

// 4. Each product, and each box, where it was the last time. One line sent somewhere else does not speak for the others.
const many = [...Array(20)].map((_, day) => ['RDB', `2026-11-${String(day + 1).padStart(2, '0')}`]);
const both = went('Banco', ...many, ['Viagem', '2026-11-28', 'viagem']);
const names = accounts('RDB', 'Viagem', 'Nova');
same(investmentAccountOf('Banco', names, both, [out('Aplicação RDB'), out('MERCADO'), out('Dinheiro guardado Viagem'), back('Dinheiro resgatado Viagem'), back('Resgate RDB'), out('Dinheiro guardado Reforma')]), {account: 'RDB', of: ['RDB', '', 'Viagem', 'Viagem', 'RDB', 'RDB'], known: true});
same(investmentAccountOf('Banco', names, went('Banco', ...many.map(([to, day]) => [to, day, 'aplic aut mais'])), [back('Resgate CDB 0009')]), {account: 'RDB', of: ['RDB'], known: true});
same(investmentAccountOf('Banco', names, both, [back('Resgate RDB'), out('Dinheiro guardado Viagem')]), {account: 'RDB', of: ['RDB', 'Viagem'], known: true});
same([where(['RDB', 'Viagem'], undefined, went('Banco', ...many, ['Viagem', '2026-11-28'])), where(['RDB', 'Nova'], undefined, went('Banco', ...many, ['Nova', '2026-10-02', 'rdb', '2026-12-02'])), where(['RDB', 'Nova'], undefined, went('Banco', ['RDB', '2026-12-02'], ['Nova', '2026-12-02']))], ['RDB', 'Nova', '']);
// Read from the transfers as they are saved: with another number in the text, it is still the same product.
const read = investmentsIn([...moved('1', 'Banco', 'RDB', '2026-11-01', 'APLICACAO CDB 0001'), ...moved('2', 'Banco', 'Nova', '2026-11-02', 'APLICACAO POUPANCA')]);
same(investmentAccountOf('Banco', names, read, [out('APLICACAO CDB 0009'), back('RESGATE POUPANCA'), back('Resg/vencto Cdb')]).of, ['RDB', 'Nova', 'RDB']);

// 5. Some texts are the same both ways: the other transfers, or the names, say which account is of the bank.
const sweep = (id, from, to, day) => moved(id, from, to, day, 'BB Rende Fácil');
const wayOf = (sides, names = []) => [...investmentsIn(sides, names)].map(([account, moves]) => `${account} ${moves.map(({to}) => to)}`);
same([wayOf(sweep('1', 'aplic', 'bb', '2026-11-01')), wayOf(sweep('1', 'aplic', 'bb', '2026-11-01'), [{id: 'aplic', name: 'Aplicação BB', kind: 'other'}, {id: 'bb', name: 'Banco do Brasil', kind: 'checking'}])], [[], ['bb aplic']]);
same(wayOf([...sweep('1', 'aplic', 'bb', '2026-11-01'), ...moved('2', 'bb', 'aplic', '2026-11-02', 'Aplicação automática')]), ['bb aplic,aplic']);

// 6. Written by hand for that money, or for something else.
same(['Guardado para o 13º', 'Reserva de emergência', 'Aplicação RDB', 'Fornecedor Alfa', 'Aplicativo de entregas'].map(text => soundsInvested(out(text))), [true, true, true, false, false]);
console.log(JSON.stringify({checks, passed: true}));
