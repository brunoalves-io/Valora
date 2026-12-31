// JavaScript · the line of a statement that paid the bill of a card: how it is known, and which bill it was · Windows/Node · existing Vite
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const {runnerImport} = await import('vite');
const {cardBillsOf, matchCardCredits, matchCardPayments, mayPayCardBill, paysCardBill} = (await runnerImport(fileURLToPath(new URL('../src/lib/cardPayment.ts', import.meta.url)), {configFile: false, logLevel: 'error'})).module;

let checks = 0;
const same = (...sides) => { assert.deepEqual(...sides); checks += 1; };
const out = description => ({type: 'expense', description});

// 1. How the banks write it.
const says = ['Pagamento de fatura', 'PAGTO CARTAO CREDITO', 'GASTOS CARTAO DE CREDITO', 'Pagamento de Cartão de Crédito', 'PAG CARTAO', 'PGTO FAT CARTAO C6', 'Pagamento efetuado: "Fatura cartão Inter"',
  'DEB.CTA.FATURA', 'DÉB.AUT.FATURA CARTÃO', 'FATURA PAGA ITAU PERSONNALITE', 'DEBITO AUT. FAT.CARTAO MASTERCARD', 'PAGTO CART?O CR?DITO', 'Pagamento de Cart\uFFFDo de Cr\uFFFDdito', 'PAGAMENTO DE CARTÃ£O DE CRÃ©DITO',
  'PAGAMENTO FATURA CARTÃO DÉBITO AUTOMÁTICO', 'PAGTO ITAUCARD', 'Pagamento de fatura NUBANK 05/12', 'PAGTO FATURA VISA FINAL 1234', 'DEB CART CRED', 'Pagamento da fatura do cartão da Ana',
  'PAGTO FATURA PORTO SEGURO CARTAO VISA', 'PAGTO ELETRON COBRANCA PORTO SEGURO CARTOES', 'PAGTO FATURA CARTAO DEBITO CONTA', 'FATURA CARTAO DEBITO C/C', 'Pagamento fatura cartão • Débito', 'PAGTO CARTAO DE CREDITO DEBITO CONTA', 'Pagamento antecipado de fatura', 'PAGTO ANTECIPADO CARTAO CREDITO',
  'ANTECIPACAO PAGTO FATURA CARTAO', 'Pagamento da fatura PicPay Card', 'PAGAMENTO FATURA SANTANDER FREE', 'PAGTO FATURA C6 CARBON', 'INT FATURA PAGA ITAU', 'PAGAMENTO FATURA VENC 05/12/2026', 'PAGAMENTO FATURA 051226', 'PAGTO FATURA FINAL 1234', 'Pagamento de fatura • Porto Seguro',
  'PAGTO CARTAO CREDITO ANTECIPADO', 'PAGAMENTO CARTAO DE CREDITO - ANTECIPADO', 'Pagamento de fatura antecipado', 'PAGAMENTO FATURA NUBANK 1234', 'Pagamento de fatura **** 1234', 'PAGAMENTO FATURA 122026'];
for (const text of says) same([text, paysCardBill(out(text)), mayPayCardBill(out(text))], [text, true, true]);
// The bills of other things, what is bought with a card, and what a card costs.
const doesNot = ['PAGTO FATURA CLARO', 'Pagamento de fatura CEMIG', 'FATURA VIVO', 'COMPRA CARTAO DEB PADARIA', 'PAGAMENTO CARTAO DE DEBITO MERCADO', 'ANUIDADE CARTAO CREDITO', 'TARIFA CARTAO CREDITO', 'JUROS FATURA CARTAO', 'IOF CARTAO CREDITO',
  'SEGURO CARTAO', 'PAGTO CART 2 OFICIO', 'PAGTO CARTAO DE VISITA', 'PAGTO CARTAO ALIMENTACAO', 'RECARGA CARTAO TRANSPORTE', 'ANTECIPACAO FATURA CARTAO', 'Pagamento de boleto', 'PIX ENVIADO ANA', 'LIVRARIA',
  'SEGURO DO CARTAO', 'PAGTO SEG CARTAO CREDITO', 'DEB ANUID CARTAO CREDITO', 'DEB TAR CARTAO CREDITO', 'DEB JUROS CARTAO CREDITO', 'DEB ALUGUEL POS CARTAO CREDITO', 'PAGTO EMPRESTIMO CARTAO CREDITO',
  'DEB ANTECIPACAO CARTAO CREDITO', 'PAGTO CARTAO DEBITO CONTA', 'PIX ENVIADO FATURA 1023', 'PAGAMENTO FATURA 88123', 'PAGTO FATURA CLARO ITAU'];
