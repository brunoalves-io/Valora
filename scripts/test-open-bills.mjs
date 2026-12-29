// JavaScript · which open bill a line of the statement may have paid · Windows/Node · existing TypeScript compiler
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
const source = await fs.readFile(new URL('../src/lib/reconciliationAutomation.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace(/^import .*statementImport.*$/m, 'const readAsSaved = text => text;');
const { openBillsFor, suggestBills } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

const line = (description, extra) => ({ id: 'line', date: '2026-12-10', description, amount: 100, type: 'expense', ...extra });
const bill = (id, due_date, extra) => ({ id, description: 'Aluguel', type: 'expense', amount: '100.00', due_date, account_id: null, ...extra });
/** The bills that are offered, the ones to look at with a star, and the one that is suggested. */
const read = (row, ...bills) => {
  const offered = openBillsFor(row, bills);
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
  ['too late', [line('ALUGUEL'), bill('a', '2026-10-10')], ['', null]],
  ['too early', [line('ALUGUEL'), bill('a', '2027-01-11')], ['', null]],
  ['planned for this account', [line('ALUGUEL'), bill('a', '2026-12-10', { account_id: 'here' })], ['a*', 'a']],
  ['planned for another account', [line('ALUGUEL'), bill('a', '2026-12-10', { account_id: 'there' })], ['a*', null]],
  ['another amount', [line('ALUGUEL'), bill('a', '2026-12-10', { amount: '100.01' })], ['', null]],
  ['money that comes in', [line('ALUGUEL', { type: 'income' }), bill('a', '2026-12-10')], ['', null]],
];
for (const [name, given, expected] of cases) assert.deepEqual(read(...given), expected, name);

// Several lines at once, in any order: each bill goes to one line at most.
const together = (rows, bills) => suggestBills(rows.map(row => openBillsFor(row, bills)), 'here');
const rent = bill('rent', '2026-12-10');
assert.deepEqual(together([line('PIX'), line('PAGTO ALUGUEL')], [rent]), [null, 'rent']);
assert.deepEqual(together([line('PAGTO ALUGUEL'), line('PIX')], [rent]), ['rent', null]);
assert.deepEqual(together([line('PIX A'), line('PIX B')], [rent]), [null, null]);
assert.deepEqual(together([line('PIX', { date: '2026-12-11' }), line('PIX')], [rent]), [null, 'rent']);
assert.deepEqual(together([line('ALUGUEL', { date: '2027-01-11' }), line('ALUGUEL')], [rent, bill('jan', '2027-01-10')]), ['jan', 'rent']);
console.log(`${cases.length} lines read against the open bills passed`);
