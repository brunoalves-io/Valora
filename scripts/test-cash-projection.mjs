// JavaScript · day-by-day cash regression · Windows/Node · existing TypeScript compiler
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
// In 2018 the clocks of São Paulo skipped the midnight of November 4: days have to be counted around it.
process.env.TZ = 'America/Sao_Paulo';
const source = await fs.readFile(new URL('../src/lib/cashProjection.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {addDays, cashRisk, movesCash, projectCash} = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

const today = '2026-12-24';
const receive = (amount, due_date) => ({type:'income',amount,due_date});
const pay = (amount, due_date) => ({type:'expense',amount,due_date});
const project = (balance, pending, days = 31) => projectCash({balance,pending,today,days});

const scenarios = [
  ['goes below zero and comes back before the end',
    project(1000, [pay(5000,'2026-12-29'),receive(9000,'2027-01-13')]),
    {firstNegative:'2026-12-29',minimum:{date:'2026-12-29',balance:-4000},projectedBalance:5000,risk:'negative'}],
  ['keeps falling after the first negative day',
    project(1000, [pay(5000,'2026-12-29'),pay(2000,'2027-01-05')]),
    {firstNegative:'2026-12-29',minimum:{date:'2027-01-05',balance:-6000},projectedBalance:-6000,risk:'negative'}],
  ['what is overdue enters today',
    project(1000, [pay(3000,'2026-11-01'),receive(500,'2026-12-01')]),
    {firstNegative:today,minimum:{date:today,balance:-1500},income:500,expense:3000,risk:'negative'}],
  ['already below zero, even with money coming in today',
    project(-10, [receive(500,today)]),
    {firstNegative:today,minimum:{date:today,balance:-10},projectedBalance:490,risk:'negative'}],
  ['in and out on the same day do not count as a fall',
    project(1000, [pay(9000,'2026-12-30'),receive(9000,'2026-12-30')]),
    {firstNegative:null,minimum:{date:today,balance:1000},projectedBalance:1000,risk:'none'}],
  ['the last day counts, the next one does not',
    project(1000, [pay(400,'2027-01-23'),pay(5000,'2027-01-24')]),
    {endDate:'2027-01-23',firstNegative:null,projectedBalance:600,expense:400,risk:'none'}],
  ['cents add up to zero, not to a trace below it',
    project(0.3, [pay(0.1,'2026-12-25'),pay(0.2,'2026-12-26')]),
    {firstNegative:null,minimum:{date:'2026-12-26',balance:0},projectedBalance:0,risk:'tight'}],
  ['amounts sent as text are still amounts',
    project(1000, [pay('5000.00','2026-12-29')]),
    {firstNegative:'2026-12-29',projectedBalance:-4000,risk:'negative'}],
  ['little left in the middle is tight, not negative',
    project(1000, [pay(950,'2026-12-29'),receive(5000,'2027-01-03')]),
    {firstNegative:null,minimum:{date:'2026-12-29',balance:50},projectedBalance:5050,risk:'tight'}],
  ['nothing expected keeps the balance of today',
    project(1000, []),
    {firstNegative:null,minimum:{date:today,balance:1000},projectedBalance:1000,income:0,expense:0,risk:'none'}],
];
for (const [name, result, expected] of scenarios) {
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key,result[key]])),expected,name);
  assert.equal(result.daily[0].date,today,name);
  assert.equal(result.daily.at(-1).date,result.endDate,name);
  assert.equal(result.daily.at(-1).balance,result.projectedBalance,name);
}

for (const [lowest, balance, expected] of [
  [-0.01,5000,'negative'],[0,0,'tight'],[99.99,99.99,'tight'],[100,100,'none'],
  [1499.99,10000,'tight'],[1500,10000,'none'],
]) assert.equal(cashRisk(lowest,balance),expected,`${lowest} of ${balance}`);

for (const [day, days, expected] of [
  ['2026-12-24',0,'2026-12-24'],['2026-12-24',30,'2027-01-23'],['2028-02-28',1,'2028-02-29'],['2018-11-03',1,'2018-11-04'],
]) assert.equal(addDays(day,days),expected);

const active = new Set(['open']);
assert.deepEqual([null,'open','closed'].map(account_id => movesCash({account_id},active)),[true,true,false]);
console.log(`${scenarios.length} cash projection scenarios passed`);