for (const text of doesNot) same([text, paysCardBill(out(text))], [text, false]);
// The name of a card of the company says it too, and only for that company.
same(['Pagamento de fatura Azul', 'PAGTO FATURA CARREFOUR 88123', 'PAGTO FATURA CLARO'].map(text => [paysCardBill(out(text)), paysCardBill(out(text), [{name: 'Cartão Azul'}, {name: 'Carrefour Visa'}])]), [[false, true], [false, true], [false, false]]);
same(paysCardBill({type: 'income', description: 'Pagamento de fatura'}), false);
// Without saying it, only what may be a payment is compared with the bills.
same(['PAGTO ELETRON COBRANCA ITAU UNIBANCO', 'Pagamento de boleto', 'PIX ENVIADO ANA', 'PAGTO ELETRON COBRANCA PORTO SEGURO CARTOES', 'ANTECIPACAO FATURA CARTAO', 'PAGAMENTO FATURA 88123', 'TRANSF NUBANK', 'SISPAG NUBANK', 'NUBANK', 'BANCO CSF'].filter(text => !mayPayCardBill(out(text))), []);
same(['LIVRARIA', 'COMPRA CARTAO DEB PADARIA', 'ANTECIPACAO DE RECEBIVEIS', 'SEGURO CARTAO', 'PAGTO CARTAO DEBITO CONTA'].filter(text => mayPayCardBill(out(text))), []);

// 2. Which bill it was.
const cards = [{id: 'nu', name: 'Nubank', default_payment_account_id: 'bank'}, {id: 'blue', name: 'Azul', default_payment_account_id: null}];
const buy = (card, due_date, amount, paid = '', account_id = 'bank') => ({credit_card_id: card, due_date, amount, status: paid ? 'paid' : 'pending', paid_at: paid ? `${paid}T12:00:00Z` : null, account_id: paid ? account_id : null});
const line = (date, amount, description = 'Pagamento de fatura') => ({date, amount, description, type: 'expense'});
const match = (lines, entries, skip, company = cards) => matchCardPayments(lines, cardBillsOf(entries, company), company, 'bank', skip)
  .map(found => found && `${found.state} ${found.bill ? `${found.bill.cardId} ${found.bill.due_date.slice(5)} ${found.bill.amount}${found.bill.paidOn ? ` paid ${found.bill.paidOn.slice(5)}` : ''}` : '-'} (${found.offers.map(({cardId, due_date}) => `${cardId} ${due_date.slice(5)}`)})`);
const may = [buy('nu', '2026-05-05', '100.10'), buy('nu', '2026-05-05', '50.20')];

