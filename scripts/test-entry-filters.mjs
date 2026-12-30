// JavaScript · what the search and the filters of Lançamentos keep · Windows/Node · existing TypeScript compiler
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
const load = async name => ts.transpileModule(await fs.readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
const source = (await load('money')) + (await load('entryFilters')).replace(/^import .*money.*$/m, '');
const {isFiltering, matcherOf, NO_FILTERS, periodDays, totalsOf} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const entry = (id, more) => ({id, description: id, amount: '10.00', type: 'expense', status: 'pending', due_date: '2026-12-10', account_id: null, category_id: null, partner_id: null, transfer_id: null, ...more});
const entries = [
  entry('agua', {description: 'Conta de Água', amount: '1500.00', partner_id: 'p', due_date: '2026-11-30', account_id: 'bank', category_id: 'home'}),
  entry('luz', {description: 'Luz NF 150', amount: '87.45', status: 'paid', due_date: '2026-12-31', account_id: 'bank'}),
  entry('venda', {description: 'Venda 1/3', amount: '15000.10', type: 'income', due_date: '2027-01-01', category_id: 'sales'}),
  entry('sai', {description: 'Cofre', amount: '150.00', status: 'paid', transfer_id: 't', account_id: 'bank'}),
  entry('entra', {description: 'Cofre', amount: '150.00', status: 'paid', type: 'income', transfer_id: 't', account_id: 'safe'}),
  entry('nada', {description: 'Desfeito', amount: '0.30', status: 'cancelled', due_date: '2026-12-01'}),
];
const context = {today: '2026-12-10', partnerNames: new Map([['p', 'João & Cia']]), tagsOf: new Map([['luz', ['fixed']]])};
const keep = filters => entries.filter(matcherOf({...NO_FILTERS, ...filters}, context)).map(({id}) => id).join(' ');
const cases = [
  [{}, 'agua luz venda sai entra nada'],
  [{search: '  '}, 'agua luz venda sai entra nada'],
  [{search: 'AGUA'}, 'agua'], [{search: 'água joao'}, 'agua'], [{search: 'joão luz'}, ''],
  [{search: '1.500'}, 'agua'], [{search: '1500'}, 'agua venda'], [{search: 'R$ 1.500,00'}, 'agua'], [{search: 'r$1500,00'}, 'agua'], [{search: 'R$\u00a01.500,00'}, 'agua'], [{search: '1500.00'}, 'agua'],
  [{search: '150'}, 'agua luz venda sai entra'], [{search: '150,00'}, 'sai entra'], [{search: '−R$ 150,00'}, 'sai entra'], [{search: '87.45'}, 'luz'], [{search: '45'}, ''], [{search: '15.000,1'}, 'venda'],
  [{search: '1/3'}, 'venda'], [{search: '31/12'}, 'luz'], [{search: '12/2026 cofre'}, 'sai entra'],
  [{search: '1/1'}, 'venda'], [{search: '1/1/27'}, 'venda'], [{search: '01/01/2027'}, 'venda'], [{search: '1/2027'}, 'venda'], [{search: '1/12'}, 'nada'], [{search: '31/12/26'}, 'luz'], [{search: '31/12/202'}, 'luz'], [{search: '31/12/20'}, 'luz'], [{search: '31/12/25'}, ''], [{search: '0/12'}, ''], [{search: 'r$'}, 'agua luz venda sai entra nada'], [{search: 'agua 1500'}, 'agua'],
  [{kind: 'income'}, 'venda'], [{kind: 'expense'}, 'agua luz nada'], [{kind: 'transfer'}, 'sai entra'],
  [{period: 'last-month'}, 'agua'], [{period: 'month'}, 'luz sai entra nada'], [{period: 'next-month'}, 'venda'], [{period: 'year'}, 'agua luz sai entra nada'],
  [{period: 'custom'}, 'agua luz venda sai entra nada'], [{period: 'custom', from: '2026-12-31'}, 'luz venda'], [{period: 'custom', to: '2026-11-30'}, 'agua'], [{period: 'custom', from: '2026-12-02', to: '2026-12-31'}, 'luz sai entra'],
  [{account: 'bank'}, 'agua luz sai'], [{account: 'none'}, 'venda nada'], [{category: 'home'}, 'agua'], [{category: 'none'}, 'luz nada'],
  [{situation: 'open'}, 'agua venda'], [{situation: 'overdue'}, 'agua'], [{situation: 'paid'}, 'luz sai entra'], [{situation: 'cancelled'}, 'nada'],
  [{tag: 'fixed'}, 'luz'], [{account: 'bank', kind: 'expense', search: '150'}, 'agua luz'],
];
for (const [filters, expected] of cases) assert.equal(keep(filters), expected, JSON.stringify(filters));

const days = (period, today) => periodDays({period, from: '', to: ''}, today).join(' ');
assert.deepEqual([days('last-month', '2026-01-31'), days('next-month', '2026-12-31'), days('next-month', '2027-01-31'), days('last-month', '2028-03-31'), days('month', '2028-02-10'), days('year', '2026-06-01')],
  ['2025-12-01 2025-12-31', '2027-01-01 2027-01-31', '2027-02-01 2027-02-28', '2028-02-01 2028-02-29', '2028-02-01 2028-02-29', '2026-01-01 2026-12-31']);
assert.deepEqual([{}, {search: ' '}, {period: 'custom'}, {period: 'custom', to: '2026-01-01'}, {kind: 'income'}, {tag: 'x'}, {situation: 'open'}].map(some => isFiltering({...NO_FILTERS, ...some})), [false, false, false, true, true, true, true]);
// Neither revenue nor expense: transfers, and what was cancelled. Cents add up exactly.
assert.deepEqual(totalsOf(entries), {income: 15000.1, expense: 1587.45, transfers: 2, cancelled: 1});
assert.equal(totalsOf(Array.from({length: 3}, (_, i) => entry(String(i), {amount: '0.10'}))).expense, 0.3);
console.log(JSON.stringify({ok: true, cases: cases.length}));
