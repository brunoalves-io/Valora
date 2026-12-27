// JavaScript · amounts as people type them · Windows/Node · existing TypeScript compiler
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
const source = await fs.readFile(new URL('../src/lib/money.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {parseMoney, inCents, itemsInCents} = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

const scenarios = [
  ['as Brazil writes them', {'1500':1500,'1.500':1500,'1.500,00':1500,'1500,5':1500.5,'0,5':0.5,',5':0.5,'12.345':12345,'1.234.567':1234567,'1.234.567,89':1234567.89}],
  ['with the point of the numeric keypad', {'1500.5':1500.5,'1500.50':1500.5,'1.5':1.5,'1.50':1.5,'0.50':0.5,'1500.':1500}],
  ['after the zero that was in the field', {'01.500':1500,'0150,00':150,'0,0080':NaN,'0,001.500':NaN}],
  ['with more decimals than the cents', {'1,500':NaN,'0,001500':NaN,'0.500':NaN,'12,345':NaN}],
  ['copied from a list written in English', {'1,234.56':1234.56,'1,500.00':1500,'1,234,567.89':1234567.89}],
  ['copied from the screen', {'R$ 1.500':1500,'R$\u00a01.234,56':1234.56,'−R$\u00a04.000,00':-4000,'-1.500':-1500,' 80 ':80}],
  ['nothing is zero', {'':0,'  ':0}],
  ['what is not an amount', {'abc':NaN,'1.500 reais':NaN,'1.234.56':NaN,'1-2':NaN}],
];

let checks = 0;
for (const [name, amounts] of scenarios) {
  for (const [typed, amount] of Object.entries(amounts)) {
    assert.equal(parseMoney(typed), amount, `${name}: ${JSON.stringify(typed)}`);
    checks += 1;
  }
}

// A quantity has three decimals. The database adds up the items and then rounds the sum, the half upwards.
const quantities = {'1,125':1.125,'0.5':0.5,'1.500':1500,'1,1255':NaN};
for (const [typed, quantity] of Object.entries(quantities)) assert.equal(parseMoney(typed, 3), quantity, typed);
const cents = [[1.005, 101], [0.1 + 0.2, 30], [100 / 3, 3333], [-1.5, -150]];
for (const [value, expected] of cents) assert.equal(inCents(value), expected, String(value));
const sums = [[[0.5, 79.99], 4000], [[1.5, 149.95], 22493], [[1.125, 33.35], 3752], [[3, 0.1], 30], [[0.333, 10], [0.333, 10], [0.333, 10], 999]];
for (const sum of sums) {
  const items = sum.slice(0, -1).map(([quantity, unit_price]) => ({quantity, unit_price}));
  assert.equal(itemsInCents(items), sum.at(-1), JSON.stringify(items));
}
checks += Object.keys(quantities).length + cents.length + sums.length;
console.log(JSON.stringify({scenarios: scenarios.length + 3, checks, passed: true}));