same(match([line('2026-05-05', 150.3)], may), ['open nu 05-05 150.3 (nu 05-05)']); // the cents of a sum
same(match([line('2026-05-04', 150.3), line('2026-05-04', 12, 'MERCADO')], may), ['open nu 05-05 150.3 (nu 05-05)', null]);
same(match([line('2026-05-05', 140)], may), ['ask nu 05-05 150.3 ()']);
same(match([line('2026-05-05', 150.3, 'PAGTO COBRANCA ITAU')], may), ['ask nu 05-05 150.3 (nu 05-05)']);
same(match([line('2026-05-05', 140, 'PAGTO COBRANCA ITAU'), line('2026-05-05', 150.3, 'LIVRARIA'), line('2026-05-20', 150.3, 'PIX ENVIADO')], may), [null, null, null]);
same(match([line('2026-05-05', 150.3)], []), ['ask - ()']);
same(match([line('2026-05-05', 150.3)], may, () => true), [null]);
// Paid in Cartões, on the day that the person pressed the button.
same(match([line('2026-05-05', 80)], [buy('nu', '2026-05-05', 80, '2026-05-30')]), ['paid nu 05-05 80 paid 05-30 ()']);
same(match([line('2026-05-05', 80)], [buy('nu', '2026-05-05', 80, '2026-05-05', 'cash')]), ['ask nu 05-05 80 paid 05-05 ()']);
same(match([line('2026-05-05', 85)], [buy('nu', '2026-05-05', 80, '2026-05-05')]), ['ask nu 05-05 80 paid 05-05 ()']);
same(match([line('2026-05-05', 80, 'PIX ENVIADO')], [buy('nu', '2026-05-05', 80, '2026-05-05')]), ['ask nu 05-05 80 paid 05-05 ()']);
// In two payments, the bank has each of them. In one, that was written down in two, it has the whole.
const twice = [buy('nu', '2026-05-05', 80, '2026-05-05'), buy('nu', '2026-05-05', 20, '2026-05-09')];
same(match([line('2026-05-05', 80), line('2026-05-09', 20)], twice), ['paid nu 05-05 80 paid 05-05 ()', 'paid nu 05-05 20 paid 05-09 ()']);
same(match([line('2026-05-05', 100)], twice), ['paid nu 05-05 100 paid 05-09 ()']);
same(match([line('2026-05-05', 100), line('2026-05-05', 80)], twice).map(one => one.split(' ')[0]), ['paid', 'ask']);
// The same amount every month: each payment has its own bill, and the one of a month is not the one of another.
const monthly = [buy('nu', '2026-04-05', 55.9, '2026-04-05'), buy('nu', '2026-05-05', 55.9), buy('nu', '2026-06-05', 55.9)];
same(match([line('2026-04-05', 55.9), line('2026-05-04', 55.9), line('2026-06-08', 55.9)], monthly), ['paid nu 04-05 55.9 paid 04-05 (nu 05-05)', 'open nu 05-05 55.9 (nu 05-05)', 'open nu 06-05 55.9 (nu 06-05,nu 05-05)']);
same(match([line('2026-05-04', 55.9)], monthly.slice(0, 1)), ['ask - ()']);
same(match([line('2026-04-20', 55.9)], monthly), ['ask - (nu 05-05)']);
// Two cards with the same amount on the same day, or two payments for one bill: the person decides.
same(match([line('2026-05-05', 30)], [buy('nu', '2026-05-05', 30), buy('blue', '2026-05-06', 30)]), ['ask nu 05-05 30 (nu 05-05,blue 05-06)']);
same(match([line('2026-05-05', 30), line('2026-05-06', 30)], [buy('nu', '2026-05-05', 30), buy('blue', '2026-05-06', 30)]).map(one => one.split(' ')[0]), ['open', 'open']);
same(match([line('2026-05-05', 30), line('2026-05-05', 30)], [buy('nu', '2026-05-05', 30)]).map(one => one.split(' ')[0]), ['open', 'ask']);
// One that says it comes before one that does not.
same(match([line('2026-05-05', 30, 'PIX ENVIADO'), line('2026-05-05', 30)], [buy('nu', '2026-05-05', 30)]).map(one => one?.split(' ')[0]), ['ask', 'open']);
// The same amount again, and a payment that was late. What is there already is not paid with another bill, and the bill
// that is late comes before the next one.
same(match([line('2026-04-23', 55.9)], [buy('nu', '2026-04-05', 55.9, '2026-04-23'), buy('nu', '2026-05-05', 55.9)]), ['ask nu 04-05 55.9 paid 04-23 (nu 05-05)']);
same(match([line('2026-05-10', 100)], [buy('nu', '2026-05-05', 100, '2026-05-10'), buy('blue', '2026-05-10', 100)]), ['ask nu 05-05 100 paid 05-10 (blue 05-10)']);
same(match([line('2026-04-21', 55.9)], [buy('nu', '2026-04-05', 55.9), buy('nu', '2026-05-05', 55.9)]), ['ask nu 04-05 55.9 (nu 05-05,nu 04-05)']);
same(match([line('2026-05-06', 100)], [buy('nu', '2026-05-05', 100, '2026-04-29'), buy('blue', '2026-05-12', 100)]), ['ask nu 05-05 100 paid 04-29 (blue 05-12)']);
same(match([line('2026-05-04', 55.9)], [buy('nu', '2026-04-05', 55.9, '2026-04-28'), buy('nu', '2026-05-05', 40)]), ['ask nu 04-05 55.9 paid 04-28 ()']);
same(match([line('2026-04-28', 55.9)], [buy('nu', '2026-04-05', 55.9, '2026-04-28')]), ['paid nu 04-05 55.9 paid 04-28 ()']);
same(match([line('2026-04-22', 100)], [buy('nu', '2026-04-05', 100), buy('nu', '2026-05-05', 120)]), ['ask nu 04-05 100 (nu 04-05)']);
// The name of the card in the line, when it has one.
const named = 'Pagamento de fatura NUBANK';
same(match([line('2026-05-05', 30, named)], [buy('nu', '2026-05-10', 30), buy('blue', '2026-05-06', 30)]), ['open nu 05-10 30 (blue 05-06,nu 05-10)']);
same(match([line('2026-05-05', 30, named)], [buy('nu', '2026-05-05', 40), buy('blue', '2026-05-06', 30)]), ['ask blue 05-06 30 (blue 05-06)']);
same(match([line('2026-05-05', 30, named), line('2026-05-08', 30)], [buy('blue', '2026-05-06', 30)]), ['ask - (blue 05-06)', 'open blue 05-06 30 (blue 05-06)']);
// The one that is named is the one to speak of, with a digit in its name or not, and "pago" is not the name of a card.
same(match([line('2026-05-05', 310, named)], [buy('nu', '2026-05-10', 300), buy('blue', '2026-05-05', 500)]), ['ask nu 05-10 300 ()']);
same(match([line('2026-05-05', 310, named)], [buy('blue', '2026-05-05', 500)]), ['ask - ()']);
same(match([line('2026-05-05', 310, 'Pagamento de fatura Azul')], [buy('blue', '2026-05-05', 300)]), ['ask blue 05-05 300 ()']);
const others = [{id: 'nu', name: 'C6 Bank', default_payment_account_id: null}, {id: 'blue', name: 'Mercado Pago', default_payment_account_id: null}];
same(match([line('2026-05-05', 100, 'PGTO FAT CARTAO C6')], [buy('nu', '2026-05-10', 100), buy('blue', '2026-05-05', 100)], undefined, others), ['open nu 05-10 100 (blue 05-05,nu 05-10)']);
same(match([line('2026-05-05', 100, 'Boleto pago • Fatura do cartão')], [buy('nu', '2026-05-05', 100)], undefined, others), ['open nu 05-05 100 (nu 05-05)']);
// Much before its day, it may be the one of the month before.
same(match([line('2026-05-04', 55.9)], [buy('nu', '2026-04-20', 55.9, '2026-04-20'), buy('nu', '2026-05-20', 55.9)]), ['ask nu 04-20 55.9 paid 04-20 (nu 05-20)']);
// The bank and the bill may differ by some cents, for more and for less. One of the exact amount comes first.
same(match([line('2026-05-05', 150.33)], may), ['open nu 05-05 150.3 (nu 05-05)']);
same(match([line('2026-05-05', 150.2)], may), ['open nu 05-05 150.3 (nu 05-05)']);
same(match([line('2026-05-05', 150.41)], may), ['ask nu 05-05 150.3 ()']);
same(match([line('2026-05-05', 150.33, 'PAGTO COBRANCA ITAU')], may), ['ask nu 05-05 150.3 (nu 05-05)']);
same(match([line('2026-05-05', 80.02)], [buy('nu', '2026-05-05', 80, '2026-05-05')]), ['paid nu 05-05 80 paid 05-05 ()']);
same(match([line('2026-05-05', 30.02), line('2026-05-06', 30)], [buy('nu', '2026-05-05', 30)]).map(one => one.split(' ')[0]), ['ask', 'open']);
same(match([line('2026-05-05', 30)], [buy('nu', '2026-05-07', 30), buy('blue', '2026-05-05', 30.02)]), ['open nu 05-07 30 (nu 05-07,blue 05-05)']);

