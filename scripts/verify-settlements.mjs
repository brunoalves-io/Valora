// JavaScript · settling a bill, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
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
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-settlements-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'settlements-fixture-key';
const port = 4181, address = `http://127.0.0.1:${port}`;
const file = '20261229120000_bill_settlements.sql', lock = '20261229180000_part_amount.sql';
const ana = '11111111-1111-4111-8111-111111111111', rui = '33333333-3333-4333-8333-333333333333', bia = '55555555-5555-4555-8555-555555555555';
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  assert(names.includes(file), `${file} is missing`);
  await migrate(names.slice(0, names.indexOf(file)));
  // This version of the app also reads the transfers, whose file comes after these.
  await db.exec('alter table public.transactions add column transfer_id uuid');

  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values, user = ana) => (await as(user, tx => tx.query(sql, values))).rows;
  await query(`insert into auth.users (id, email) values ($1, 'ana@example.invalid'), ($2, 'rui@example.invalid'), ($3, 'bia@example.invalid')`, [ana, rui, bia]);
  await act(`select create_company_with_owner('Oficina de teste')`);
  const [{id: company_id}] = await query('select id from companies');
  await query(`insert into company_members (company_id, user_id, role) values ($1, $2, 'viewer')`, [company_id, rui]);
  await act(`select create_company_with_owner('Outra empresa')`, [], bia);
  const [{day: today, now}] = await query(`select current_date::text as day, now() as now`);
  const day = async days => (await query('select ($1::date + $2::int)::text as day', [today, days]))[0].day;
  const written = date => date.split('-').reverse().join('/');
  const [{id: bank}] = await act(`update financial_accounts set name = 'Banco' where company_id = $1 returning id`, [company_id]);
  const [{id: till}] = await act(`insert into financial_accounts (company_id, name, kind) values ($1, 'Caixa', 'cash') returning id`, [company_id]);
  const [{id: strange}] = await query('select id from financial_accounts where company_id <> $1', [company_id]);
  const due = await day(-5);
  const bill = async (description, amount, type = 'expense', more = {}) => {
    const data = {company_id, type, description, amount, due_date: due, account_id: bank, ...more}, keys = Object.keys(data);
    return (await act(`insert into transactions (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  /** Every entry whose name starts so: what it is worth, how it is, on what day and where it was paid. */
  const entries = async name => (await query(`select t.description, t.amount::float8 as amount, t.status, (t.paid_at at time zone 'UTC')::date::text as day, a.name as account
    from transactions t left join financial_accounts a on a.id = t.account_id where t.description like $1 || '%' order by t.status desc, t.amount`, [name])).map(Object.values);
  const kept = async () => (await query('select count(*)::int as total from transaction_settlements'))[0].total;

  // 1. The app on a database that does not have the file yet.
  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  let answer = await createApi(database, unknown);
  let broken = () => undefined, requests = [];
  async function signIn(user) {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'UTC'});
    await context.clock.setFixedTime(now);
    await context.route('**/*', async route => {
      const request = route.request(), {hostname, pathname} = new URL(request.url());
      if (hostname === '127.0.0.1') return route.continue();
      if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
      const asked = {method: request.method(), name: pathname.split('/').pop(), sent: request.postDataJSON(), one: /[?&]id=eq\./.test(request.url())};
      requests.push(asked);
      const reply = () => answer(request, user);
      const given = await broken(asked, reply) ?? await reply();
      await (given === 'lost' ? route.abort() : route.fulfill(given)).catch(() => {});
    });
    await context.addInitScript(id => {
      const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-02T12:00:00Z'}}));
    }, user);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(address);
    await page.getByRole('heading', {level: 1}).first().waitFor();
    return page;
  }

  await bill('Aluguel', 100);
  await bill('Luz', 80, 'expense', {account_id: null});
  const page = await signIn(ana);
  const open = async name => {
    await page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: new RegExp(`^${name}(,|$)`)}).click();
    await page.getByRole('heading', {level: 1, name}).waitFor();
    await page.locator('.loading-state').waitFor({state: 'detached'});
  };
  const row = name => page.getByRole('row').filter({hasText: name});
  const dialog = page.getByRole('dialog');
  const said = text => page.getByText(text).first().waitFor();
  const paying = async (name, label = 'Marcar como pago') => { await row(name).first().getByRole('button', {name: label, exact: true}).click(); await dialog.waitFor(); };
  const confirm = () => dialog.locator('.dialog-actions button').last().click();
  const gone = () => dialog.waitFor({state: 'detached'});
  const amount = value => dialog.getByLabel(/^Valor (pago|recebido)/).fill(value);
  const on = async date => { await dialog.getByLabel(/^Data do/).fill(written(date)); await dialog.getByLabel(/^Data do/).press('Tab'); };
  const tab = name => page.getByRole('group', {name: 'Situação'}).getByRole('button', {name}).click();

  await open('Contas a pagar');
  await paying('Aluguel');
  await amount('40');
  await confirm();
  await said(/Pagamento parcial, juros e desconto ainda não foram ativados/);
  assert.deepEqual(await entries('Aluguel'), [['Aluguel', 100, 'pending', null, 'Banco']]);
  await amount('100,00');
  await on(await day(-3));
  await confirm();
  await gone();
  assert.deepEqual(await entries('Aluguel'), [['Aluguel', 100, 'paid', await day(-3), 'Banco']]);
  // Without an account and with two to choose from, one has to be chosen.
  await paying('Luz');
  await confirm();
  assert.equal(await dialog.getByLabel('Conta / caixa').evaluate(select => select.validity.valueMissing), true);
  await dialog.getByLabel('Conta / caixa').selectOption({label: 'Caixa'});
  await confirm();
  await gone();
  assert.deepEqual(await entries('Luz'), [['Luz', 80, 'paid', today, 'Caixa']]);
  await tab('Pagas');
  await row('Aluguel').getByText(`Pago em ${written(await day(-3))}`).waitFor();
  await row('Aluguel').getByRole('button', {name: 'Desfazer baixa'}).click();
  await page.getByRole('alertdialog').getByRole('button', {name: 'Desfazer baixa'}).click();
  await page.getByRole('alertdialog').waitFor({state: 'detached'});
  assert.deepEqual(await entries('Aluguel'), [['Aluguel', 100, 'pending', null, 'Banco']]);
  passed('banco sem o arquivo: a baixa no valor cheio tem data e conta, pode ser desfeita, e o resto diz que falta ativar');

  // 2. The file, which may be pasted twice, and who may use it.
  const ready = [{resultado: 'Pronto: baixa com data, valor parcial, juros e desconto ativada.'}];
  assert.deepEqual([await migrate([file]), await migrate([file])], [ready, ready]);
  assert.deepEqual([await migrate([lock]), await migrate([lock])], Array(2).fill([{resultado: 'Pronto: o valor de uma parte paga não muda.'}]));
  await migrate(names.slice(names.indexOf(lock) + 1));
  answer = await createApi(database, unknown);
  const at = async id => (await query('select updated_at::text as at from transactions where id = $1', [id]))[0]?.at;
  let serial = 0;
  const request = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
  const pay = async (id, value, {rest = false, account = bank, when = `${due}T12:00:00Z`, key = request(), stamp, user} = {}) =>
    (await act('select settle_transaction($1, $2, $3, $4, $5, $6, $7) as id', [id, stamp ?? await at(id), key, when, account, value, rest], user))[0].id;
  const gas = await bill('Gás', 100);
  await assert.rejects(pay(gas, 40, {rest: true, user: rui}), /Not authorized/);
  await assert.rejects(pay(gas, 40, {rest: true, user: bia}), /Bill not found/);
  await assert.rejects(pay(gas, 40, {rest: true, account: strange}), /Invalid account/);
  await assert.rejects(pay(gas, 100, {rest: true}), /Invalid settlement amount/);
  for (const wrong of [0, -5, 10.005, null]) await assert.rejects(pay(gas, wrong), /Invalid settlement amount/);
  await assert.rejects(pay(gas, 90, {when: `${await day(3)}T12:00:00Z`}), /Invalid settlement date/);
  await assert.rejects(pay(gas, 90, {stamp: '2026-01-01T00:00:00Z'}), /Bill changed/);
  const [{id: cardId}] = await act(`insert into credit_cards (company_id, name, closing_day, due_day) values ($1, 'Azul', 1, 10) returning id`, [company_id]);
  const bought = await bill('Compra', 30, 'expense', {credit_card_id: cardId});
  await assert.rejects(pay(bought, 20), /Card purchases/);
  await query('update financial_accounts set active = false where id = $1', [till]);
  await assert.rejects(pay(gas, 90, {account: till}), /Invalid account/);
  await query('update financial_accounts set active = true where id = $1', [till]);
  for (const sql of ['delete from transaction_settlements', `insert into transaction_settlements select * from transaction_settlements`, 'update transaction_settlements set settled_amount = 1'])
    await assert.rejects(act(sql), /permission denied/);
  await assert.rejects(db.transaction(async tx => { await tx.exec('set local role anon'); await tx.query('select settle_transaction(null, null, null, null, null, null, null)'); }), /permission denied/);
  assert.equal(await kept(), 0);
  passed('arquivo: pode ser colado duas vezes, e só quem edita a empresa registra, com valores, dia e conta válidos');

  // 3. Parts, sent twice, undone, deleted and reopened by any version of the app.
  const key = request(), was = await at(gas);
  const [{id: tag}] = await act(`insert into transaction_tags (company_id, name) values ($1, 'Casa') returning id`, [company_id]);
  await act('insert into transaction_tag_links (company_id, transaction_id, tag_id) values ($1, $2, $3)', [company_id, gas, tag]);
  const part = await pay(gas, 40, {rest: true, key});
  assert.equal(await pay(gas, 40, {rest: true, key, stamp: was}), part); // the answer was lost
  assert.deepEqual(await entries('Gás'), [['Gás', 60, 'pending', null, 'Banco'], ['Gás (pagamento parcial)', 40, 'paid', due, 'Banco']]);
  assert.equal((await query('select 1 from transaction_tag_links where transaction_id = $1', [part])).length, 1);
  // The version 1.0.58 does not know the parts. The rest of the entry can change, and so can the amount of any other.
  await assert.rejects(act('update transactions set amount = 45 where id = $1', [part]), /Amount of a part cannot change/);
  await act(`update transactions set amount = 40, paid_at = paid_at, description = description where id = $1`, [part]);
  const second = await pay(gas, 0.1, {rest: true});
  assert.deepEqual((await entries('Gás'))[0].slice(0, 3), ['Gás', 59.9, 'pending']);
  await act('delete from transactions where id = $1', [second]);
  assert.deepEqual((await entries('Gás'))[0].slice(0, 3), ['Gás', 60, 'pending']);
  assert.deepEqual(await act('select * from transaction_settlements', [], bia), []);
  assert.equal((await act('select * from transaction_settlements', [], rui)).length, 1);
  // The rest, with interest. Then as an older version of the app opens it again: with the amount its form had.
  await pay(gas, 63.5);
  assert.deepEqual(await entries('Gás'), [['Gás (pagamento parcial)', 40, 'paid', due, 'Banco'], ['Gás', 63.5, 'paid', due, 'Banco']]);
  await act(`update transactions set status = 'pending', paid_at = null, amount = 63.5 where id = $1`, [gas]);
  assert.deepEqual((await entries('Gás'))[0].slice(0, 3), ['Gás', 60, 'pending']);
  // With the bill closed, a part that is opened again is a bill of its own.
  await pay(gas, 55);
  await act(`update transactions set status = 'pending', paid_at = null where id = $1`, [part]);
  assert.deepEqual(await entries('Gás'), [['Gás', 40, 'pending', null, 'Banco'], ['Gás', 55, 'paid', due, 'Banco']]);
  assert.equal(await kept(), 1);
  // Bill and part deleted together, and a bill deleted before its part.
  await act(`delete from transactions where description = 'Gás'`);
  const both = await bill('Água', 10);
  const bothPart = await pay(both, 4, {rest: true});
  await assert.rejects(act('select return_part_to_bill($1, $2)', [bothPart, await at(bothPart)], rui), /Not authorized/);
  assert.equal((await act('select return_part_to_bill($1, $2) as done', [bothPart, await at(bothPart)], bia))[0].done, false);
  await act(`delete from transactions where description like 'Água%'`);
  assert.deepEqual([await entries('Água'), await kept()], [[], 0]);
  const lonely = await bill('Água', 10);
  await pay(lonely, 4, {rest: true});
  await act('delete from transactions where id = $1', [lonely]);
  assert.deepEqual(await entries('Água'), [['Água (pagamento parcial)', 4, 'paid', due, 'Banco']]);
  await act(`delete from transactions where description like 'Água%'`);
  assert.deepEqual([await entries('Água'), await kept()], [[], 0]);
  // Settled at the last moment on another computer, the bill cannot take the part back: nothing is lost.
  const late = await bill('Água', 10), latePart = await pay(late, 4, {rest: true});
  await pay(late, 6.5);
  assert.equal((await act('select return_part_to_bill($1, $2) as done', [latePart, await at(latePart)]))[0].done, false);
  assert.equal((await entries('Água')).length, 2);
  await act(`delete from transactions where description like 'Água%'`);

  // In the closing of a month, what was paid after it counts for what was owed then, and not with the interest.
  const [{month, inMonth}] = await query(`select (date_trunc('month', $1::date) - interval '1 month')::date::text as month, (date_trunc('month', $1::date) - interval '3 days')::date::text as "inMonth"`, [today]);
  const [{id: cat}] = await act(`insert into categories (company_id, name, type) values ($1, 'Energia', 'expense') returning id`, [company_id]);
  await act(`insert into financial_budgets (company_id, period_start, scope, category_id, amount) values ($1, $2, 'category', $3, 100)`, [company_id, month, cat]);
  const closing = async () => (await act('select get_monthly_close_preview($1, $2) as p', [company_id, month]))[0].p;
  const owing = await bill('Energia', 100, 'expense', {due_date: inMonth, category_id: cat});
  const open28 = await closing();
  await pay(owing, 110, {when: `${today}T12:00:00Z`});
  assert.deepEqual(await closing(), open28);
  await act(`delete from transactions where description = 'Energia'`);
  passed('parte, juros e desconto: a soma nunca muda, a resposta perdida não repete, e desfazer devolve o valor');

  // A recurrence goes on from its bill, and does not create the paid part again.
  const [{id: rule}] = await act(`insert into recurring_rules (company_id, type, description, amount, frequency, start_date, next_due_date) values ($1, 'expense', 'Internet', 50, 'monthly', current_date, current_date) returning id`, [company_id]);
  await act('select materialize_recurring_transactions($1, current_date + 40)', [company_id]);
  const [{id: web}] = await query('select id from transactions where recurring_rule_id = $1 order by due_date limit 1', [rule]);
  await pay(web, 20, {rest: true, when: `${today}T12:00:00Z`});
  const before = await entries('Internet');
  await act('select materialize_recurring_transactions($1, current_date + 40)', [company_id]);
  assert.deepEqual(await entries('Internet'), before);
  await act('delete from recurring_rules where id = $1', [rule]);
  await act(`delete from transactions where description like 'Internet%'`);
  // What was planned and what was paid are the same total in the closing.
  await act('select get_monthly_close_preview($1, $2)', [company_id, `${today.slice(0, 7)}-01`]);
  passed('recorrência: a parte paga não é criada de novo');

  // 4. The screens.
  await bill('Oficina', 1000);
  await bill('Reforma', 300);
  await bill('Venda', 200, 'income');
  await page.reload();
  await open('Contas a pagar');
  await tab('Pendentes');
  await paying('Oficina');
  await page.screenshot({path: path.join(artifacts, 'baixa.png')});
  await page.keyboard.type('12'); // takes the place of what was there
  assert.equal(await dialog.getByLabel('Valor pago').inputValue(), '12');
  // Back from another window, the next key does not erase it.
  await dialog.getByLabel('Valor pago').evaluate(input => { input.blur(); input.focus(); });
  await page.keyboard.type('5');
  assert.equal((await dialog.getByLabel('Valor pago').inputValue()).length, 3);
  await amount('abc');
  await confirm();
  await said('Informe quanto foi pago.');
  await amount('400');
  await dialog.getByText('A conta continua em aberto com R$ 600,00, no mesmo vencimento.').waitFor();
  await page.screenshot({path: path.join(artifacts, 'baixa-parcial.png')});
  await on(await day(2));
  await confirm();
  assert.equal(await dialog.getByLabel(/^Data do/).evaluate(input => input.checkValidity()), false);
  await on(await day(-1));
  // The answer is lost after it was saved, twice. Pressed again, it is the same payment.
  let lost = 2;
  broken = async ({name}, reply) => { if (name === 'settle_transaction' && lost-- > 0) { await reply(); return 'lost'; } };
  await confirm();
  await said(/Não foi possível confirmar com o servidor/);
  await confirm();
  await page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-busy]'));
  await confirm();
  await gone();
  broken = () => undefined;
  assert.deepEqual(await entries('Oficina'), [['Oficina', 600, 'pending', null, 'Banco'], ['Oficina (pagamento parcial)', 400, 'paid', await day(-1), 'Banco']]);
  await row('Oficina').getByText('Já pagos R$ 400,00 de R$ 1.000,00').waitFor();
  await page.screenshot({path: path.join(artifacts, 'lista.png')});

  // Paid again before the list was read, the same bill takes a second part.
  await bill('Cortina', 90);
  await open('Contas a receber');
  await open('Contas a pagar');
  await paying('Cortina');
  await amount('10');
  let free;
  const held = new Promise(resolve => { free = resolve; });
  broken = async ({method, name, one}) => { if (method === 'GET' && name === 'transactions' && !one) await held; };
  await confirm();
  await gone();
  await paying('Cortina');
  await amount('20');
  await confirm();
  await gone();
  free();
  broken = () => undefined;
  await row('Cortina').getByText('Já pagos R$ 30,00 de R$ 90,00').waitFor();
  assert.deepEqual((await entries('Cortina')).map(([, value, status]) => [value, status]), [[60, 'pending'], [10, 'paid'], [20, 'paid']].sort((a, b) => b[1].localeCompare(a[1])  || a[0] - b[0]));

  // Left open since yesterday, the screen gives today to what is paid now.
  await page.context().clock.setFixedTime(`${await day(1)}T12:00:00Z`);
  await page.getByRole('button', {name: 'Nova conta a pagar'}).click();
  await page.locator('form.form-panel').getByLabel('Situação').selectOption('paid');
  assert.equal(await page.locator('form.form-panel').getByLabel('Data do pagamento').inputValue(), written(await day(1)));
  await page.locator('form.form-panel').getByRole('button', {name: 'Cancelar'}).click();
  await page.context().clock.setFixedTime(now);

  // Closed without an answer, the list shows what was saved.
  await bill('Frete', 70);
  await open('Contas a receber');
  await open('Contas a pagar');
  await paying('Frete');
  lost = 1;
  broken = async ({method, name}, reply) => { if (method === 'PATCH' && name === 'transactions' && lost-- > 0) { await reply(); return 'lost'; } };
  await confirm();
  await said(/Não foi possível confirmar com o servidor/);
  await dialog.getByRole('button', {name: 'Cancelar'}).click();
  await row('Frete').waitFor({state: 'detached'});
  broken = () => undefined;

  await paying('Reforma');
  await amount('280');
  await dialog.getByLabel(/^Diferença de/).selectOption('discount');
  await dialog.getByText('A conta fica paga com R$ 20,00 de desconto.').waitFor();
  await confirm();
  await gone();
  await tab('Pagas');
  await row('Reforma').getByText('R$ 20,00 de desconto').waitFor();
  const undo = async name => {
    await row(name).getByRole('button', {name: 'Desfazer baixa'}).click();
    await page.getByRole('alertdialog').getByRole('button', {name: 'Desfazer baixa'}).click();
    await page.getByRole('alertdialog').waitFor({state: 'detached'});
  };
  await undo('Reforma');
  assert.deepEqual(await entries('Reforma'), [['Reforma', 300, 'pending', null, 'Banco']]);
  await undo('Oficina (pagamento parcial)');
  assert.deepEqual(await entries('Oficina'), [['Oficina', 1000, 'pending', null, 'Banco']]);

  // Paid from the wrong account, it is planned again for the right one.
  await bill('Pneu', 35);
  await open('Contas a receber');
  await open('Contas a pagar');
  await paying('Pneu');
  await dialog.getByLabel('Conta / caixa').selectOption({label: 'Caixa'});
  await confirm();
  await gone();
  await tab('Pagas');
  await row('Pneu').getByRole('button', {name: 'Desfazer baixa'}).click();
  const undoing = page.getByRole('alertdialog');
  assert.equal(await undoing.getByLabel('Conta prevista').locator('option:checked').textContent(), 'Caixa');
  await undoing.getByLabel('Conta prevista').selectOption({label: 'Banco'});
  await page.screenshot({path: path.join(artifacts, 'desfazer.png')});
  await undoing.getByRole('button', {name: 'Desfazer baixa'}).click();
  await undoing.waitFor({state: 'detached'});
  assert.deepEqual(await entries('Pneu'), [['Pneu', 35, 'pending', null, 'Banco']]);

  // The screen could not read that it is a part: it goes back to its bill all the same, and never becomes a second one.
  await bill('Muro', 100);
  await pay((await query(`select id from transactions where description = 'Muro'`))[0].id, 30, {rest: true});
  broken = async ({name}) => name === 'transaction_settlements' ? 'lost' : undefined;
  await page.reload();
  await open('Lançamentos');
  await row('Muro (pagamento parcial)').getByRole('button', {name: 'Editar'}).click();
  const form = page.locator('form.form-panel');
  await form.getByLabel('Situação').selectOption('pending');
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await said(/Não foi possível confirmar com o servidor/);
  broken = () => undefined;
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await said(/Este lançamento é parte de uma conta/);
  await form.getByRole('button', {name: 'Cancelar'}).click();
  assert.deepEqual(await entries('Muro'), [['Muro', 70, 'pending', null, 'Banco'], ['Muro (pagamento parcial)', 30, 'paid', due, 'Banco']]);
  await open('Contas a pagar');
  broken = async ({name}) => name === 'transaction_settlements' ? 'lost' : undefined;
  await page.reload();
  await open('Contas a pagar');
  await tab('Pagas');
  await row('Muro').getByRole('button', {name: 'Desfazer baixa'}).click();
  broken = () => undefined;
  await page.getByRole('alertdialog').getByRole('button', {name: 'Desfazer baixa'}).click();
  await page.getByRole('alertdialog').waitFor({state: 'detached'});
  assert.deepEqual(await entries('Muro'), [['Muro', 100, 'pending', null, 'Banco']]);

  await open('Contas a receber');
  await paying('Venda', 'Marcar como recebido');
  await amount('');
  await dialog.getByLabel('Valor recebido').evaluate(input => { input.required = false; });
  await confirm();
  await said('Informe quanto foi recebido.');
  await amount('210,50');
  await dialog.getByText('R$ 10,50 a mais que o valor da conta: entram como juros ou multa.').waitFor();
  await confirm();
  await gone();
  await tab('Recebidas');
  await row('Venda').getByText('R$ 10,50 de juros ou multa').waitFor();
  passed('telas: parte, desconto e juros, com o que cada uma faz escrito antes de confirmar, e desfazer');

  // Reconciled, it stays paid. Changed on another computer, nothing is done and the list shows it.
  const [{id: sale}] = await query(`select id from transactions where description = 'Venda'`);
  await act(`select reconcile_bank_statement_entry_v3($1, $2, $3, 'CSV', 'linha', $4, 'PIX', 210.5, 'income', null, 'manual', null, null)`, [company_id, bank, sale, today]);
  await undo('Venda');
  await said(/já foi conciliado com o extrato do banco/);
  await open('Contas a pagar');
  await paying('Reforma');
  await act(`update transactions set amount = 310, updated_at = clock_timestamp() where description = 'Reforma'`);
  await amount('100');
  await confirm();
  await gone();
  await said(/“Reforma” mudou em outro lugar/);
  await row('Reforma').getByText('R$ 310,00').waitFor();
  passed('conciliado não se desfaz, e o que mudou em outro computador não é gravado por cima');

  // 5. Lançamentos.
  await open('Lançamentos');
  const more = async (name, option) => {
    await row(name).first().getByRole('button', {name: /^Mais opções/}).click();
    await page.getByRole('menuitem', {name: option, exact: true}).click();
  };
  await more('Reforma', 'Marcar como pago');
  await amount('10');
  await confirm();
  await gone();
  await row('Reforma (pagamento parcial)').waitFor();
  await row('Reforma (pagamento parcial)').getByRole('button', {name: 'Editar'}).click();
  assert.equal(await page.locator('form.form-panel').getByLabel(/^Situação/).isDisabled(), true);
  const field = label => page.locator('form.form-panel').getByLabel(label).first();
  assert.equal(await field('Valor').isDisabled(), true);
  await field('Data da baixa').fill('');
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  assert.equal(await field('Data da baixa').evaluate(input => input.checkValidity()), false); // empty, it is not saved as the old one
  await field('Data da baixa').fill(written(await day(-2)));
  await field('Data da baixa').press('Tab');
  await page.screenshot({path: path.join(artifacts, 'editar-parte.png')});
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await page.locator('form.form-panel').waitFor({state: 'detached'});
  assert.deepEqual(await entries('Reforma'), [['Reforma', 300, 'pending', null, 'Banco'], ['Reforma (pagamento parcial)', 10, 'paid', await day(-2), 'Banco']]);
  // Paid meanwhile on another computer: the form takes that day, even if it had been taken to Pago and back.
  const insurance = await bill('Seguro', 45);
  await open('Contas e caixas');
  await open('Lançamentos');
  await row('Seguro').getByRole('button', {name: 'Editar'}).click();
  await field('Situação').selectOption('paid');
  await field('Situação').selectOption('pending');
  await field('Descrição').fill('Seguro da loja');
  await pay(insurance, 44, {when: `${await day(-4)}T12:00:00Z`});
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await said(/alterado em outro lugar/);
  assert.equal(await field('Data da baixa').inputValue(), written(await day(-4)));
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await page.locator('form.form-panel').waitFor({state: 'detached'});
  assert.deepEqual(await entries('Seguro'), [['Seguro da loja', 44, 'paid', await day(-4), 'Banco']]);
  await more('Reforma (pagamento parcial)', 'Excluir');
  await page.getByText('Se a conta ainda estiver em aberto, este valor volta para ela.').waitFor();
  await page.getByRole('alertdialog').getByRole('button', {name: 'Excluir lançamento'}).click();
  await row('Reforma (pagamento parcial)').waitFor({state: 'detached'});
  assert.deepEqual(await entries('Reforma'), [['Reforma', 310, 'pending', null, 'Banco']]);
  await row('Compra').first().getByRole('button', {name: /^Mais opções/}).click();
  assert.deepEqual(await page.getByRole('menuitem').filter({visible: true}).allTextContents(), ['Tags e anexos', 'Excluir']); // paid with its statement
  passed('Lançamentos: a mesma baixa pelo menu, a data pode ser corrigida, e excluir a parte devolve o valor');

  // 6. Conciliação: what the bank moved is not the amount of the bill.
  await act(`delete from transactions where description like 'Reforma%' or description like 'Venda%' or description like 'Oficina%'`);
  await query(`update transactions set status = 'cancelled' where status = 'pending'`);
  const [{id: joao}] = await act(`insert into business_partners (company_id, name, kind) values ($1, 'João Pereira', 'supplier') returning id`, [company_id]);
  await bill('Aluguel novo', 1000);
  await bill('Energia', 100);
  await bill('Pintura', 300, 'expense', {partner_id: joao});
  await bill('Mensalidade', 200, 'income', {account_id: null});
  const does = name => page.getByLabel(`O que fazer com ${name}`), missing = name => page.getByLabel(new RegExp(`que faltam para .* em ${name}$`));
  const save = page.locator('.reconciliation-confirm button.primary');
  let files = 0;
  const statement = async (...lines) => {
    await open('Contas e caixas');
    await open('Conciliação bancária');
    await page.getByLabel('Conta ou caixa').selectOption({label: 'Banco'});
    await page.locator('input[type="file"]').setInputFiles({name: `extrato${++files}.csv`, mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...lines.map(([text, value]) => `${written(today)};${text};${value.toFixed(2).replace('.', ',')}`)].join('\n'))});
    await does(lines.at(-1)[0]).waitFor();
  };
  const choose = async (name, label) => does(name).selectOption(await does(name).locator('option').filter({hasText: label}).getAttribute('value'));
  const matched = async () => (await query(`select r.statement_description as line, t.description as entry, t.amount::float8 as amount, t.status from bank_reconciliations r join transactions t on t.id = r.transaction_id where r.statement_reference <> 'linha' order by 1`)).map(Object.values);
  await statement(['PAGTO ALUGUEL NOVO', -400], ['ENEL ENERGIA', -102.5], ['PIX ENVIADO JOAO PEREIRA', -280], ['PIX RECEBIDO', 190], ['PADARIA', -12]);
  // Nothing is chosen for the person. The one with nothing in common but a close amount is only offered.
  assert.deepEqual(await Promise.all(['PAGTO ALUGUEL NOVO', 'ENEL ENERGIA', 'PIX ENVIADO JOAO PEREIRA', 'PIX RECEBIDO', 'PADARIA'].map(name => does(name).inputValue())), ['__review__', '__review__', '__review__', '__new__', '__new__']);
  await page.getByText('Há conta em aberto parecida, com outro valor.').first().waitFor();
  await choose('PAGTO ALUGUEL NOVO', 'Dar baixa em Aluguel novo, de R$ 1.000,00');
  await choose('ENEL ENERGIA', 'Dar baixa em Energia, de R$ 100,00');
  await choose('PIX ENVIADO JOAO PEREIRA', 'Dar baixa em Pintura');
  await choose('PIX RECEBIDO', 'Dar baixa em Mensalidade');
  await page.getByText(/com R\$\s2,50 de juros ou multa\./).waitFor();
  assert.equal(await missing('ENEL ENERGIA').count(), 0);
  await missing('PIX ENVIADO JOAO PEREIRA').selectOption('discount');
  assert.equal(await missing('PAGTO ALUGUEL NOVO').inputValue(), 'open');
  await page.getByText(/“Aluguel novo”, de R\$\s1\.000,00, .* Faltam R\$\s600,00\./).waitFor();
  await page.locator('.reconciliation-list').screenshot({path: path.join(artifacts, 'conciliacao.png')});
  // The answer is lost after the part was saved: it is found, and not paid again.
  lost = 1;
  broken = async ({name}, reply) => { if (name === 'settle_transaction' && lost-- > 0) { await reply(); return 'lost'; } };
  await save.click();
  await page.getByText('5 movimentações conciliadas, com baixa em 4 contas.').waitFor();
  broken = () => undefined;
  assert.deepEqual(await matched(), [
    ['ENEL ENERGIA', 'Energia', 102.5, 'paid'], ['PADARIA', 'PADARIA', 12, 'paid'], ['PAGTO ALUGUEL NOVO', 'Aluguel novo (pagamento parcial)', 400, 'paid'],
    ['PIX ENVIADO JOAO PEREIRA', 'Pintura', 280, 'paid'], ['PIX RECEBIDO', 'Mensalidade', 190, 'pending'],
  ].map(line => line[0] === 'PIX RECEBIDO' ? ['PIX RECEBIDO', 'Mensalidade (recebimento parcial)', 190, 'paid'] : line));
  assert.deepEqual([(await entries('Aluguel novo'))[0], (await entries('Mensalidade'))[0]], [['Aluguel novo', 600, 'pending', null, 'Banco'], ['Mensalidade', 10, 'pending', null, null]]);
  passed('Conciliação: parte, juros e desconto pelo extrato, e a resposta perdida não paga duas vezes');

  // Saved with no answer at all, also when it is asked again: the next press finds the same payment.
  await statement(['ALUGUEL NOVO', -100]);
  await choose('ALUGUEL NOVO', 'Dar baixa em Aluguel novo, de R$ 600,00');
  let down = false;
  broken = async ({name}, reply) => { if (name === 'settle_transaction') { await reply(); down = true; } return down ? 'lost' : undefined; };
  await save.click();
  await said(/A conciliação foi interrompida após 0 itens.*Não foi possível confirmar com o servidor/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  broken = () => undefined;
  await save.click();
  await said('1 movimentação conciliada, com baixa em 1 conta.');
  assert.deepEqual((await entries('Aluguel novo')).map(([, value, status]) => [value, status]), [[500, 'pending'], [100, 'paid'], [400, 'paid']]);

  // The part was exactly half: what is left is the same as the line, and it is not paid with it.
  await bill('Curso', 80);
  await statement(['CURSO', -40]);
  await choose('CURSO', 'Dar baixa em Curso, de R$ 80,00');
  let blind = false;
  broken = async ({name}, reply) => { if (name === 'settle_transaction') { await reply(); blind = true; return 'lost'; } return blind && name === 'transaction_settlements' ? 'lost' : undefined; };
  await save.click();
  await said(/A conciliação foi interrompida após 0 itens.*Não foi possível confirmar com o servidor/);
  // Each read without an answer is tried again for some seconds, one after the other.
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'), null, {timeout: 40_000});
  await save.click(); // still not known: nothing is done
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'), null, {timeout: 40_000});
  assert.deepEqual((await entries('Curso')).map(([, value, status]) => [value, status]), [[40, 'pending'], [40, 'paid']]);
  broken = () => undefined;
  await save.click();
  await said('1 movimentação conciliada.');
  assert.deepEqual((await entries('Curso')).map(([, value, status]) => [value, status]), [[40, 'pending'], [40, 'paid']]);

  // The same money was written down on another computer first: refused, and pressed again, it is not paid once more.
  for (const [total, paid] of [[1000, 400], [1000, 500]]) {
    await bill('Alfa obra', total);
    await statement(['PIX ALFA OBRA', -paid]);
    await choose('PIX ALFA OBRA', 'Dar baixa em Alfa obra, de R$ 1.000,00');
    const [{id: alfa, updated_at: seen}] = await query(`select id, updated_at::text from transactions where description = 'Alfa obra'`);
    await act(`select settle_transaction($1, $2, gen_random_uuid(), $3::date + interval '12 hours', $4, $5::numeric, true)`, [alfa, seen, today, bank, paid]);
    await save.click();
    await said(/“Alfa obra” mudou em outro lugar/);
    await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
    assert.notEqual(await does('PIX ALFA OBRA').inputValue(), alfa);
    if (await save.isEnabled()) {
      await save.click();
      await said('1 movimentação conciliada.');
    }
    assert.deepEqual((await entries('Alfa obra')).map(([, value, status]) => [value, status]), [[total - paid, 'pending'], [paid, 'paid']]);
    await act(`delete from transactions where description = 'Alfa obra' and status = 'pending'`);
    await act(`delete from transactions where description like 'Alfa obra%'`);
  }

  // What is left of a bill that the bank only names by its supplier waits for the person, even long after it was due.
  const [{id: supplier}] = await act(`insert into business_partners (company_id, name, kind) values ($1, 'João Moreira', 'supplier') returning id`, [company_id]);
  await bill('Muro', 600, 'expense', {partner_id: supplier, due_date: await day(-20)});
  await statement(['PIX ENVIADO JOAO MOREIRA', -600]);
  assert.equal(await does('PIX ENVIADO JOAO MOREIRA').inputValue(), '__review__');
  await open('Lançamentos');
  await page.getByRole('button', {name: 'Importar extrato'}).click();
  await dialog.getByLabel('Conta ou caixa').selectOption({label: 'Banco'});
  await dialog.locator('input[type="file"]').setInputFiles({name: 'muro.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', `${written(today)};PIX ENVIADO JOAO MOREIRA;-600,00`].join('\n'))});
  assert.equal(await dialog.getByLabel('O que fazer com PIX ENVIADO JOAO MOREIRA').inputValue(), '__review__');
  await dialog.getByRole('button', {name: 'Cancelar'}).click();
  await act(`delete from transactions where description = 'Muro'`);

  // Chosen by hand for a line that says nothing, and changed when another line stops: it waits, and no new entry is made.
  await bill('Primeira do lote', 70);
  await bill('Segunda do lote', 505, 'expense', {due_date: await day(-30)});
  await statement(['PRIMEIRA DO LOTE', -70], ['PIX 99123', -505]);
  await choose('PRIMEIRA DO LOTE', 'Dar baixa em Primeira do lote');
  await choose('PIX 99123', 'Dar baixa em Segunda do lote');
  await act(`update transactions set notes = 'x', updated_at = clock_timestamp() where description like '% do lote'`);
  await save.click();
  await said(/A conciliação foi interrompida após 0 itens/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  assert.equal(await does('PIX 99123').inputValue(), '__review__');
  await said('A conta escolhida mudou em outro lugar. Confira como ela está e escolha de novo.');
  await choose('PIX 99123', 'Dar baixa em Segunda do lote');
  await does('PRIMEIRA DO LOTE').selectOption('__skip__');
  await save.click();
  await said('1 movimentação conciliada, com baixa em 1 conta.');
  await act(`delete from transactions where description like '% do lote'`);

  // Refused by the person before, a payment that was already there does not come back as the choice.
  await bill('Gasto parecido', 63, 'expense', {status: 'paid', due_date: today, paid_at: `${today}T12:00:00Z`});
  await bill('Vidro da porta', 63, 'expense', {due_date: await day(-20)});
  await statement(['PIX 77123', -63]);
  assert.match(await does('PIX 77123').locator('option:checked').innerText(), /^Vincular a Gasto parecido/);
  await choose('PIX 77123', 'Dar baixa em Vidro da porta');
  await act(`update transactions set notes = 'x', updated_at = clock_timestamp() where description = 'Vidro da porta'`);
  await save.click();
  await said(/A conciliação foi interrompida após 0 itens/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  assert.equal(await does('PIX 77123').inputValue(), '__review__');
  await act(`delete from transactions where description in ('Gasto parecido', 'Vidro da porta')`);

  // The same money, written down in another account: what is left is not suggested for the line.
  await bill('Vaga dupla', 98);
  await statement(['PIX VAGA 88', -49]);
  await choose('PIX VAGA 88', 'Dar baixa em Vaga dupla');
  const [{id: vaga, updated_at: vagaSeen}] = await query(`select id, updated_at::text from transactions where description = 'Vaga dupla'`);
  await act(`select settle_transaction($1, $2, gen_random_uuid(), $3::date + interval '12 hours', $4, 49, true)`, [vaga, vagaSeen, today, till]);
  await save.click();
  await said(/“Vaga dupla” mudou em outro lugar/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  assert.equal(await does('PIX VAGA 88').inputValue(), '__review__');
  await act(`delete from transactions where description = 'Vaga dupla' and status = 'pending'`);
  await act(`delete from transactions where description like 'Vaga dupla%'`);

  // "Foi desconto" was said of R$ 50: of R$ 550, it is asked again.
  await bill('Pintura nova', 450);
  await bill('Outra tinta', 90);
  await statement(['PINTURA NOVA', -400], ['OUTRA TINTA', -80]);
  await choose('PINTURA NOVA', 'Dar baixa em Pintura nova');
  await missing('PINTURA NOVA').selectOption('discount');
  await does('OUTRA TINTA').selectOption('__skip__');
  await act(`update transactions set amount = 950, updated_at = clock_timestamp() where description = 'Pintura nova'`);
  await save.click();
  await said(/“Pintura nova” mudou em outro lugar/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  await choose('PINTURA NOVA', 'Dar baixa em Pintura nova, de R$ 950,00');
  assert.equal(await missing('PINTURA NOVA').inputValue(), 'open');
  await act(`delete from transactions where description in ('Pintura nova', 'Outra tinta')`);

  // Lost, and then another bill is chosen, or a new entry: the first one is there, and the same money is not paid twice.
  for (const [value, first] of [[-400, 1000], [-400, 400]]) {
    for (const other of ['Dar baixa em Pedido onze', 'Criar novo lançamento']) {
      await bill('Pedido dez', first);
      await bill('Pedido onze', 1000);
      await statement(['PIX ENVIADO', value]);
      if (first === 1000) await act(`update transactions set amount = 420, updated_at = clock_timestamp() where description like 'Pedido %'`), await statement(['PIX ENVIADO', value]);
      if (first === 400) await act(`update transactions set amount = 420, updated_at = clock_timestamp() where description = 'Pedido onze'`), await statement(['PIX ENVIADO', value]);
      await choose('PIX ENVIADO', 'Dar baixa em Pedido dez');
      blind = false;
      broken = async ({name, method}, reply) => { if (name === 'settle_transaction' || (method === 'PATCH' && name === 'transactions')) { await reply(); blind = true; return 'lost'; } return blind ? 'lost' : undefined; };
      await save.click();
      await said(/A conciliação foi interrompida após 0 itens/);
      await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
      broken = () => undefined;
      await choose('PIX ENVIADO', other);
      await save.click();
      await said(/A baixa em “Pedido dez”, escolhida antes para esta linha, já tinha sido registrada/);
      await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
      assert.deepEqual([(await query(`select sum(amount)::float8 as paid from transactions where status = 'paid' and (description like 'Pedido%' or description = 'PIX ENVIADO')`))[0].paid, (await entries('Pedido onze')).length], [400, 1]);
      await save.click();
      await said('1 movimentação conciliada.');
      await act(`delete from transactions where description like 'Pedido%'`);
    }
  }

  // Lost, and then the entry is reconciled with an equal line: it is of that one, and the first line is free for another bill.
  await bill('Pedido dez', 400);
  await bill('Pedido onze', 420);
  await statement(['PIX UM', -400], ['PIX DOIS', -400]);
  await choose('PIX UM', 'Dar baixa em Pedido dez');
  await does('PIX DOIS').selectOption('__skip__');
  blind = false;
  broken = async ({name, method}, reply) => { if (method === 'PATCH' && name === 'transactions') { await reply(); blind = true; return 'lost'; } return blind ? 'lost' : undefined; };
  await save.click();
  await said(/A conciliação foi interrompida após 0 itens/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  broken = () => undefined;
  await act(`select reconcile_bank_statement_entry_v3($1, $2, (select id from transactions where description = 'Pedido dez'), 'CSV', 'outra-linha', $3, 'PIX DOIS', 400, 'expense', null, 'manual', null, null)`, [company_id, bank, today]);
  await choose('PIX UM', 'Dar baixa em Pedido onze');
  await save.click();
  await said('1 movimentação conciliada, com baixa em 1 conta.');
  assert.equal((await entries('Pedido dez'))[0][2], 'paid');
  await act(`delete from transactions where description like 'Pedido%'`);

  // What was recorded before is said also when the next line fails.
  await bill('Obra um', 1000);
  await bill('Obra dois', 90);
  await statement(['OBRA UM', -400], ['OBRA DOIS', -80]);
  await choose('OBRA UM', 'Dar baixa em Obra um');
  await does('OBRA DOIS').selectOption('__skip__');
  await missing('OBRA UM').selectOption('discount');
  blind = false;
  broken = async ({name}, reply) => { if (name === 'settle_transaction') { await reply(); blind = true; return 'lost'; } return blind ? 'lost' : undefined; };
  await save.click();
  await said(/A conciliação foi interrompida após 0 itens/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  await missing('OBRA UM').selectOption('open');
  await choose('OBRA DOIS', 'Dar baixa em Obra dois');
  broken = async ({name, sent}) => name === 'settle_transaction' && sent.p_amount === 80 ? {status: 400, json: {code: 'P0001', message: 'Not authorized'}} : undefined;
  await save.click();
  await said(/em “OBRA DOIS”.*O pagamento de “Obra um” já tinha sido registrado: o que falta ficou como desconto\./);
  broken = () => undefined;
  await act(`delete from transactions where description like 'Obra %'`);

  // Bills of the same name have their customers beside it. Decided with the list filtered, the line stays for the second field.
  const clients = [];
  for (const name of ['Carla Dias', 'Maria Luz']) clients.push((await act(`insert into business_partners (company_id, name, kind) values ($1, $2, 'customer') returning id`, [company_id, name]))[0].id);
  for (const partner_id of clients) await bill('Mensalidade nova', 300, 'income', {partner_id});
  await statement(['PIX RECEBIDO CARLA DIAS', 200]);
  assert.equal(await does('PIX RECEBIDO CARLA DIAS').inputValue(), '__review__');
  await page.getByRole('button', {name: 'Mais filtros'}).click();
  await page.locator('.reconciliation-situations').getByText(/revisar/i).click();
  await choose('PIX RECEBIDO CARLA DIAS', 'Dar baixa em Mensalidade nova, Carla Dias, de R$ 300,00');
  assert.equal(await missing('PIX RECEBIDO CARLA DIAS').inputValue(), 'open');
  await act(`delete from transactions where description like 'Mensalidade nova%'`);
  // The amount is of one bill and the name is of another one.
  await bill('Contador', 400);
  await bill('Telhado velho', 1000);
  await statement(['PIX ENVIADO TELHADO VELHO', -400]);
  assert.equal(await does('PIX ENVIADO TELHADO VELHO').inputValue(), '__review__');
  await said('Há conta em aberto com este valor, e outra com este nome e outro valor.');
  await act(`delete from transactions where description in ('Contador', 'Telhado velho')`);

  // What is left is too little for the line to offer the bill again, and there is another payment of the same amount: it waits.
  await bill('Escola', 110);
  await act(`insert into transactions (company_id, type, description, amount, status, due_date, paid_at, account_id) values ($1, 'expense', 'Outro', 100, 'paid', $2, $3, $4)`, [company_id, today, `${today}T12:00:00Z`, bank]);
  await statement(['PIX ENVIADO', -100]);
  await choose('PIX ENVIADO', 'Dar baixa em Escola');
  blind = false;
  broken = async ({name}, reply) => { if (name === 'settle_transaction') { await reply(); blind = true; return 'lost'; } return blind && name === 'transaction_settlements' ? 'lost' : undefined; };
  await save.click();
  await said(/Não foi possível confirmar com o servidor/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  broken = () => undefined;
  assert.equal(await does('PIX ENVIADO').inputValue(), '__review__');
  await said(/A baixa desta linha foi interrompida/);
  await act(`delete from transactions where description = 'Outro'`);

  // The internet goes away after the part was paid, and the list is not read again: the line has the part, not a new entry.
  await bill('Clube', 200, 'income');
  await statement(['PIX RECEBIDO', 195]);
  assert.equal(await does('PIX RECEBIDO').inputValue(), '__new__');
  await choose('PIX RECEBIDO', 'Dar baixa em Clube');
  let off = false;
  broken = async ({name}) => { if (name === 'reconcile_bank_statement_entry_v3') off = true; return off ? 'lost' : undefined; };
  await save.click();
  await said('já ficou com a baixa; falta só conciliar');
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  broken = () => undefined;
  assert.match(await does('PIX RECEBIDO').locator('option:checked').textContent(), /^Vincular a Clube/);
  await save.click();
  await said('1 movimentação conciliada.');
  assert.deepEqual((await entries('Clube')).map(([, value, status]) => [value, status]), [[5, 'pending'], [195, 'paid']]);
  assert.deepEqual(await entries('PIX RECEBIDO'), []);

  // Saved as still owed, and then called a discount: it says what was recorded.
  await bill('Dentista', 90);
  await statement(['DENTISTA', -85]);
  await choose('DENTISTA', 'Dar baixa em Dentista');
  down = false;
  broken = async ({name}, reply) => { if (name === 'settle_transaction') { await reply(); down = true; } return down ? 'lost' : undefined; };
  await save.click();
  await said(/Não foi possível confirmar com o servidor/);
  await page.waitForFunction(() => !document.querySelector('.reconciliation-confirm [aria-busy="true"]'));
  broken = () => undefined;
  await missing('DENTISTA').selectOption('discount');
  await save.click();
  await said('O pagamento de “Dentista” já tinha sido registrado: o que falta continua em aberto.');

  // Settled, and the line refused: the line keeps the part that was paid, and not the bill.
  await statement(['ALUGUEL NOVO LOJA', -50]);
  await choose('ALUGUEL NOVO LOJA', 'Dar baixa em Aluguel novo, de R$ 500,00');
  broken = async ({name}) => name === 'reconcile_bank_statement_entry_v3' ? {status: 500, json: {code: 'XX000', message: 'statement timeout'}} : undefined;
  await save.click();
  await said('já ficou com a baixa; falta só conciliar');
  broken = () => undefined;
  // Its name comes with the list, which is read again behind the message.
  await does('ALUGUEL NOVO LOJA').locator('option:checked', {hasText: /^Vincular a Aluguel novo \(pagamento parcial\)/}).waitFor({state: 'attached'});
  await save.click();
  await said('1 movimentação conciliada.');
  assert.deepEqual((await entries('Aluguel novo'))[0].slice(1, 3), [450, 'pending']);

  // Reconciled on another computer with another entry: the part goes back to its bill, and so does the interest.
  const elsewhere = {json: '00000000-0000-4000-8000-000000000abc'};
  await bill('Seguro novo', 100);
  for (const [line, value, name, back] of [['ALUGUEL NOVO SALA', -30, 'Aluguel novo', 450], ['SEGURO NOVO', -103, 'Seguro novo', 100]]) {
    await statement([line, value]);
    await choose(line, `Dar baixa em ${name}`);
    broken = async ({name: asked}) => asked === 'reconcile_bank_statement_entry_v3' ? elsewhere : undefined;
    await save.click();
    await said(`Esta linha já tinha sido conciliada com outro lançamento. “${name}” continua em aberto.`);
    broken = () => undefined;
    assert.deepEqual((await entries(name))[0], [name, back, 'pending', null, 'Banco']);
    assert.equal((await entries(name)).filter(([, amount]) => amount === Math.abs(value)).length, 0);
  }
  // Changed on another computer: nothing is written over it.
  await statement(['SEGURO NOVO', -103]);
  await choose('SEGURO NOVO', 'Dar baixa em Seguro novo');
  await act(`update transactions set amount = 101, updated_at = clock_timestamp() where description = 'Seguro novo'`);
  await save.click();
  await said(/“Seguro novo” mudou em outro lugar/);
  assert.deepEqual(await entries('Seguro novo'), [['Seguro novo', 101, 'pending', null, 'Banco']]);
  // Two parts of one bill go in one at a time.
  await statement(['ALUGUEL NOVO A', -20], ['ALUGUEL NOVO B', -25]);
  for (const name of ['ALUGUEL NOVO A', 'ALUGUEL NOVO B']) await choose(name, 'Dar baixa em Aluguel novo');
  await said(/Se são partes da mesma conta, ignore uma das linhas por enquanto/);
  assert.equal(await save.isDisabled(), true);
  await does('ALUGUEL NOVO B').selectOption('__skip__');
  await save.click();
  await said('1 movimentação conciliada, com baixa em 1 conta.');
  await choose('ALUGUEL NOVO B', 'Dar baixa em Aluguel novo, de R$ 430,00');
  await save.click();
  await said('1 movimentação conciliada, com baixa em 1 conta.');
  assert.deepEqual((await entries('Aluguel novo'))[0].slice(1, 3), [405, 'pending']);
  passed('Conciliação: interrompida, recusada ou mudada em outro computador, a conta nem se perde nem é paga duas vezes');

  // 7. Written down on another day than the one of the bank: nobody creates it again without a look.
  await query(`update transactions set status = 'cancelled' where status = 'pending'`);
  const wrote = (description, value, paid, more) => bill(description, value, 'expense', {status: 'paid', due_date: paid, paid_at: `${paid}T12:00:00Z`, ...more});
  const [yesterday, next] = [await day(-1), await day(9)];
  await wrote('Contador', 510, yesterday);
  await bill('Contador', 510, 'expense', {due_date: next});
  await wrote('Internet loja', 100, yesterday, {due_date: await day(-6)}); // it was paid with interest
  await bill('Internet loja', 100, 'expense', {due_date: next});
  await bill('Boleto da obra', 820);
  await statement(['PIX ENVIADO', -510], ['INTERNET LOJA', -104], ['PAGTO BOLETO', -836.4], ['TARIFA INTERNET LOJA', -1.2]);
  assert.deepEqual(await Promise.all(['PIX ENVIADO', 'INTERNET LOJA', 'PAGTO BOLETO', 'TARIFA INTERNET LOJA'].map(name => does(name).inputValue())), ['__review__', '__review__', '__new__', '__new__']);
  await said(new RegExp(`“Contador” já está pago em ${written(yesterday)}, com este valor\\. Se for o mesmo, escolha “Vincular a”\\.`));
  await said(new RegExp(`“Internet loja” já está pago em ${written(yesterday)}, por R\\$\\s100,00\\. Se for o mesmo, desfaça a baixa`));
  await said(/“Boleto da obra”, de R\$\s820,00, está em aberto/);
  await page.locator('.reconciliation-list').screenshot({path: path.join(artifacts, 'conciliacao-ja-pago.png')});

  // The import too. The half that was paid is not the other half, and a fee that is always the same is another one.
  await bill('Piso', 600);
  await pay((await query(`select id from transactions where description = 'Piso'`))[0].id, 300, {rest: true, when: `${yesterday}T12:00:00Z`});
  await wrote('TARIFA DOC', 9, yesterday);
  await open('Lançamentos');
  await page.getByRole('button', {name: 'Importar extrato'}).click();
  await dialog.getByLabel('Conta ou caixa').selectOption({label: 'Banco'});
  await dialog.locator('input[type="file"]').setInputFiles({name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...[['PIX ENVIADO', '510,00'], ['INTERNET LOJA', '104,00'], ['PISO', '300,00'], ['TARIFA DOC', '9,00']].map(([text, value]) => `${written(today)};${text};-${value}`)].join('\n'))});
  await dialog.getByRole('button', {name: 'Importar 1 lançamento', exact: true}).waitFor();
  assert.deepEqual(await Promise.all(['PIX ENVIADO', 'INTERNET LOJA', 'PISO'].map(name => dialog.getByLabel(`O que fazer com ${name}`).inputValue())), ['__review__', '__review__', '__review__']);
  await dialog.getByText(`“Contador” já está pago nesta conta, em ${written(yesterday)} e com este valor. Se for o mesmo, deixe assim: a linha não entra.`).waitFor();
  await page.screenshot({path: path.join(artifacts, 'importar-ja-pago.png')});
  await dialog.getByRole('button', {name: 'Cancelar'}).click();

  await bill('Telhado', 600);
  // Of a recurrence, saved at once and paid by hand on their own day, they are not lines of the bank.
  await act(`insert into transactions (company_id, type, description, amount, status, due_date, paid_at, account_id, recurrence_date) select $1, 'expense', 'Fixa ' || n, 1500, 'paid', $2::date, $2::date + interval '12 hours', $3, $2::date from generate_series(1, 2) n`, [company_id, await day(-3), bank]);
  await open('Conciliação bancária');
  await statement(['PIX IMOBILIARIA', -1500]);
  assert.equal(await does('PIX IMOBILIARIA').inputValue(), '__review__');
  await act(`delete from transactions where description like 'Fixa %'`);
  await open('Lançamentos');

  // Imported last week, sales of one price are not the ones of this week. And a line in doubt still disputes a bill.
  const lastWeek = await day(-4);
  await act(`insert into transactions (company_id, type, description, amount, status, due_date, paid_at, account_id) select $1, 'income', 'PIX RECEBIDO CLIENTE ' || n, 99.9, 'paid', $2::date, $2::date + interval '12 hours', $3 from generate_series(1, 3) n`, [company_id, lastWeek, bank]);
  await wrote('Vivo empresa', 95, yesterday, {due_date: lastWeek});
  await bill('Vivo empresa', 100, 'expense', {due_date: today});
  await page.getByRole('button', {name: 'Importar extrato'}).click();
  await dialog.getByLabel('Conta ou caixa').selectOption({label: 'Banco'});
  await dialog.locator('input[type="file"]').setInputFiles({name: 'semana.csv', mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', `${written(today)};PIX RECEBIDO OUTRO;99,90`, `${written(yesterday)};PIX VIVO EMPRESA;-100,00`, `${written(today)};PIX ENVIADO JOAO;-100,00`].join('\n'))});
  await dialog.getByRole('button', {name: 'Importar 1 lançamento', exact: true}).waitFor();
  assert.deepEqual(await Promise.all(['PIX VIVO EMPRESA', 'PIX ENVIADO JOAO'].map(name => dialog.getByLabel(`O que fazer com ${name}`).inputValue())), ['__review__', '__review__']);
  assert.equal(await dialog.getByLabel('Selecionar PIX RECEBIDO OUTRO').isChecked(), true);
  await dialog.getByRole('button', {name: 'Cancelar'}).click();
  await open('Conciliação bancária');
  await statement(['PIX RECEBIDO OUTRO', 99.9]);
  assert.equal(await does('PIX RECEBIDO OUTRO').inputValue(), '__new__');

  // Reconciled, it does not change in the form either.
  await wrote('Conciliado', 77, yesterday);
  await act(`select reconcile_bank_statement_entry_v3($1, $2, (select id from transactions where description = 'Conciliado'), 'CSV', 'linha77', $3, 'PIX', 77, 'expense', null, 'manual', null, null)`, [company_id, bank, yesterday]);
  await open('Lançamentos');
  await row('Conciliado').getByRole('button', {name: 'Editar'}).click();
  await page.locator('form.form-panel').getByLabel(/^Situação/).selectOption('pending');
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await said(/“Conciliado” já foi conciliado com o extrato do banco/);
  await page.locator('form.form-panel').getByRole('button', {name: 'Cancelar'}).click();
  assert.equal((await entries('Conciliado'))[0][2], 'paid');

  // Paid in part with the list open, the last entry shown stays there.
  await act(`insert into transactions (company_id, type, description, amount, status, due_date, account_id) select $1, 'expense', 'Fila ' || n, 5, 'pending', $2::date - n, $3 from generate_series(100, 400) n`, [company_id, today, bank]);
  await page.reload();
  await open('Lançamentos');
  const last = await page.locator('.table-panel tbody tr, tbody tr').last().textContent();
  await more('Telhado', 'Marcar como pago');
  await amount('50');
  await confirm();
  await gone();
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length % 10 === 1);
  assert.equal(await page.locator('tbody tr').last().textContent(), last);
  passed('já lançado em outro dia: Conciliação e importação perguntam, e a lista aberta não perde a última linha');
  await bill('Reforma', 300);

  for (const [name, size] of [['celular', {width: 360, height: 700}], ['baixinha', {width: 1024, height: 480}]]) {
    await page.keyboard.press('Escape');
    await page.setViewportSize({width: 1280, height: 800});
    await open('Contas a pagar');
    await paying('Reforma');
    await amount('100');
    await page.setViewportSize(size);
    await page.screenshot({path: path.join(artifacts, `${name}.png`)});
    const cut = await dialog.evaluate(node => node.scrollWidth > node.clientWidth || node.getBoundingClientRect().bottom > innerHeight + 1);
    assert.equal(cut, false, name);
    await dialog.getByRole('button', {name: 'Cancelar'}).click();
  }
  passed('janela pequena: nada fica cortado');

  assert.deepEqual([outside, unknown.filter(text => !/transaction_settlements|settle_transaction/.test(text)), pageErrors], [[], [], []]);
  console.log(JSON.stringify({status: 'passed', artifacts, results}, null, 2));
} finally {
  await browser?.close();
  await server?.close();
  await database?.db.close();
}
