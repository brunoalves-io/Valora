// JavaScript · the payment of the bill of a card in "Importar extrato" and in Conciliação, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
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
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-card-payment-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'card-payment-fixture-key';
const port = 4189, address = `http://127.0.0.1:${port}`;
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
  const bank = await add('financial_accounts', {name: 'Banco', kind: 'checking', opening_balance: 5000}), cash = await add('financial_accounts', {name: 'Caixa', kind: 'cash', opening_balance: 0});
  const nu = await add('credit_cards', {name: 'Nubank', credit_limit: 9000, closing_day: 28, due_day: 5, default_payment_account_id: bank});
  const blue = await add('credit_cards', {name: 'Azul', credit_limit: 9000, closing_day: 10, due_day: 20, default_payment_account_id: cash});
  const buy = (credit_card_id, description, amount, due_date, paid) => add('transactions', {type: 'expense', description, amount, due_date, credit_card_id, ...(paid && {status: 'paid', paid_at: `${paid[0]}T12:00:00Z`, account_id: paid[1]})});
  await buy(nu, 'Tinta', 100.1, '2026-11-05');
  await buy(nu, 'Pincel', 50.2, '2026-11-05');
  await buy(nu, 'Lixa', 80, '2026-10-05', ['2026-10-09', bank]);
  await buy(blue, 'Gasolina', 300, '2026-11-20');
  await buy(blue, 'Pedágio', 90, '2026-10-20', ['2026-10-20', cash]);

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
  const shot = async name => { if (process.env.VALORA_QA_SHOTS) await page.screenshot({path: path.join(process.env.VALORA_QA_SHOTS, `card-payment-${name}.png`)}); };
  const dialog = page.getByRole('dialog', {name: 'Importar extrato'});
  const open = async () => { await page.getByRole('button', {name: 'Importar extrato'}).click(); await dialog.waitFor(); await dialog.getByLabel('Conta ou caixa').selectOption({label: 'Banco'}); };
  const statement = lines => ({name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...lines.map(([date, text, amount]) => `${date};${text};-${amount}`)].join('\n'))});
  const choose = lines => dialog.locator('input[type="file"]').setInputFiles(statement(lines));
  const start = name => dialog.getByRole('button', {name, exact: true}).and(page.locator(':enabled'));
  const row = (text, day) => dialog.locator('tbody tr').filter({has: page.getByText(text, {exact: true})}).filter({hasText: day});
  const told = async (text, day) => spaces(await row(text, day).innerText()).replace(/\s+/g, ' ');
  const does = (text, day) => row(text, day).getByRole('combobox');
  const chosen = async (text, day) => (await does(text, day).locator('option:checked').innerText()).trim();
  const enters = (text, day) => row(text, day).getByRole('checkbox').isChecked();
  const bill = async (card, due) => (await query(`select status, to_char(paid_at at time zone 'UTC', 'YYYY-MM-DD') as day, account_id as account, count(*)::int as items from transactions where credit_card_id = $1 and due_date = $2 group by 1, 2, 3 order by 1`, [card, due]));
  const expenses = async () => (await query(`select description, amount::float from transactions where credit_card_id is null order by description`)).map(({description, amount}) => `${description} ${amount}`);
  const FATURA = 'Pagamento de fatura';

  // 1. Each payment finds its bill: open, already paid, with another amount, paid somewhere else, or none.
  const lines = [['05/11/2026', FATURA, '150,30'], ['06/10/2026', FATURA, '80,00'], ['20/11/2026', 'PAGTO CARTAO CREDITO', '280,00'], ['21/10/2026', FATURA, '90,00'], ['10/08/2026', FATURA, '33,00'], ['07/11/2026', 'MERCADO', '12,00'], ['07/11/2026', 'PAGTO FATURA CLARO', '60,00']];
  await open();
  await choose(lines);
  await start('Importar 3 lançamentos').waitFor();
  assert.equal(await chosen(FATURA, '05/11/2026'), 'Dar baixa em Fatura Nubank · vencimento 05/11/2026');
  assert.match(await told(FATURA, '05/11/2026'), /Paga todas as compras da fatura\. A baixa fica em 05\/11\/2026\./);
  assert.match(await told(FATURA, '06/10/2026'), /Já existe nesta conta É “Fatura Nubank”, com vencimento 05\/10\/2026, já paga em Cartões\./);
  assert.ok(await row(FATURA, '06/10/2026').getByRole('checkbox').isDisabled());
  assert.match(await told('PAGTO CARTAO CREDITO', '20/11/2026'), /Revisar .*“Fatura Azul”, com vencimento 20\/11\/2026, está em R\$ 300,00 no Valora, e o banco pagou R\$ 280,00\./);
  assert.match(await told(FATURA, '21/10/2026'), /Revisar .*“Fatura Azul”, com vencimento 20\/10\/2026, já está paga em Caixa em 20\/10\/2026, com este valor\./);
  assert.match(await told(FATURA, '10/08/2026'), /Revisar .*Parece o pagamento da fatura de um cartão\./);
  assert.deepEqual([await does('MERCADO', '07/11').count(), await does('PAGTO FATURA CLARO', '07/11').count(), await enters('MERCADO', '07/11'), await enters(FATURA, '10/08/2026')], [0, 0, true, false]);
  await dialog.getByText('1 com baixa · 3 para revisar').waitFor();
  await shot('1-review');
  passed('each payment finds its bill, and the ones in doubt wait');

  // 2. Created on purpose, it says what that does. The bill is paid on the day of the bank, with all its purchases.
  await does(FATURA, '10/08/2026').selectOption({label: 'Criar novo lançamento'});
  assert.match(await told(FATURA, '10/08/2026'), /Se as compras da fatura já estão em Cartões, elas contam duas vezes\./);
  await start('Importar 4 lançamentos').click();
  await dialog.getByText('4 lançamentos importados, com baixa em 1 fatura de cartão.').waitFor();
  assert.deepEqual(await bill(nu, '2026-11-05'), [{status: 'paid', day: '2026-11-05', account: bank, items: 2}]);
  assert.deepEqual([await bill(blue, '2026-11-20'), await bill(blue, '2026-10-20'), await bill(nu, '2026-10-05')].map(([{status, day}]) => [status, day]), [['pending', null], ['paid', '2026-10-20'], ['paid', '2026-10-09']]);
  assert.deepEqual(await expenses(), ['MERCADO 12', 'PAGTO FATURA CLARO 60', 'Pagamento de fatura 33']);
  passed('the bill is paid once, on the day of the bank, and no expense repeats it');

  // 3. The same file again: nothing new, and nothing to be paid twice.
  await choose(lines);
  await dialog.getByText('2 para revisar', {exact: true}).waitFor();
  assert.ok(await dialog.getByRole('button', {name: 'Importar lançamentos', exact: true}).isDisabled());
  assert.match(await told(FATURA, '05/11/2026'), /Já existe nesta conta É “Fatura Nubank”/);
  assert.deepEqual((await expenses()).length, 3);
  passed('the same file again pays nothing twice');

  // 4. A bank slip does not say what it paid: only the amount tells, and the person decides.
  await buy(nu, 'Escada', 410, '2026-12-05');
  await choose([['04/12/2026', 'PAGTO ELETRON COBRANCA ITAU', '410,00'], ['04/12/2026', 'LOJA DE FERRAGENS', '410,00']]);
  await start('Importar 1 lançamento').waitFor();
  assert.match(await told('PAGTO ELETRON COBRANCA ITAU', '04/12'), /Revisar .*“Fatura Nubank”, com vencimento 05\/12\/2026, está em aberto com este valor\. Se for ela, escolha a baixa\./);
  assert.equal(await does('LOJA DE FERRAGENS', '04/12').count(), 0);
  await dialog.getByLabel('Selecionar LOJA DE FERRAGENS').uncheck();
  await does('PAGTO ELETRON COBRANCA ITAU', '04/12').selectOption({label: 'Dar baixa em Fatura Nubank · vencimento 05/12/2026'});

  // A purchase that comes in meanwhile makes it another bill: nothing is paid.
  await buy(nu, 'Balde', 15, '2026-12-05');
  await start('Importar 1 lançamento').click();
  await dialog.getByText(/nenhum lançamento entrou\. “PAGTO ELETRON COBRANCA ITAU” não entrou: “Fatura Nubank” mudou/).waitFor();
  assert.deepEqual(await bill(nu, '2026-12-05'), [{status: 'pending', day: null, account: null, items: 2}]);
  assert.ok(!(await enters('PAGTO ELETRON COBRANCA ITAU', '04/12')));
  passed('a bill that changed meanwhile is not paid');

  // A slip of the amount of a bill already paid here does not settle another bill by itself.
  await add('transactions', {type: 'expense', description: 'Seguro da loja', amount: 80, due_date: '2026-10-06', account_id: bank});
  await choose([['06/10/2026', 'PAGTO ELETRON COBRANCA ITAU', '80,00']]);
  await row('PAGTO ELETRON COBRANCA ITAU', '06/10').getByText('Revisar', {exact: true}).waitFor(); // the file before has one to review too
  assert.match(await told('PAGTO ELETRON COBRANCA ITAU', '06/10'), /“Fatura Nubank”, com vencimento 05\/10\/2026, já está paga nesta conta em 09\/10\/2026, com este valor\./);
  passed('the slip of a bill already paid does not settle another one');

  // 5. Paid, and only the answer is lost: read again, it is there.
  await choose([['04/12/2026', FATURA, '425,00']]);
  await start('Importar 1 lançamento').waitFor();
  broken = ({method, name}) => method === 'PATCH' && name === 'transactions' ? 'lost' : undefined;
  await start('Importar 1 lançamento').click();
  await dialog.getByText('A importação foi interrompida. 1 lançamento já entrou e aparece como “Já existe nesta conta”.').waitFor();
  broken = () => undefined;
  assert.deepEqual(await bill(nu, '2026-12-05'), [{status: 'paid', day: '2026-12-04', account: bank, items: 2}]);
  assert.match(await told(FATURA, '04/12'), /Já existe nesta conta/);
  passed('a bill paid with the answer lost is not paid again');

  // 6. With the cards unread, nothing goes in.
  broken = ({method, name}) => method === 'GET' && name === 'credit_cards' ? 'refused' : undefined;
  await choose([['04/12/2026', FATURA, '1,00']]);
  await dialog.getByText('Não foi possível conferir o que já está nesta conta.', {exact: false}).waitFor();
  broken = () => undefined;
  await start('Conferir de novo').click();
  await dialog.getByText('1 para revisar', {exact: true}).waitFor();
  passed('nothing is imported without having read the cards');

  // An ordinary bill of the same day and amount does not take the place of the one of the card. Paid with another line,
  // the bill is no longer said to be open.
  await buy(blue, 'Óleo', 64, '2026-12-20');
  await add('transactions', {type: 'expense', description: 'Aluguel da sala', amount: 64, due_date: '2026-12-20', account_id: bank});
  await choose([['20/12/2026', FATURA, '64,00'], ['21/12/2026', 'Pagamento de boleto', '64,00']]);
  await dialog.getByText('2 para revisar', {exact: true}).waitFor();
  assert.match(await told(FATURA, '20/12'), /Revisar .*“Fatura Azul”, com vencimento 20\/12\/2026, está em aberto com este valor\./);
  assert.deepEqual((await does(FATURA, '20/12').locator('option').allInnerTexts()).filter(text => /Dar baixa/.test(text)).map(text => text.split(' · ')[0].trim()).sort(), ['Dar baixa em Aluguel da sala', 'Dar baixa em Fatura Azul']);
  await does('Pagamento de boleto', '21/12').selectOption({label: 'Dar baixa em Fatura Azul · vencimento 20/12/2026 · prevista em Caixa'});
  await start('Importar 1 lançamento').click();
  await dialog.getByText('1 lançamento importado, com baixa em 1 fatura de cartão.').waitFor();
  assert.match(await told(FATURA, '20/12'), /“Fatura Azul”, com vencimento 20\/12\/2026, já está paga nesta conta em 21\/12\/2026, com este valor\./);
  assert.deepEqual(await query(`select status from transactions where description = 'Aluguel da sala'`), [{status: 'pending'}]);
  passed('an ordinary bill of the same amount does not take the place of the one of the card');
  await dialog.getByRole('button', {name: /^(Cancelar|Concluir)$/}).click();
  await dialog.waitFor({state: 'hidden'});

  // 7. In Conciliação the line waits too, instead of being created.
  await page.getByRole('button', {name: 'Conciliação', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await page.getByRole('heading', {level: 1, name: /Concilia/}).waitFor();
  await page.locator('main select').first().selectOption({label: 'Banco'});
  await page.locator('input[type="file"]').first().setInputFiles(statement([['04/12/2026', FATURA, '77,00'], ['04/12/2026', 'PADARIA', '9,00'], ['05/11/2026', 'MERCADINHO', '50,20'], ['20/12/2026', 'PAGTO CARTAO CREDITO', '64,00'], ['07/11/2026', 'PAGTO FATURA AZUL', '12,00']]));
  const choice = text => page.getByLabel(`O que fazer com ${text}`);
  await choice(FATURA).waitFor();
  // The purchase of 50,20 was paid that day, with its bill: it is not the line of the shop. The rent is not the bill.
  assert.deepEqual(await Promise.all([FATURA, 'PADARIA', 'MERCADINHO', 'PAGTO CARTAO CREDITO', 'PAGTO FATURA AZUL'].map(text => choice(text).inputValue())), ['__review__', '__new__', '__new__', '__review__', '__review__']);
  // An entry already paid with the same day and amount, and nothing else in common, is not that bill either.
  await page.getByText(/“MERCADO” já está pago em 07\/11\/2026, com este valor\..*veja a fatura em Cartões antes de criar outro/).waitFor();
  await page.getByText(/Parece o pagamento da fatura de um cartão\..*Ignorar movimentação.*Se não estão, crie o lançamento/).waitFor();
  await page.getByText(/Ignorar movimentação.*Se não estão, escolha a baixa ou crie o lançamento/).waitFor();
  await shot('7-reconciliation');
  passed('in Conciliação the payment of a bill waits for the person');

  // 8. Without any card there is no bill of one: the line goes in as any other.
  await query('delete from transactions where credit_card_id is not null');
  await query('delete from credit_cards');
  await page.getByRole('button', {name: 'Lançamentos', exact: false}).and(page.locator('nav button, aside button')).first().click();
  await open();
  await choose([['04/12/2026', FATURA, '1,00']]);
  await start('Importar 1 lançamento').waitFor();
  assert.equal(await does(FATURA, '04/12').count(), 0);
  passed('without cards nothing is asked');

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