// Paid in parts: the lines in a row that add up to it.
const together = (lines, entries, skip) => matchCardPayments(lines, cardBillsOf(entries, cards), cards, 'bank', skip).map(one => one && `${one.state}${one.together ? ` ${one.together}` : ''}`);
const whole = [buy('nu', '2026-05-12', 400), buy('nu', '2026-05-12', 100.5)];
same(together([line('2026-05-05', 1.5), line('2026-05-07', 499.02)], whole), ['open 0,1', 'open 0,1']);
same(match([line('2026-05-05', 1.5), line('2026-05-07', 499.02)], whole), Array(2).fill('open nu 05-12 500.5 (nu 05-12)'));
same(together([line('2026-05-07', 499), line('2026-05-06', 12, 'MERCADO'), line('2026-05-05', 1.5)], whole), ['open 2,0', null, 'open 2,0']); // the newest first, and another one between them
same(together([line('2026-04-20', 100), line('2026-04-30', 200), line('2026-05-12', 200.5)], whole), ['open 0,1,2', 'open 0,1,2', 'open 0,1,2']);
same(together([line('2026-05-05', 1.5), line('2026-05-07', 499), line('2026-05-29', 300), line('2026-05-30', 700)], whole), ['open 0,1', 'open 0,1', 'ask', 'ask']); // the ones of the next bill
same(together([line('2026-05-05', 1.5), line('2026-05-07', 498)], whole), ['ask', 'ask']);
same(together([line('2026-05-05', 1.5), line('2026-05-07', 499, 'PIX ENVIADO')], whole), ['ask', null]); // it does not say what it paid
same(together([line('2026-05-05', 1.5, 'Pagamento de fatura Azul'), line('2026-05-07', 499)], whole), ['ask', 'ask']); // of another card
same(together([line('2026-05-05', 1.5), line('2026-05-07', 499)], whole, index => index === 0), [null, 'ask']); // written down before
same(together([line('2026-04-05', 1.5), line('2026-05-07', 499)], whole), ['ask', 'ask']); // too long before
same(together([line('2026-05-05', 250.25), line('2026-05-06', 250.25), line('2026-05-07', 250.25)], whole), ['ask', 'ask', 'ask']); // which two of them?
same(together([line('2026-05-05', 1.5), line('2026-05-07', 499)], [...whole, buy('blue', '2026-05-10', 500.5)]), ['ask', 'ask']); // which of the bills?
same(together([line('2026-05-05', 500.5), line('2026-05-06', 1.5), line('2026-05-07', 499)], whole), ['open', 'ask', 'ask']); // one line is enough
// Half of each month is not all of the second one, and the bill that has the amount of a part, or is late, may be the one.
same(together([line('2026-06-20', 50), line('2026-07-20', 50)], [buy('nu', '2026-06-20', 100), buy('nu', '2026-07-20', 100)]), ['ask', 'ask']);
same(together([line('2026-06-20', 50), line('2026-07-20', 50)], [buy('nu', '2026-07-20', 100)]), ['ask', 'ask']);
same(match([line('2026-11-05', 300), line('2026-11-10', 200)], [buy('nu', '2026-10-10', 300), buy('nu', '2026-11-10', 500)]), ['ask nu 11-10 500 (nu 11-10,nu 10-10)', 'ask nu 11-10 500 (nu 11-10)']);
same(together([line('2026-11-01', 300), line('2026-11-02', 200)], [buy('nu', '2026-10-10', 500), buy('nu', '2026-11-10', 500)]), ['ask 0,1', 'ask 0,1']);
same(together([line('2026-10-20', 300), line('2026-10-21', 200)], [buy('nu', '2026-10-10', 500, '2026-10-10'), buy('nu', '2026-11-10', 500)]), ['ask 0,1', 'ask 0,1']);
// A Pix of the same amount does not take the bill from them, nor lets them pay the one of another card.
const pix = line('2026-11-09', 500, 'PIX ENVIADO FORNECEDOR'), parts = [line('2026-11-09', 300), line('2026-11-10', 200)];
same(together([...parts, pix], [buy('nu', '2026-11-10', 500)]).slice(0, 2), ['open 0,1', 'open 0,1']);
same(together([...parts, pix], [buy('nu', '2026-11-10', 500), buy('blue', '2026-11-14', 500)]).slice(0, 2), ['ask', 'ask']);
// With other cents, a Pix is not of the bill that a line of its amount paid.
same(match([line('2026-11-08', 99.9), line('2026-11-05', 100, 'PIX ENVIADO ANA')], [buy('nu', '2026-11-08', 99.9)]), ['open nu 11-08 99.9 (nu 11-08)', null]);
// Paid in Cartões at once, or here before: they are there already.
same(together([line('2026-05-05', 1.5), line('2026-05-07', 499)], whole.map(one => ({...one, status: 'paid', paid_at: '2026-05-20T12:00:00Z', account_id: 'bank'}))), ['paid 0,1', 'paid 0,1']);
same(together([line('2026-05-05', 1.5), line('2026-05-07', 499)], whole.map(one => ({...one, status: 'paid', paid_at: '2026-05-07T12:00:00Z', account_id: 'cash'}))), ['ask', 'ask']);

