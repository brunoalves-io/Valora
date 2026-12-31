// JavaScript · money put in an investment of the bank and taken back, in "Importar extrato" and in Conciliação, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, createDatabase } from './local-database.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-investments-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'investments-fixture-key';
const port = 4191, address = `http://127.0.0.1:${port}`;
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const people = {owner: '11111111-1111-4111-8111-111111111111'};
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
const spaces = text => text.replaceAll('\u00a0', ' ');
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  await migrate(names);
  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values, role = 'owner') => (await as(people[role], tx => tx.query(sql, values))).rows;
  for (const [role, id] of Object.entries(people)) await query('insert into auth.users (id, email) values ($1, $2)', [id, `${role}@example.invalid`]);
  await act(`select create_company_with_owner('Oficina São João')`);
  const [{id: company_id}] = await query('select id from companies');
  const add = async (table, values) => {
    const data = {company_id, ...values}, keys = Object.keys(data);
    return (await act(`insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  const bank = await add('financial_accounts', {name: 'Banco', kind: 'checking', opening_balance: 5000});
  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  const answer = await createApi(database, unknown);
  let broken = () => undefined;

  async function enter(role) {
    const person = people[role];
    const context = await browser.newContext({viewport: {width: 1280, height: 860}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'America/Sao_Paulo'});
    await context.route('**/*', async route => {
      const request = route.request(), {hostname, pathname, searchParams} = new URL(request.url());
      if (hostname === '127.0.0.1') return route.continue();
      if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
      const asked = {method: request.method(), name: pathname.split('/').pop(), query: searchParams};
      const how = await broken(asked);
      // Saved, and only the answer is lost.
      const given = how === 'refused' ? {status: 400, json: {code: '23514', message: 'violates check constraint', details: null, hint: null}} : how === 'offline' ? null : await answer(request, person);
      await (how === 'lost' || how === 'offline' ? route.abort() : route.fulfill(given)).catch(() => {});
    });
    await context.addInitScript(id => {
      const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'pessoa@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z'}}));
    }, person);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(address);
    await page.getByRole('button', {name: 'Lançamentos', exact: false}).and(page.locator('nav button, aside button')).first().click();
    await page.getByRole('heading', {level: 1, name: 'Lançamentos'}).waitFor();
    return page;
  }
  const page = await enter('owner');
  const shot = async name => { if (process.env.VALORA_QA_SHOTS) await page.screenshot({path: path.join(process.env.VALORA_QA_SHOTS, `investments-${name}.png`)}); };
  const dialog = page.getByRole('dialog', {name: 'Importar extrato'});
  // The account of the investments comes first in the order of the names, and a statement is still not of it.
  const startsWith = select => select.locator('option:checked', {hasText: /^Banco$/}).waitFor({state: 'attached'});
  const open = async () => { await page.getByRole('button', {name: 'Importar extrato'}).click(); await dialog.waitFor(); await startsWith(dialog.getByLabel('Conta ou caixa')); };
  const statement = (lines, name = 'extrato.csv') => ({name, mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...lines.map(([date, text, amount]) => `${date};${text};${amount.startsWith('+') ? amount.slice(1) : `-${amount}`}`)].join('\n'))});
  const choose = lines => dialog.locator('input[type="file"]').setInputFiles(statement(lines));
  const start = name => dialog.getByRole('button', {name, exact: true}).and(page.locator(':enabled'));
  const row = (text, day) => dialog.locator('tbody tr').filter({has: page.getByText(text, {exact: true})}).filter({has: page.locator('.num-date', {hasText: day})});
  const told = async (text, day) => spaces(await row(text, day).innerText()).replace(/\s+/g, ' ');
  const does = (text, day) => row(text, day).getByRole('combobox');
  const chosen = async (text, day) => (await does(text, day).locator('option:checked').innerText()).trim();
  const enters = (text, day) => row(text, day).getByRole('checkbox').isChecked();
  const balance = async id => Number((await query(`select a.opening_balance + coalesce(sum(case t.type when 'income' then t.amount else -t.amount end), 0) as n from financial_accounts a left join transactions t on t.account_id = a.id and t.status = 'paid' where a.id = $1 group by a.id`, [id]))[0].n);
  // What the reports count: money that only changed place is in none of the two.
  const counted = async () => (await query(`select type, description, amount::float, to_char(due_date, 'YYYY-MM-DD') as day from transactions where transfer_id is null order by due_date, description`)).map(({type, description, amount, day}) => `${day.slice(5)} ${type === 'income' ? '+' : '-'}${amount} ${description}`);
  const transfers = async () => (await query(`select o.name as "from", i.name as "to", e.description, e.amount::float, to_char(e.paid_at at time zone 'UTC', 'MM-DD') as day from transactions e join transactions r on r.transfer_id = e.transfer_id and r.type = 'income' join financial_accounts o on o.id = e.account_id join financial_accounts i on i.id = r.account_id where e.type = 'expense' order by e.paid_at, e.amount, e.created_at`)).map(one => `${one.day} ${one.from} > ${one.to} ${one.amount} ${one.description}`);
  const idOf = async name => (await query('select id from financial_accounts where name = $1', [name]))[0]?.id;
  const PUT = 'Aplicação RDB', TAKEN = 'Resgate RDB', TO = 'Transferência para Aplicação Banco', FROM = 'Transferência de Aplicação Banco';
  const field = dialog.getByRole('region', {name: 'Aplicações e resgates'}), where = field.getByLabel('Conta onde fica o dinheiro aplicado');

  const reconcile = async lines => {
    await page.getByRole('button', {name: 'Conciliação', exact: false}).and(page.locator('nav button, aside button')).first().click();
    await page.getByRole('heading', {level: 1, name: /Concilia/}).waitFor();
    await startsWith(page.locator('main select').first());
    await page.locator('input[type="file"]').first().setInputFiles(statement(lines));
  };
  const line = (text, day) => page.locator('.reconciliation-table tbody tr').filter({has: page.getByText(text, {exact: true})}).filter({has: page.locator('td.num-date', {hasText: day})});
  const says = async (text, day) => spaces(await line(text, day).innerText()).replace(/\s+/g, ' ');
  const doing = (text, day) => line(text, day).getByLabel(`O que fazer com ${text}`);
  const doingNow = async (text, day) => (await doing(text, day).locator('option:checked').innerText()).trim();
  const region = page.getByRole('region', {name: 'Aplicações e resgates'});

  // 0. Who already had these lines as expenses, and no account for the money, can make one in Conciliação.
  await add('transactions', {type: 'expense', description: PUT, amount: 70, due_date: '2026-10-20', status: 'paid', paid_at: '2026-10-20T12:00:00Z', account_id: bank});
  await reconcile([['20/10/2026', PUT, '70,00']]);
  await doing(PUT, '20/10').waitFor();
  assert.match(await says(PUT, '20/10'), /Está como uma despesa\. Se o dinheiro foi para uma aplicação sua, diga acima da lista em qual conta ele fica e escolha “Transferência”\./);
  assert.match(spaces(await region.innerText()), /Ela já está no Valora como despesa ou receita: para mudar, escolha “Transferência” na linha\./);
  await region.getByRole('button', {name: 'Criar conta de aplicação'}).waitFor();
  passed('for old expenses, the field is there too');

  // After the other lines went in, the field stays for the ones that wait. The Enter that opens the form does not answer it.
  await page.getByRole('button', {name: 'Lançamentos', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await open();
  await choose([['01/11/2026', 'PADARIA', '5,00'], ['02/11/2026', PUT, '10,00']]);
  await start('Importar 1 lançamento').click();
  await dialog.getByText('1 lançamento importado.').waitFor();
  await field.getByRole('button', {name: 'Criar conta de aplicação'}).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await field.getByLabel('Nome da conta').waitFor();
  await page.waitForTimeout(700);
  assert.equal((await query('select id from financial_accounts')).length, 2);
  await field.getByRole('button', {name: 'Voltar'}).click();
  passed('the field stays while a line waits for it');

  // 1. Without knowing where the money is, the lines wait. What it yielded is an income, as before.
  const november = [['03/11/2026', PUT, '1000,00'], ['04/11/2026', 'MERCADO', '80,00'], ['05/11/2026', TAKEN, '+300,00'], ['05/11/2026', PUT, '50,00'], ['05/11/2026', PUT, '50,00'], ['06/11/2026', 'Rendimentos', '+2,15']];
  await choose(november);
  await start('Importar 2 lançamentos').waitFor();
  await dialog.getByText('4 para revisar', {exact: true}).waitFor();
  assert.match(spaces(await field.innerText()), /^4 linhas guardam ou tiram dinheiro de uma aplicação\. Ele continua sendo seu/);
  assert.match(await told(PUT, '03/11'), /Revisar .*Guarda dinheiro em uma aplicação\. Diga acima em qual conta ele fica\./);
  assert.deepEqual([await enters(PUT, '03/11'), await enters(TAKEN, '05/11'), await enters('Rendimentos', '06/11'), await does('Rendimentos', '06/11').count(), await where.inputValue()], [false, false, true, 0, '']);
  await shot('1-waits');
  passed('without knowing where the money is, the lines wait');

  // 2. The account is made here, with what was already there. The answer is lost, and it is not made twice.
  await field.getByRole('button', {name: 'Criar conta de aplicação'}).click();
  assert.equal(await field.getByLabel('Nome da conta').inputValue(), 'Aplicação Banco');
  const before = field.getByLabel('Quanto já estava aplicado antes de 03/11/2026');
  await before.fill('abc');
  await field.getByRole('button', {name: 'Criar conta', exact: true}).click();
  await field.getByText('Informe um valor válido, ou deixe em branco se não havia nada.').waitFor();
  await before.fill('500,00');
  await shot('2-new-account');
  broken = ({method, name}) => method === 'POST' && name === 'financial_accounts' ? 'lost' : undefined;
  await before.press('Enter');
  await start('Importar 6 lançamentos').waitFor();
  broken = () => undefined;
  assert.deepEqual(await query(`select name, kind, opening_balance::float as before, active from financial_accounts order by name`), [{name: 'Aplicação Banco', kind: 'other', before: 500, active: true}, {name: 'Banco', kind: 'checking', before: 5000, active: true}, {name: 'Caixa', kind: 'cash', before: 0, active: true}]);
  const invested = await idOf('Aplicação Banco');
  assert.deepEqual([await where.inputValue(), await chosen(PUT, '03/11'), await chosen(TAKEN, '05/11')], [invested, TO, FROM]);
  assert.match(await told(PUT, '03/11'), /Transferência -?.*1\.000,00$/);
  await dialog.getByText('4 como transferência', {exact: true}).waitFor();
  await shot('2-follows');
  passed('the account is made here once, and the lines follow it');

  // Written down as new on purpose, a line does not follow the field any more.
  await does(TAKEN, '05/11').selectOption({label: 'Criar novo lançamento'});
  assert.match(await told(TAKEN, '05/11'), /Entra como uma receita\. Se o dinheiro voltou de uma aplicação sua, escolha a transferência\./);
  await where.selectOption({label: 'Caixa'});
  assert.deepEqual([await chosen(TAKEN, '05/11'), await chosen(PUT, '03/11')], ['Criar novo lançamento', 'Transferência para Caixa']);
  await where.selectOption({label: 'Escolha a conta'});
  assert.deepEqual([await chosen(TAKEN, '05/11'), await chosen(PUT, '03/11')], ['Criar novo lançamento', 'Escolha o que fazer']);
  await where.selectOption({label: 'Aplicação Banco'});
  await does(TAKEN, '05/11').selectOption({label: FROM});

  // 3. Some are saved and the answer is lost: what is there is known, and the rest goes in once.
  let sent = 0;
  broken = ({name}) => name === 'create_transfer' && ++sent === 2 ? 'lost' : name === 'create_transfer' && sent === 3 ? 'offline' : undefined;
  await start('Importar 6 lançamentos').click();
  await dialog.getByText('A importação foi interrompida. 3 lançamentos já entraram e aparecem como “Já existe nesta conta”.').waitFor();
  broken = () => undefined;
  assert.equal((await transfers()).length, 3);
  await start('Importar 3 lançamentos').click();
  await dialog.getByText('3 lançamentos importados, 1 como transferência.').waitFor();
  assert.deepEqual(await transfers(), ['11-03 Banco > Aplicação Banco 1000 Aplicação RDB', '11-05 Banco > Aplicação Banco 50 Aplicação RDB', '11-05 Banco > Aplicação Banco 50 Aplicação RDB', '11-05 Aplicação Banco > Banco 300 Resgate RDB']);
  assert.deepEqual(await counted(), ['10-20 -70 Aplicação RDB', '11-01 -5 PADARIA', '11-04 -80 MERCADO', '11-06 +2.15 Rendimentos']);
  assert.deepEqual([await balance(bank), await balance(invested)], [4047.15, 1300]);
  passed('stopped in the middle, nothing goes in twice');

  // 4. The same file again has nothing new. The next one knows where the money is, and the same amount every day is not held.
  await choose(november);
  await dialog.getByText('3 lançamentos importados', {exact: false}).waitFor({state: 'hidden'}); // the lines of before are marked too
  await dialog.getByText('Já existe nesta conta').nth(5).waitFor();
  assert.match(await told(PUT, '03/11'), /Já existe nesta conta .*Transferência/);
  assert.ok(await dialog.getByRole('button', {name: 'Importar lançamentos', exact: true}).isDisabled());
  assert.equal(await field.count(), 0);
  const december = [['05/11/2026', PUT, '50,00'], ['05/11/2026', PUT, '50,00'], ['06/11/2026', PUT, '50,00'], ['07/11/2026', PUT, '50,00'], ['08/11/2026', TAKEN, '+1000,00']];
  await choose(december);
  await start('Importar 3 lançamentos').waitFor();
  assert.deepEqual([await where.inputValue(), await chosen(PUT, '06/11'), await chosen(TAKEN, '08/11')], [invested, TO, FROM]);
  await start('Importar 3 lançamentos').click();
  await dialog.getByText('3 lançamentos importados como transferência.').waitFor();
  assert.equal(await balance(invested), 400);
  passed('the next statement knows the account, and equal amounts are not taken for the same one');

  // A box sent somewhere else on its own line is remembered, and what comes back leaves from there. The others stay as they were.
  await choose([['09/11/2026', 'Dinheiro guardado Viagem', '20,00'], ['09/11/2026', PUT, '21,00']]);
  await start('Importar 2 lançamentos').waitFor();
  await does('Dinheiro guardado Viagem', '09/11').selectOption({label: 'Transferência para Caixa'});
  await start('Importar 2 lançamentos').click();
  await dialog.getByText('2 lançamentos importados como transferência.').waitFor();
  await choose([['10/11/2026', 'Dinheiro resgatado Viagem', '+20,00'], ['10/11/2026', TAKEN, '+21,00']]);
  await start('Importar 2 lançamentos').waitFor();
  assert.deepEqual([await where.inputValue(), await chosen('Dinheiro resgatado Viagem', '10/11'), await chosen(TAKEN, '10/11')], [invested, 'Transferência de Caixa', FROM]);
  assert.match(await told('Dinheiro resgatado Viagem', '10/11'), /Por este texto, o dinheiro fica em Caixa\. Se não for isso, escolha outra conta\./);
  // What the person says in the field is for all of them.
  await where.selectOption({label: 'Escolha a conta'});
  await dialog.getByText('2 para revisar', {exact: true}).waitFor();
  await where.selectOption({label: 'Aplicação Banco'});
  assert.equal(await chosen('Dinheiro resgatado Viagem', '10/11'), FROM);
  await does('Dinheiro resgatado Viagem', '10/11').selectOption({label: 'Transferência de Caixa'});
  await start('Importar 2 lançamentos').click();
  await dialog.getByText('2 lançamentos importados como transferência.').waitFor();
  assert.deepEqual([await balance(invested), await balance(await idOf('Caixa'))], [400, 0]);
  passed('each box goes where it went the last time');

  // Before the first of them, the opening balance may count that money already. One that is there on another day waits.
  const early = field.getByText(/^Confira o saldo inicial de Aplicação Banco em Contas e caixas: ele deve ser o que havia na aplicação antes destas linhas\./);
  assert.equal(await early.count(), 0);
  await choose([['02/11/2026', PUT, '33,00'], ['04/11/2026', PUT, '1000,00'], ['05/11/2026', 'LOJA', '1,00']]);
  await early.waitFor();
  await page.emulateMedia({colorScheme: 'dark'});
  await page.setViewportSize({width: 400, height: 860});
  await field.scrollIntoViewIfNeeded();
  await shot('4-early-narrow-dark');
  assert.ok(await dialog.evaluate(one => one.scrollWidth <= one.clientWidth), 'nothing is cut in a narrow window');
  await page.setViewportSize({width: 1280, height: 860});
  await page.emulateMedia({colorScheme: 'light'});
  assert.match(await told(PUT, '04/11'), /Revisar .*já está pago nesta conta, em 03\/11\/2026/);

  // 5. An open bill of the same amount is not settled with it. With the same name, the person decides.
  await add('transactions', {type: 'expense', description: 'Aluguel da sala', amount: 700, due_date: '2026-11-10', account_id: bank});
  await add('transactions', {type: 'expense', description: 'Aplicação RDB do mês', amount: 90, due_date: '2026-11-11', account_id: bank});
  // And the other side may already be there, from the statement of the investment.
  await add('transactions', {type: 'income', description: 'Depósito recebido', amount: 45, due_date: '2026-11-12', status: 'paid', paid_at: '2026-11-12T12:00:00Z', account_id: invested});
  const doubts = [['10/11/2026', PUT, '700,00'], ['11/11/2026', PUT, '90,00'], ['12/11/2026', PUT, '45,00'], ['11/11/2026', 'PIX ENVIADO JOAO', '90,00'], ['13/11/2026', PUT, '46,00']];
  // One of an installment plan can only be told: it is never a side of a transfer.
  await add('transactions', {type: 'income', description: 'Depósito mensal', amount: 46, due_date: '2026-11-13', installment_group_id: '00000000-0000-4000-8000-00000000a001', installment_number: 1, installment_total: 2, status: 'paid', paid_at: '2026-11-13T12:00:00Z', account_id: invested});
  await choose(doubts);
  await dialog.getByText('1 como transferência · 4 para revisar', {exact: true}).waitFor();
  assert.equal(await chosen(PUT, '10/11'), TO);
  assert.match(await told(PUT, '11/11'), /Revisar .*“Aplicação RDB do mês”, com vencimento 11\/11\/2026, está em aberto com este valor\. Escolha a baixa ou, se o dinheiro foi para uma aplicação sua, a transferência\. Com ela, a conta continua em aberto\./);
  assert.match(await told(PUT, '12/11'), /Revisar .*“Depósito recebido” já está em Aplicação Banco em 12\/11\/2026, com este valor\. Se for o mesmo dinheiro, deixe assim e importe este extrato em Conciliação, que junta os dois\./);
  assert.match(await told('PIX ENVIADO JOAO', '11/11'), /Revisar .*Há conta em aberto com este valor/);
  assert.match(await told(PUT, '13/11'), /Revisar .*“Depósito mensal” já está em Aplicação Banco .*exclua aquele em Lançamentos antes de escolher a transferência/);
  await shot('5-doubts');
  await does(PUT, '11/11').selectOption({label: 'Dar baixa em Aplicação RDB do mês · vencimento 11/11/2026'});
  await start('Importar 2 lançamentos').click();
  await dialog.getByText('2 lançamentos importados, com baixa em 1 conta em aberto, 1 como transferência.').waitFor();
  assert.deepEqual(await query(`select status from transactions where description = 'Aluguel da sala'`), [{status: 'pending'}]);
  assert.equal(await balance(invested), 1191);
  passed('it settles no bill by itself, and does not repeat what the other account has');

  // 6. Refused by the database: it says which line, and the others are not lost.
  await choose([['14/11/2026', PUT, '11,00'], ['14/11/2026', 'PADARIA', '9,00']]);
  await start('Importar 2 lançamentos').waitFor();
  await query('update financial_accounts set active = false where id = $1', [invested]);
  await start('Importar 2 lançamentos').click();
  await dialog.getByText(/nenhum lançamento entrou\. “Aplicação RDB” não entrou:/).waitFor();
  assert.match(await told(PUT, '14/11'), /Revisar/);
  await query('update financial_accounts set active = true where id = $1', [invested]);
  await start('Importar 1 lançamento').click();
  await dialog.getByText('1 lançamento importado.').waitFor();
  assert.equal((await transfers()).length, 12);
  passed('one that is refused waits, and does not hold the others');

  // 7. What an older version wrote down as an expense: the window says it, and Conciliação makes a transfer of it.
  await add('transactions', {type: 'expense', description: PUT, amount: 220, due_date: '2026-11-20', status: 'paid', paid_at: '2026-11-20T12:00:00Z', account_id: bank});
  await choose([['20/11/2026', PUT, '220,00']]);
  await row(PUT, '20/11').getByText('Já existe nesta conta').waitFor();
  assert.match(await told(PUT, '20/11'), /Está como uma despesa\. Importe este extrato em Conciliação para fazer dela uma transferência\. Despesa/);
  await dialog.getByRole('button', {name: /^(Cancelar|Concluir)$/}).click();
  await dialog.waitFor({state: 'hidden'});
  await page.getByText('De Banco para Aplicação Banco').first().waitFor();

  await reconcile([['20/11/2026', PUT, '220,00'], ['12/11/2026', PUT, '45,00'], ['10/11/2026', PUT, '700,00'], ['21/11/2026', PUT, '35,00'], ['22/11/2026', TAKEN, '+60,00'], ['23/11/2026', 'Rendimentos', '+1,00']]);
  await doing(PUT, '21/11').waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.reconciliation-table select')].some(one => /Transferência para Aplicação Banco/.test(one.selectedOptions[0]?.textContent ?? '')));
  assert.equal(await region.getByLabel('Conta onde fica o dinheiro aplicado').inputValue(), invested);
  assert.deepEqual([await doingNow(PUT, '21/11'), await doingNow(TAKEN, '22/11'), await doingNow('Rendimentos', '23/11')], [TO, FROM, 'Criar novo lançamento']);
  assert.match(await says(PUT, '20/11'), /Está como uma despesa\. Se o dinheiro foi para uma aplicação sua, escolha “Transferência para Aplicação Banco”\./);
  assert.match(await doingNow(PUT, '10/11'), /^Vincular a Aplicação RDB \(transferência\)/);
  assert.match(await says(PUT, '12/11'), /“Depósito recebido” entrou em Aplicação Banco em 12\/11\/2026, com este valor\..*Transferência\?/);
  await shot('7-reconciliation');
  await doing(PUT, '20/11').selectOption({label: TO});
  await doing(PUT, '12/11').selectOption({label: 'Transferência com Depósito recebido, Aplicação Banco · 12/11/2026'});
  const total = (await query('select count(*)::int as n from transactions'))[0].n;
  await page.getByRole('button', {name: /^Confirmar \d+ ite/}).click();
  await page.getByText('6 movimentações conciliadas, 4 como transferências entre contas.').waitFor();
  // The other side of the expense, the own side of the deposit, two of each of the new ones and the yield.
  assert.equal((await query('select count(*)::int as n from transactions'))[0].n, total + 1 + 1 + 4 + 1);
  assert.deepEqual((await counted()).filter(text => /RDB|Depósito/.test(text)), ['10-20 -70 Aplicação RDB', '11-11 -90 Aplicação RDB do mês', '11-13 +46 Depósito mensal']);
  assert.equal(await balance(invested), 1191 + 220 + 35 - 60);
  passed('in Conciliação the lines go to the same account, and an old expense becomes a transfer');

  // 8. With the detection turned off, or for who only reads, nothing changes: the line is as any other.
  await add('transactions', {type: 'expense', description: 'Fornecedor Alfa', amount: 37, due_date: '2026-11-27', status: 'paid', paid_at: '2026-11-27T12:00:00Z', account_id: bank});
  await add('transactions', {type: 'expense', description: 'Guardado para o décimo terceiro', amount: 38, due_date: '2026-11-27', status: 'paid', paid_at: '2026-11-27T12:00:00Z', account_id: bank});
  for (const _ of [1, 2]) await add('transactions', {type: 'expense', description: PUT, amount: 39, due_date: '2026-11-29', status: 'paid', paid_at: '2026-11-29T12:00:00Z', account_id: bank});
  await page.reload();
  await reconcile([['13/11/2026', PUT, '46,00'], ['25/11/2026', PUT, '15,00'], ['26/11/2026', 'PADARIA', '4,00'], ['27/11/2026', PUT, '37,00'], ['28/11/2026', PUT, '38,00'], ['29/11/2026', PUT, '39,00'], ['29/11/2026', PUT, '39,00']]);
  await doing(PUT, '25/11').waitFor();
  await region.waitFor();
  await page.waitForFunction(() => document.querySelector('.investment-field select')?.value);
  assert.match(await says(PUT, '13/11'), /“Depósito mensal” já está em Aplicação Banco em 13\/11\/2026, com este valor, e não pode virar transferência\./);
  assert.match(await doingNow(PUT, '13/11'), /^Revisar/);
  assert.match(await says(PUT, '27/11'), /“Fornecedor Alfa” já está nesta conta em 27\/11\/2026\. Se for esta linha, escolha “Vincular a”\. Se o dinheiro foi para uma aplicação sua, escolha “Transferência para Aplicação Banco”, e aquele lançamento fica como está\./);
  await doing(PUT, '27/11').selectOption({label: TO});
  assert.doesNotMatch(await says(PUT, '27/11'), /Usa “Fornecedor Alfa”/);
  assert.match(await says(PUT, '28/11'), /“Guardado para o décimo terceiro” já está nesta conta em 27\/11\/2026, com este valor\. Se for o mesmo dinheiro, escolha “Transferência para Aplicação Banco”: ela usa esse lançamento\./);
  await doing(PUT, '28/11').selectOption({label: TO});
  assert.match(await says(PUT, '28/11'), /Usa “Guardado para o décimo terceiro”/);
  // Two equal lines, and two entries for them: each one uses its own.
  for (const at of [0, 1]) await doing(PUT, '29/11').nth(at).selectOption({label: TO});
  for (const at of [0, 1]) assert.match(spaces(await line(PUT, '29/11').nth(at).innerText()), /Usa “Aplicação RDB”, que já está nesta conta em 29\/11\/2026/);
  await region.getByLabel('Conta onde fica o dinheiro aplicado').selectOption({label: 'Escolha a conta'});
  assert.match(await says(PUT, '25/11'), /Guarda dinheiro em uma aplicação\. Diga acima da lista em qual conta ele fica\. Transferência\?/);
  await region.getByLabel('Conta onde fica o dinheiro aplicado').selectOption({label: 'Caixa'});
  assert.equal(await doingNow(PUT, '25/11'), 'Transferência para Caixa');
  await doing(PUT, '25/11').selectOption({label: 'Revisar antes de conciliar'});
  assert.equal(await doingNow(PUT, '25/11'), 'Revisar antes de conciliar');
  passed('the field of Conciliação speaks for the lines that nobody decided');

  // 9. Opened anew, the window and a new entry start with the bank. An account that already had something, and gets the
  // first of these lines, may count them already.
  await add('financial_accounts', {name: 'Aplicação antiga', kind: 'other', opening_balance: 900});
  await page.reload();
  await page.getByRole('button', {name: 'Lançamentos', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await open();
  await choose([['30/11/2026', PUT, '15,00']]);
  await start('Importar 1 lançamento').waitFor();
  const old = field.getByText(/^Confira o saldo inicial de Aplicação antiga em Contas e caixas/);
  assert.equal(await old.count(), 0);
  await where.selectOption({label: 'Aplicação antiga'});
  await old.waitFor();
  passed('a statement does not start in the account of the investments');

  // 10. More came back than what was put: the field already has the least that was there. One that is there empty needs a look.
  await add('financial_accounts', {name: 'Aplicação vazia', kind: 'other', opening_balance: 0});
  const nu = await add('financial_accounts', {name: 'Nubank', kind: 'checking', opening_balance: 0});
  await page.reload();
  await page.getByRole('button', {name: 'Lançamentos', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await open();
  const ofDecember = [['01/12/2026', PUT, '100,00'], ['02/12/2026', TAKEN, '+350,40'], ['03/12/2026', PUT, '900,00'], ['04/12/2026', 'PADARIA', '3,00']];
  const ofNubank = statement(ofDecember, 'NU_1_01DEZ2026_31DEZ2026.csv');
  await dialog.locator('input[type="file"]').setInputFiles(ofNubank);
  await field.waitFor();
  await where.selectOption({label: 'Aplicação vazia'});
  await field.getByText(/^Confira o saldo inicial de Aplicação vazia em Contas e caixas/).waitFor();
  await field.getByRole('button', {name: 'Criar conta de aplicação'}).click();
  const already = field.getByLabel('Quanto já estava aplicado antes de 01/12/2026');
  assert.equal(await already.inputValue(), '250,40');
  assert.match(spaces(await field.innerText()), /Até 02\/12\/2026, voltaram R\$ 250,40 a mais do que foi aplicado: já havia pelo menos esse valor\./);
  await shot('10-already-there');
  await field.getByRole('button', {name: 'Voltar'}).click();
  passed('the field knows the least that was already invested');

  // 11. The file is of a bank, and the account is not: one click goes to the right one, and what was read stays.
  const notice = page.getByText('Este extrato é do Nubank', {exact: true});
  await notice.waitFor();
  await shot('11-another-bank');
  await dialog.getByRole('button', {name: 'Trocar de conta'}).click();
  await notice.waitFor({state: 'detached'});
  const chosenAccount = dialog.getByLabel('Conta ou caixa');
  assert.deepEqual([await chosenAccount.inputValue(), await chosenAccount.evaluate(one => one === document.activeElement)], [nu, true]);
  await row('PADARIA', '04/12').waitFor();
  await chosenAccount.selectOption({label: 'Caixa'});
  await notice.waitFor();
  await dialog.getByRole('button', {name: /^(Cancelar|Concluir)$/}).click();
  await dialog.waitFor({state: 'hidden'});
  await page.getByRole('button', {name: 'Conciliação', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await startsWith(page.locator('main select').first());
  await page.locator('input[type="file"]').first().setInputFiles(ofNubank);
  await notice.waitFor();
  await shot('11-another-bank-reconciliation');
  // With another file, the amount that nobody typed is the one of the new file.
  await region.getByRole('button', {name: 'Criar conta de aplicação'}).click();
  const suggested = region.getByLabel(/^Quanto já estava aplicado/);
  assert.equal(await suggested.inputValue(), '250,40');
  await page.locator('input[type="file"]').first().setInputFiles(statement([['05/12/2026', PUT, '12,00']], 'NU_1_05DEZ2026_05DEZ2026.csv'));
  await region.getByLabel('Quanto já estava aplicado antes de 05/12/2026').waitFor();
  assert.equal(await suggested.inputValue(), '');
  await page.locator('input[type="file"]').first().setInputFiles(ofNubank);
  await region.getByLabel('Quanto já estava aplicado antes de 01/12/2026').waitFor();
  await page.getByRole('button', {name: 'Trocar de conta'}).click();
  await notice.waitFor({state: 'detached'});
  await line('PADARIA', '04/12').waitFor();
  assert.equal(await page.locator('main select').first().inputValue(), nu);
  await page.getByText('NU_1_01DEZ2026_31DEZ2026.csv', {exact: false}).first().waitFor();
  await page.getByRole('button', {name: /^Confirmar \d+ ite/}).click();
  await page.getByText(/^\d+ movimentaç(?:ão conciliada|ões conciliadas)/).waitFor();
  assert.deepEqual((await query("select distinct account_id from transactions where description = 'PADARIA' and amount = 3")).map(one => one.account_id), [nu]);
  passed('a statement of another bank is noticed, and goes to its account in one click');

  // 12. Recorded in the account that was chosen, it is not offered to another one, that would get it again.
  const later = statement([['10/12/2026', 'PADARIA', '6,00'], ['11/12/2026', PUT, '7,00']], 'NU_1_10DEZ2026_11DEZ2026.csv');
  await page.locator('main select').first().selectOption({label: 'Caixa'});
  await page.waitForTimeout(800);
  await page.locator('input[type="file"]').first().setInputFiles(later);
  await notice.waitFor();
  await page.getByRole('button', {name: /^Confirmar \d+ ite/}).click();
  await page.getByText(/^\d+ movimentaç(?:ão conciliada|ões conciliadas)/).waitFor();
  assert.equal(await notice.count(), 0);
  await page.getByRole('button', {name: 'Lançamentos', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await open();
  await dialog.locator('input[type="file"]').setInputFiles(statement([['13/12/2026', 'PADARIA', '8,00'], ['14/12/2026', PUT, '9,00']], 'NU_1_13DEZ2026_14DEZ2026.csv'));
  await notice.waitFor();
  await where.selectOption({label: 'Escolha a conta'});
  await start('Importar 1 lançamento').click();
  await dialog.getByText('1 lançamento importado.').waitFor();
  await does(PUT, '14/12').selectOption({label: 'Criar novo lançamento'});
  await start('Importar 1 lançamento').waitFor();
  assert.equal(await notice.count(), 0);
  await dialog.getByRole('button', {name: /^(Cancelar|Concluir)$/}).click();
  await dialog.waitFor({state: 'hidden'});
  // Neither when it is there with another description, as a bill that was paid.
  await add('transactions', {type: 'expense', description: 'Aluguel do galpão', amount: 71, due_date: '2026-12-16', status: 'paid', paid_at: '2026-12-16T12:00:00Z', account_id: await idOf('Banco')});
  await page.reload();
  await page.getByRole('button', {name: 'Lançamentos', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await open();
  await dialog.locator('input[type="file"]').setInputFiles(statement([['16/12/2026', 'PIX ENVIADO', '71,00']], 'NU_1_16DEZ2026_16DEZ2026.csv'));
  await row('PIX ENVIADO', '16/12').getByText(/Aluguel do galpão/).waitFor();
  assert.equal(await notice.count(), 0);
  passed('what is already recorded is not offered to another account');

  assert.deepEqual([outside, unknown, pageErrors], [[], [], []]);
  console.log(JSON.stringify({scenarios: results, passed: true}));
} catch (error) {
  console.error(JSON.stringify({passed: results, outside, unknown, pageErrors}));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
  await database?.db.close();
  await fs.rm(artifacts, {recursive: true, force: true});
}
