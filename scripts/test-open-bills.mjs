// JavaScript · which open bill a line of the statement may have paid · Windows/Node · existing TypeScript compiler
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
const source = await fs.readFile(new URL('../src/lib/reconciliationAutomation.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace(/^import .*statementImport.*$/m, 'const readAsSaved = text => text;');
const { openBillsFor, otherAmountBills, paidForOtherAmount, suggestBills } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

const line = (description, extra) => ({ id: 'line', date: '2026-12-10', description, amount: 100, type: 'expense', ...extra });
const bill = (id, due_date, extra) => ({ id, description: 'Aluguel', type: 'expense', amount: '100.00', due_date, account_id: null, ...extra });
/** The bills that are offered, the ones to look at with a star, and the one that is suggested. */
const read = (row, ...bills) => {
  const offered = openBillsFor(row, bills, ({ partner = '' }) => partner);
  return [offered.map(({ transaction, likely }) => transaction.id + (likely ? '*' : '')).join(' '), suggestBills([offered], 'here')[0]];
};
const cases = [
  ['the same day, in other words', [line('PIX ENVIADO'), bill('a', '2026-12-10')], ['a*', 'a']],
  ['two of the same day', [line('PIX ENVIADO'), bill('a', '2026-12-10'), bill('b', '2026-12-10', { description: 'Internet' })], ['a* b*', null]],
  ['two of the same day, one with the same words', [line('INTERNET'), bill('a', '2026-12-10'), bill('b', '2026-12-10', { description: 'Internet' })], ['b* a*', 'b']],
  ['every month, the one of this month', [line('PAGTO ALUGUEL'), bill('nov', '2026-11-10'), bill('dec', '2026-12-10'), bill('jan', '2027-01-10')], ['dec* nov* jan*', 'dec']],
  ['due on a Saturday and paid on Monday', [line('ALUGUEL'), bill('a', '2026-12-08')], ['a*', 'a']],
  ['a few days late, in other words', [line('PIX ENVIADO'), bill('a', '2026-12-05')], ['a*', null]],
  ['a month late, with a word in common', [line('PAGTO ALUGUEL'), bill('a', '2026-11-10')], ['a*', null]],
  ['a month late, with nothing in common', [line('PIX ENVIADO'), bill('a', '2026-11-10')], ['a', null]],
  ['a month late, from its supplier', [line('PIX ENVIADO JOAO PEREIRA'), bill('a', '2026-11-10', { description: 'Reforma', partner: 'João Pereira' })], ['a*', null]],
  ['a month late, with half of the name of its supplier', [line('PIX ENVIADO JOAO SILVA'), bill('a', '2026-11-10', { description: 'Reforma', partner: 'João Pereira' })], ['a', null]],
  ['the same day of one customer, and late from the one that is named', [line('PIX JOAO ALMEIDA'), bill('a', '2026-12-10', { description: 'Mensalidade', partner: 'Maria Souza' }), bill('b', '2026-11-20', { description: 'Mensalidade', partner: 'João Almeida' })], ['a* b*', null]],
  ['the same, with a word that is said of anything', [line('RECEBIMENTO MENSALIDADE JOAO ALMEIDA'), bill('a', '2026-12-10', { description: 'Mensalidade', partner: 'Maria Souza' }), bill('b', '2026-11-20', { description: 'Mensalidade', partner: 'João Almeida' })], ['a* b*', null]],
  ['a word that is said of anything does not name a bill', [line('PAGAMENTO PIX'), bill('a', '2026-12-10'), bill('b', '2026-10-20', { description: 'Pagamento contador' })], ['a* b*', 'a']],
  ['too late', [line('ALUGUEL'), bill('a', '2026-10-10')], ['', null]],
  ['too early', [line('ALUGUEL'), bill('a', '2027-01-11')], ['', null]],
  ['planned for this account', [line('ALUGUEL'), bill('a', '2026-12-10', { account_id: 'here' })], ['a*', 'a']],
  ['planned for another account', [line('ALUGUEL'), bill('a', '2026-12-10', { account_id: 'there' })], ['a*', null]],
  ['another amount', [line('ALUGUEL'), bill('a', '2026-12-10', { amount: '100.01' })], ['', null]],
  ['money that comes in', [line('ALUGUEL', { type: 'income' }), bill('a', '2026-12-10')], ['', null]],
];
for (const [name, given, expected] of cases) assert.deepEqual(read(...given), expected, name);

// Several lines at once, in any order: each bill goes to one line at most.
const together = (rows, bills) => suggestBills(rows.map(row => openBillsFor(row, bills, () => '')), 'here');
const rent = bill('rent', '2026-12-10');
assert.deepEqual(together([line('PIX'), line('PAGTO ALUGUEL')], [rent]), [null, 'rent']);
assert.deepEqual(together([line('PAGTO ALUGUEL'), line('PIX')], [rent]), ['rent', null]);
assert.deepEqual(together([line('PIX A'), line('PIX B')], [rent]), [null, null]);
assert.deepEqual(together([line('PIX', { date: '2026-12-11' }), line('PIX')], [rent]), [null, 'rent']);
assert.deepEqual(together([line('ALUGUEL', { date: '2027-01-11' }), line('ALUGUEL')], [rent, bill('jan', '2027-01-10')]), ['jan', 'rent']);
// For another amount: with the name of the bill or of its supplier it has to be looked at, and without it only a close one is offered.
const others = (row, ...bills) => otherAmountBills(bills, ({ partner = '' }) => partner)(row).map(({ transaction, likely }) => transaction.id + (likely ? '*' : '')).join(' ');
const different = [
  ['with interest', [line('PAGTO ALUGUEL'), bill('a', '2026-12-05', { amount: '95.00' })], 'a*'],
  ['a part of it', [line('PAGTO ALUGUEL'), bill('a', '2026-12-05', { amount: '1000.00' })], 'a*'],
  ['the same amount is not another', [line('ALUGUEL'), bill('a', '2026-12-10')], ''],
  ['much more than the bill', [line('ALUGUEL'), bill('a', '2026-12-10', { amount: '60.00' })], ''],
  ['the name of the supplier', [line('PIX ENVIADO JOAO PEREIRA'), bill('a', '2026-12-10', { amount: '400.00', description: 'Reforma', partner: 'João Pereira' })], 'a*'],
  ['only the surname', [line('PIX ENVIADO MARIA PEREIRA'), bill('a', '2026-12-10', { amount: '400.00', description: 'Reforma', partner: 'João Pereira' })], 'a'],
  ['a fee with the name of the bill', [line('TARIFA ENERGIA', { amount: 1.2 }), bill('a', '2026-12-10', { amount: '400.00', description: 'Energia' })], 'a'],
  ['only the kind of shop', [line('COMPRA CARTAO POSTO SHELL'), bill('a', '2026-12-10', { amount: '900.00', description: 'Posto Ipiranga' })], ''],
  ['half of the name of the bill', [line('PIX ENVIADO JOSE SILVA'), bill('a', '2026-12-10', { amount: '900.00', description: 'Maria Silva' })], 'a'],
  ['the day written right after the name', [line('PIX QRS ALFA TINTAS28/12'), bill('a', '2026-12-10', { amount: '400.00', description: 'Alfa Tintas' })], 'a*'],
  ['a name of only one short word', [line('PAGTO DAS SIMPLES'), bill('a', '2026-12-10', { amount: '98.00', description: 'DAS' })], 'a*'],
  ['a name said of anything', [line('PAGTO FATURA CARTAO'), bill('a', '2026-12-10', { amount: '98.00', description: 'Fatura do cartão' })], 'a*'],
  ['the bank of who receives', [line('PIX ENVIADO MARIA - ITAU UNIBANCO S.A. (0341)'), bill('a', '2026-12-10', { amount: '400.00', description: 'Cartão Itaú' })], ''],
  ['words that say nothing', [line('PAGAMENTO CONTA DEZEMBRO 2026'), bill('a', '2026-12-10', { amount: '400.00', description: 'Conta dezembro 2026' })], ''],
  ['nothing in common, a close amount', [line('PIX ENVIADO'), bill('a', '2026-12-08', { amount: '98.00' })], 'a'],
  ['nothing in common, a close amount of another week', [line('PIX ENVIADO'), bill('a', '2026-12-01', { amount: '98.00' })], ''],
  ['nothing in common, another amount', [line('PIX ENVIADO'), bill('a', '2026-12-10', { amount: '200.00' })], ''],
  ['every month, the one of this month', [line('ALUGUEL'), bill('jan', '2027-01-08', { amount: '95.00' }), bill('dec', '2026-12-08', { amount: '95.00' })], 'dec* jan'],
  ['too late', [line('ALUGUEL'), bill('a', '2026-10-10', { amount: '95.00' })], ''],
  ['money that comes in', [line('ALUGUEL', { type: 'income' }), bill('a', '2026-12-10', { amount: '95.00' })], ''],
];
for (const [name, given, expected] of different) assert.equal(others(...given), expected, name);
// Written down before, on another day than its own, without the interest.
// The ones of no use do not take the place of the one that was paid.
const alfa = [700, 720, 750, 780, 800, 840, 1000].map((amount) => bill(String(amount), '2026-12-01', { amount: String(amount), description: 'Alfa Tintas', paid: '2026-12-10' }));
assert.equal(paidForOtherAmount(alfa, ({ paid }) => paid, () => '')({ ...line('PIX ALFA TINTAS'), date: '2026-12-10', amount: 1020 })?.id, '1000');
const before = (row, extra) => paidForOtherAmount([bill('a', '2026-12-05', { amount: '95.00', paid: '2026-12-09', ...extra })], ({ paid }) => paid, () => '')(row)?.id ?? null;
assert.deepEqual([
  before(line('PAGTO ALUGUEL')), before(line('PIX ENVIADO')), before(line('PAGTO ALUGUEL', { amount: 150 })),
  before(line('PAGTO ALUGUEL'), { paid: '2026-12-05' }), before(line('PAGTO ALUGUEL'), { paid: '2026-12-20' }),
], ['a', null, null, null, null]);
const many = Array.from({ length: 30 }, (_, index) => bill(`b${index}`, '2026-12-10', { description: index === 20 ? 'Aluguel' : 'Aluguel galpao', amount: '95.00' }));
assert.equal(others(line('ALUGUEL'), ...many), 'b20* b0 b1 b2 b3 b4');
// A long statement does not hold the screen.
const crowd = Array.from({ length: 1000 }, (_, index) => bill(`c${index}`, `2026-12-${String(index % 28 + 1).padStart(2, '0')}`, { description: `Aluguel ${index}`, amount: `${200 + index}.00` }));
// The time of this process: with other tests running, the clock says nothing of it.
const from = process.cpuUsage(), offer = otherAmountBills(crowd, () => 'João Pereira');
for (let index = 0; index < 2000; index += 1) offer(line('PIX ALUGUEL JOAO', { amount: 150 + index }));
const spent = process.cpuUsage(from).user / 1000;
assert(spent < 2500, `2000 lines took ${spent} ms`);
console.log(`${Math.round(spent)} ms for 2000 lines and 1000 bills`);
console.log(`${cases.length + different.length} lines read against the open bills passed`);