// What was paid with the limit of a card: the money comes in and goes out.
const added = 'Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito', moves = (...all) => all.map(([type, description, amount = 170, date = '2026-05-05']) => ({type, description, amount, date}));
const credits = (...all) => matchCardCredits(moves(...all)).map(one => one && `${one.side} ${one.other}`);
same(credits(['income', added], ['expense', 'Transferência enviada pelo Pix - Ana Exemplo']), ['added 1', 'spent 0']);
same(credits(['expense', 'Pagamento de boleto efetuado - Luz'], ['income', 'PIX NO CREDITO']), ['spent 1', 'added 0']);
same(credits(['expense', 'PIX ENVIADO ANA'], ['expense', 'MERCADO'], ['income', added], ['expense', 'PIX ENVIADO RUI']), [null, null, 'added 3', 'spent 2']); // the one beside it
same(credits(['income', added], ['income', added], ['expense', 'PIX ANA'], ['expense', 'PIX RUI']), ['added 2', 'added 3', 'spent 0', 'spent 1']);
same(credits(['income', added], ['expense', 'PIX ANA', 171], ['expense', 'PIX ANA', 170, '2026-05-06'], ['expense', 'COMPRA NO DEBITO'], ['expense', 'Pagamento de fatura']), ['added null', null, null, null, null]);
same(['Venda cartão de crédito', 'RECEBIMENTO CARTAO DE CREDITO', 'Pix recebido - Ana', 'CREDITO DE PIX', 'Estorno Pix no crédito', 'Pagamento no crédito', 'Valor adicionado por Pix', 'ANTECIPACAO CARTAO CREDITO', 'PIX RECEBIDO NO CREDITO'].filter(text => matchCardCredits(moves(['income', text]))[0]), []);
same(matchCardCredits(moves(['income', added], ['expense', 'PIX ANA']), index => index === 1), [{side: 'added', other: 1}, null]);
same(matchCardCredits(moves(['income', added], ['expense', 'PIX ANA']), index => index === 0), [null, {side: 'spent', other: 0}]);
same(matchCardCredits(moves(['income', added], ['expense', 'PIX ANA'], ['income', added], ['expense', 'PIX RUI']), index => index < 2), [null, null, {side: 'added', other: 3}, {side: 'spent', other: 2}]);
same(credits(['expense', 'PIX RUI'], ['income', added], ['expense', 'PIX ANA']), [null, 'added 2', 'spent 1']); // as far from both, it goes out after it came in
same(credits(['income', added], ['expense', 'Pagamento de boleto efetuado - Loja'], ['expense', 'PIX ANA']), ['added 2', null, 'spent 0']); // it says that it is of a Pix

// Of a card that was deleted, or cancelled, there is no bill.
same([cardBillsOf([buy('gone', '2026-05-05', 1), {...buy('nu', '2026-05-05', 1), status: 'cancelled'}], cards)], [[]]);

// 3. Many companies, with bills paid in the app or not, and the amounts of some months equal. No line may take the bill of another.
let seed = 7;
const random = max => {
  seed = (seed + 0x6d2b79f5) | 0;
  let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * max);
};
const day = (month, number) => new Date(Date.UTC(2026, month, number)).toISOString().slice(0, 10);
const counts = {paid: 0, open: 0, ask: 0, inParts: 0};
for (let round = 0; round < 3000; round += 1) {
  const entries = [], lines = [], truth = [];
  for (const card of ['nu', 'blue'].slice(0, 1 + random(2))) {
    const due = card === 'nu' ? 5 : 20, fixed = 40 + random(3);
    for (let month = 2; month < 6; month += 1) {
      const items = random(3) ? [10 + random(90) + random(100) / 100, 5 + random(50)] : [fixed];
      const [dueDay, paidDay] = [day(month, due), day(month, due - random(5) + random(3))];
      const inApp = random(2) === 1 ? day(month, due + random(12)) : '';
      entries.push(...items.map(amount => buy(card, dueDay, amount, inApp)));
      if (random(6)) {
        // Sometimes with other cents, and sometimes in two payments.
        const total = Math.round(items.reduce((sum, amount) => sum + amount, 0) * 100) + [0, 0, 0, 2, -3][random(5)], before = random(5) ? 0 : 1 + random(total - 1);
        for (const [amount, on] of before ? [[before, day(month, due - 7)], [total - before, paidDay]] : [[total, paidDay]]) { lines.push(line(on, amount / 100)); truth.push(`${card} ${dueDay} ${Boolean(inApp)}`); }
      }
    }
  }
  matchCardPayments(lines, cardBillsOf(entries, cards), cards, 'bank').forEach(({state, bill, together}, index) => {
    counts[state] += 1;
    if (together && state !== 'ask') counts.inParts += 1;
    // Of two that are both paid, either one says the same: the line is already there.
    if (state === 'paid') assert.match(truth[index], /true$/, `round ${round}`);
    if (state === 'open') assert.equal(`${bill.cardId} ${bill.due_date} false`, truth[index], `round ${round}`);
  });
}
// It is of no use when it asks about everything.
assert.ok(counts.ask / (counts.paid + counts.open + counts.ask) < 0.02, JSON.stringify(counts));
console.log(JSON.stringify({checks, simulated: 3000, ...counts, passed: true}));
