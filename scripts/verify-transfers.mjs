// JavaScript · transfers between accounts, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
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
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-transfers-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'transfers-fixture-key';
const port = 4182, address = `http://127.0.0.1:${port}`;
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const file = '20261230120000_transfers.sql';
const ana = '11111111-1111-4111-8111-111111111111', rui = '33333333-3333-4333-8333-333333333333', bia = '55555555-5555-4555-8555-555555555555';
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  await migrate(names.slice(0, names.indexOf(file)));

  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values, user = ana) => (await as(user, tx => tx.query(sql, values))).rows;
  await query(`insert into auth.users (id, email) values ($1, 'ana@example.invalid'), ($2, 'rui@example.invalid'), ($3, 'bia@example.invalid')`, [ana, rui, bia]);
  await act(`select create_company_with_owner('Oficina de teste')`);
  const [{id: company_id}] = await query('select id from companies');
  await query(`insert into company_members (company_id, user_id, role) values ($1, $2, 'viewer')`, [company_id, rui]);
  await act(`select create_company_with_owner('Outra empresa')`, [], bia);
  const [{day: today}] = await query(`select current_date::text as day`);
  const day = async days => (await query('select ($1::date + $2::int)::text as day', [today, days]))[0].day;
  const [{id: bank}] = await act(`update financial_accounts set name = 'Banco' where company_id = $1 returning id`, [company_id]);
  const account = async (name, kind = 'cash') => (await act(`insert into financial_accounts (company_id, name, kind) values ($1, $2, $3) returning id`, [company_id, name, kind]))[0].id;
  const till = await account('Caixa'), old = await account('Conta antiga');
  await act('update financial_accounts set active = false where id = $1', [old]);
  const [{id: strange, company_id: otherCompany}] = await query('select id, company_id from financial_accounts where company_id <> $1', [company_id]);
  const [{id: category}] = await act(`insert into categories (company_id, name, type) values ($1, 'Mercadoria', 'expense') returning id`, [company_id]);
  const entry = async (description, amount, type = 'expense', more = {}) => {
    const data = {company_id, type, description, amount, due_date: today, status: 'paid', paid_at: `${today}T12:00:00Z`, account_id: bank, ...more}, keys = Object.keys(data);
    return (await act(`insert into transactions (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  const sides = async id => (await query(`select t.type, t.amount::float8 as amount, (t.paid_at at time zone 'UTC')::date::text as day, a.name as account
    from transactions t left join financial_accounts a on a.id = t.account_id where t.transfer_id = $1 order by t.type`, [id])).map(Object.values);
  const total = async () => (await query('select count(*)::int as n from transactions'))[0].n;
  let serial = 0;
  const request = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
  const at = async id => (await query('select updated_at::text as at from transactions where id = $1', [id]))[0]?.at;
  const side = async (id, type) => (await query('select id from transactions where transfer_id = $1 and type = $2', [id, type]))[0].id;

  // 1. The file changes no number while there is no transfer, and may be pasted twice.
  await entry('Venda', 900, 'income');
  await entry('Compra', 300, 'expense', {category_id: category});
  await act(`insert into financial_budgets (company_id, period_start, scope, category_id, amount) values ($1, date_trunc('month', current_date), 'category', $2, 1000)`, [company_id, category]);
  await act(`insert into financial_goals (company_id, period_start, kind, amount) select $1, date_trunc('month', current_date), kind, 1000 from unnest(array['revenue', 'expense', 'cash']) kind`, [company_id]);
  /** Everything that the screens and the assistant add up, without the account balances, which a transfer does move. */
  const totals = async () => {
    const [{ai, plan, close, draft}] = await act(`select get_ai_operational_context($1) as ai, get_financial_planning_context($1) as plan, get_monthly_close_preview($1, current_date) as close, get_ai_transaction_context($1) as draft`, [company_id]);
    await act('select refresh_financial_planning_alerts($1)', [company_id]);
    const alerts = await query(`select alert_key, title, message, amount from alerts where company_id = $1 and active order by alert_key`, [company_id]);
    const {accounts, own_account_transfers, alerts: listed, ...rest} = ai;
    return {rest, plan, close, recent: draft.recent_transactions, alerts};
  };
  const balance = async () => Object.fromEntries((await act('select get_ai_operational_context($1) as ai', [company_id]))[0].ai.accounts.map(item => [item.name, Number(item.estimated_balance)]));
  const before = await totals(), start = await balance(), count = await total();
  const ready = [{resultado: 'Pronto: transferências entre contas ativadas.'}];
  assert.deepEqual([await migrate([file]), await migrate([file])], [ready, ready]);
  assert.deepEqual([await totals(), await balance(), await total()], [before, start, count]);
  passed('o arquivo pode ser colado duas vezes e não muda nenhum número');

  // 2. Making one.
  const make = async ({key = request(), from = bank, to = till, amount = 250, on = today, name = 'Transferência de Banco para Caixa', company = company_id, user} = {}) =>
    (await act('select create_transfer($1, $2, $3, $4, $5, $6, $7) as id', [company, key, from, to, amount, on && `${on}T12:00:00Z`, name], user))[0].id;
  const first = await make();
  assert.deepEqual(await sides(first), [['expense', 250, today, 'Banco'], ['income', 250, today, 'Caixa']]);
  assert.deepEqual(await balance(), {...start, Banco: start.Banco - 250, Caixa: start.Caixa + 250});
  assert.deepEqual(await totals(), before);
  assert.equal(await make({key: first}), first);
  await assert.rejects(make({key: first, amount: 251}), /Transfer changed/);
  await assert.rejects(make({key: first, name: 'Outro nome'}), /Transfer changed/);
  assert.equal((await sides(first)).length, 2);
  await assert.rejects(make({to: bank}), /two accounts/);
  await assert.rejects(make({to: null}), /Invalid account/);
  await assert.rejects(make({to: old}), /Invalid account/);
  await assert.rejects(make({to: strange}), /Invalid account/);
  await assert.rejects(make({user: rui}), /Not authorized/);
  await assert.rejects(make({user: bia}), /Not authorized/);
  for (const wrong of [0, -1, 1.005, null]) await assert.rejects(make({amount: wrong}), /Invalid transfer amount/);
  for (const wrong of [await day(3), null]) await assert.rejects(make({on: wrong}), /Invalid transfer date/);
  assert.equal(await total(), count + 2);
  passed('uma transferência muda o saldo das duas contas e nenhum total de receita, despesa, orçamento, meta, fechamento ou alerta');

  // 3. No side changes alone, whoever asks: the app of today or one that does not know transfers.
  const out = await side(first, 'expense'), into = await side(first, 'income');
  const refused = /um dos lados de uma transferência/;
  for (const change of [`amount = 1`, `status = 'pending', paid_at = null`, `status = 'cancelled'`, `account_id = '${till}'`, `account_id = null`, `type = 'income'`, `transfer_id = null`, `transfer_id = gen_random_uuid()`, `paid_at = now() - interval '9 days'`, `due_date = due_date - 1`])
    await assert.rejects(act(`update transactions set ${change} where id = $1`, [out]), refused, change);
  const plain = await entry('Avulso', 10);
  await assert.rejects(act('update transactions set transfer_id = $2 where id = $1', [plain, first]), refused);
  await assert.rejects(entry('Solto', 10, 'expense', {transfer_id: request()}), refused);
  await assert.rejects(act('select settle_transaction($1, $2, $3, now(), $4, 250, false)', [out, await at(out), request(), bank]), /Bill changed/);
  // A category that comes along is left out, not refused.
  await act('update transactions set category_id = $2, description = $3 where id = $1', [out, category, 'Reforço do caixa']);
  assert.deepEqual(await query('select description, category_id from transactions where id = $1', [out]), [{description: 'Reforço do caixa', category_id: null}]);
  for (const helper of [`check_transfer('${company_id}', '${first}', 1, null)`, `check_transfer_side(t) from transactions t`]) await assert.rejects(act(`select ${helper}`), /permission denied/);
  await act('delete from transactions where id = $1', [plain]);
  passed('um lado não muda sozinho; a categoria que vier junto é ignorada');

  // 4. Changing both, and what the bank already confirmed.
  const change = async (id, {from = bank, to = till, amount = 250, on = null, name = null, stamps, user} = {}) =>
    act('select update_transfer($1, $2, $3, $4, $5, $6, $7, $8, $9)', [company_id, id, ...stamps ?? [await at(await side(id, 'expense')), await at(await side(id, 'income'))], from, to, amount, on && `${on}T12:00:00Z`, name], user);
  await change(first, {from: till, to: bank, amount: 300, on: await day(-2)});
  assert.deepEqual(await sides(first), [['expense', 300, await day(-2), 'Caixa'], ['income', 300, await day(-2), 'Banco']]);
  assert.deepEqual((await query('select description from transactions where transfer_id = $1 order by type', [first])).map(item => item.description), ['Reforço do caixa', 'Transferência de Banco para Caixa']);
  await change(first, {on: today, name: 'Troco'});
  await assert.rejects(change(first, {stamps: ['2026-01-01', '2026-01-01']}), /Transfer changed/);
  await assert.rejects(change(first, {to: bank}), /two accounts/);
  await assert.rejects(change(first, {to: old}), /Invalid account/);
  await assert.rejects(change(first, {user: rui}), /Not authorized/);
  await assert.rejects(act('select update_transfer($1, $2, now(), now(), $3, $4, 1, null, null)', [company_id, request(), bank, till]), /Transfer not found/);
  const v3 = async (id, type, amount, reference, where = bank, asked = category) => act(`select reconcile_bank_statement_entry_v3($1, $2, $3, 'CSV', $4, $5, 'PIX ENVIADO', $6, $7, $8, 'manual', null, null)`, [company_id, where, id, reference, today, amount, type, asked]);
  await v3(await side(first, 'expense'), 'expense', 250, 'linha-1');
  assert.equal((await query('select count(*)::int as n from transactions where transfer_id = $1 and category_id is not null', [first]))[0].n, 0);
  await assert.rejects(change(first, {amount: 260}), /Transfer is reconciled/);
  await assert.rejects(change(first, {on: await day(-1)}), /Transfer is reconciled/);
  await assert.rejects(change(first, {from: till, to: bank}), /Transfer is reconciled/);
  const safe = await account('Cofre');
  await change(first, {to: safe, on: today, name: 'Para o cofre'});
  assert.deepEqual(await sides(first), [['expense', 250, today, 'Banco'], ['income', 250, today, 'Cofre']]);
  passed('os dois lados mudam juntos; valor, dia e conta que o banco confirmou ficam');

  // 5. A bank line that is one side.
  const line = async ({key = request(), type = 'income', amount = 70, reference = `linha-${key}`, where = till, other = bank, entry: chosen = null, stamp, own = null, ownStamp, format = 'CSV', user} = {}) =>
    (await act(`select reconcile_transfer($1, $2, $3, $4, $5, 'TED RECEBIDA', $6, $7, $8, $9, $10, $11, $12, $13) as id`, [company_id, where, format, reference, today, amount, type, key, other, chosen, stamp ?? (chosen && await at(chosen)), own, ownStamp ?? (own && await at(own))], user))[0].id;
  const second = request(), had = await total();
  const mine = await line({key: second});
  assert.deepEqual(await sides(second), [['expense', 70, today, 'Banco'], ['income', 70, today, 'Caixa']]);
  assert.equal(await line({key: second}), mine);
  assert.equal(await total(), had + 2);
  await v3(await side(second, 'expense'), 'expense', 70, 'linha-2');
  await assert.rejects(line({reference: `linha-${second}`}), /already reconciled/);
  await assert.rejects(line({key: first}), /duplicate key|reconciled/);
  const paidOut = await entry('Envio para o caixa', 81, 'expense', {category_id: category, paid_at: `${await day(-1)}T12:00:00Z`});
  await v3(paidOut, 'expense', 81, 'linha-3');
  await assert.rejects(line({amount: 80, entry: paidOut}), /cannot be part/);
  await assert.rejects(line({amount: 81, entry: paidOut, type: 'expense'}), /cannot be part/);
  await assert.rejects(line({amount: 81, entry: paidOut, stamp: '2026-01-01'}), /Transfer changed/);
  await assert.rejects(line({amount: 81, entry: paidOut, other: safe}), /cannot be part/);
  await assert.rejects(line({user: rui}), /Not authorized/);
  await assert.rejects(line({other: till}), /two accounts/);
  await assert.rejects(line({other: old}), /Invalid account/);
  const third = request();
  await line({key: third, amount: 81, entry: paidOut});
  assert.deepEqual(await sides(third), [['expense', 81, await day(-1), 'Banco'], ['income', 81, today, 'Caixa']]);
  assert.deepEqual((await query('select count(*)::int as n from bank_reconciliations br join transactions t on t.id = br.transaction_id where t.transfer_id = $1', [third]))[0].n, 2);
  // The account already has the entry of the line: it is the side, and nothing is written twice.
  const ownIn = await entry('Entrada lançada', 91, 'income', {account_id: till}), ownOut = await entry('Saída lançada', 91, 'expense', {category_id: category});
  const entries = await total(), fourth = request();
  await assert.rejects(line({amount: 91, entry: ownOut, own: ownIn, ownStamp: '2026-01-01'}), /Transfer changed/);
  await assert.rejects(line({amount: 91, own: ownOut}), /cannot be part/);
  await assert.rejects(line({amount: 92, own: ownIn}), /cannot be part/);
  await assert.rejects(line({amount: 81, own: await side(third, 'income')}), /cannot be part/);
  assert.equal(await line({key: fourth, amount: 91, entry: ownOut, own: ownIn}), ownIn);
  assert.equal(await line({key: fourth, amount: 91, entry: ownOut, own: ownIn}), ownIn);
  assert.deepEqual([await sides(fourth), await total()], [[['expense', 91, today, 'Banco'], ['income', 91, today, 'Caixa']], entries]);
  // Somebody else reconciles the same line while this is being saved: nothing of this one stays.
  const rival = await entry('Do outro computador', 93, 'income', {account_id: till}), now93 = await total();
  await db.exec(`create function rival() returns trigger language plpgsql security definer as $$ begin
    if new.amount = 93 and new.type = 'income' then insert into bank_reconciliations (company_id, account_id, transaction_id, source_format, statement_reference, statement_date, statement_description, statement_amount, statement_type, created_by)
      values (new.company_id, new.account_id, '${rival}', 'CSV', 'linha-rival', current_date, 'TED', 93, 'income', new.created_by); end if; return new; end $$;
    create trigger rival after insert on transactions for each row execute function rival();`);
  await assert.rejects(line({amount: 93, reference: 'linha-rival'}), /already reconciled/);
  await db.exec('drop trigger rival on transactions; drop function rival()');
  assert.equal(await total(), now93);
  passed('uma linha do extrato registra a transferência, com o lançamento que já estava na outra conta ou com um novo');

  // 6. Two entries that were already there, and the way back.
  const left = await entry('Pix enviado', 500, 'expense', {category_id: category}), arrived = await entry('Pix recebido', 500, 'income', {account_id: till});
  const link = async (from, to, key = request(), user) => act('select link_transfer($1, $2, $3, $4, $5, $6)', [company_id, key, from, to, await at(from), await at(to)], user);
  const joined = request();
  await assert.rejects(link(arrived, left), /cannot be part/);
  await assert.rejects(link(left, await entry('Outro', 499, 'income', {account_id: till})), /cannot be part/);
  await assert.rejects(link(left, await entry('Mesma conta', 500, 'income')), /two accounts/);
  await assert.rejects(link(left, arrived, request(), rui), /Not authorized/);
  const [{id: billId}] = await act(`insert into transactions (company_id, type, description, amount, due_date, account_id) values ($1, 'income', 'Mensalidade', 500, $2, $3) returning id`, [company_id, today, till]);
  await assert.rejects(link(left, billId), /cannot be part/);
  await act('select settle_transaction($1, $2, $3, now(), $4, 500, false)', [billId, await at(billId), request(), till]);
  await assert.rejects(link(left, billId), /cannot be part/);
  await link(left, arrived, joined);
  await link(left, arrived, joined);
  assert.deepEqual(await sides(joined), [['expense', 500, today, 'Banco'], ['income', 500, today, 'Caixa']]);
  await act('select unlink_transfer($1, $2)', [company_id, joined]);
  assert.deepEqual([await sides(joined), (await query('select count(*)::int as n from transactions where id in ($1, $2) and transfer_id is null', [left, arrived]))[0].n], [[], 2]);
  await assert.rejects(act('select unlink_transfer($1, $2)', [company_id, joined]), /Transfer not found/);
  passed('dois lançamentos que já existiam viram uma transferência, e voltam a ser dois');

  // 7. The app: making one, whatever happens to the answer.
  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  const answer = await createApi(database, unknown);
  let broken = () => undefined;
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'UTC'});
  await context.clock.setFixedTime((await query('select now() as now'))[0].now);
  await context.route('**/*', async route => {
    const request = route.request(), {hostname, pathname} = new URL(request.url());
    if (hostname === '127.0.0.1') return route.continue();
    if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
    const reply = () => answer(request, ana);
    const given = await broken({method: request.method(), name: pathname.split('/').pop(), url: request.url(), sent: request.postDataJSON()}, reply) ?? await reply();
    await (given === 'lost' ? route.abort() : route.fulfill(given)).catch(() => {});
  });
  await context.addInitScript(id => {
    const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
    const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
    localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-02T12:00:00Z'}}));
  }, ana);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(address);
  await page.getByRole('heading', {level: 1}).first().waitFor();
  const written = date => date.split('-').reverse().join('/');
  const shot = async name => { if (process.env.VALORA_QA_SHOTS) await page.screenshot({path: path.join(process.env.VALORA_QA_SHOTS, `${name}.png`)}); };
  const open = async name => {
    await page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: new RegExp(`^${name}(,|$)`)}).click();
    await page.getByRole('heading', {level: 1, name}).waitFor();
    await page.locator('.loading-state').waitFor({state: 'detached'});
  };
  const row = name => page.getByRole('row').filter({hasText: name});
  const form = page.locator('form.form-panel');
  const alert = page.getByRole('alertdialog'), dialog = page.getByRole('dialog');
  const save = () => form.locator('.form-actions .primary').click();
  const closed = async () => { await form.waitFor({state: 'detached'}); await page.locator('[aria-busy="true"]').waitFor({state: 'detached'}); };
  const menu = async (name, item) => { await row(name).first().getByRole('button', {name: /^Mais opções/}).click(); await page.getByRole('menuitem', {name: item, exact: true}).click(); };
  const on = async date => { await form.getByLabel(/^Data/).fill(written(date)); await form.getByLabel(/^Data/).press('Tab'); };
  const byName = async name => (await query('select distinct transfer_id as id from transactions where description = $1 and transfer_id is not null', [name])).map(({id}) => id);
  const started = await balance(), untouched = await totals();

  await open('Lançamentos');
  const listed = await total();
  await page.getByRole('button', {name: /Novo lançamento/}).click();
  await form.getByLabel('Descrição').fill('Depósito do dia');
  await form.getByRole('button', {name: 'Transferência'}).click();
  assert.equal(await form.getByLabel('Descrição').inputValue(), 'Depósito do dia');
  assert.equal(await form.getByText('Classificação').count(), 0);
  await form.getByLabel('Conta de origem').selectOption({label: 'Caixa'});
  await form.getByLabel('Conta de destino').selectOption({label: 'Caixa'});
  assert.deepEqual(await form.getByLabel('Conta de destino').locator('option').allTextContents(), ['Selecione a conta', 'Banco', 'Caixa', 'Cofre']);
  await form.getByLabel('Valor').fill('120,50');
  await save();
  await form.getByText('Escolha duas contas diferentes').waitFor();
  await form.getByLabel('Conta de destino').selectOption({label: 'Banco'});
  await on(await day(-2));
  await shot('form');
  broken = async ({name}, reply) => { if (name === 'create_transfer') { await reply(); return 'lost'; } };
  await save();
  await form.getByText(/nada é registrado duas vezes|Verifique sua internet/).waitFor();
  broken = () => undefined;
  await save();
  await closed();
  const [made, ...more] = await byName('Depósito do dia');
  assert.deepEqual([await sides(made), more, await total()], [[['expense', 120.5, await day(-2), 'Caixa'], ['income', 120.5, await day(-2), 'Banco']], [], listed + 2]);
  assert.equal(await row('Depósito do dia').count(), 2);
  for (const item of await row('Depósito do dia').all()) {
    const text = await item.innerText();
    assert(/De Caixa para Banco/.test(text) && /Transferência/.test(text) && /Transferido/.test(text) && !/Receita|Despesa/.test(text), text);
  }
  await shot('lista');
  // The answer lost, and something else typed before the next press: it is still only one.
  await page.getByRole('button', {name: /Novo lançamento/}).click();
  await form.getByRole('button', {name: 'Transferência'}).click();
  await form.getByLabel('Conta de origem').selectOption({label: 'Banco'});
  await form.getByLabel('Conta de destino').selectOption({label: 'Cofre'});
  await form.getByLabel('Valor').fill('30');
  broken = async ({name}, reply) => { if (name === 'create_transfer') { await reply(); return 'lost'; } };
  await save();
  await form.getByText(/Verifique sua internet/).waitFor();
  broken = () => undefined;
  await form.getByLabel('Valor').fill('35');
  await save();
  await page.getByText('A transferência já tinha sido registrada na tentativa anterior').waitFor();
  assert.deepEqual((await query(`select count(*)::int as n, sum(amount)::float8 as sum from transactions where description = 'Transferência de Banco para Cofre' and amount in (30, 35)`))[0], {n: 2, sum: 60});
  assert.deepEqual(await balance(), {...started, Banco: started.Banco + 90.5, Caixa: started.Caixa - 120.5, Cofre: started.Cofre + 30});
  assert.deepEqual({...await totals(), recent: 0}, {...untouched, recent: 0});
  // The answer lost and the form closed: the list shows it, and nobody enters it again.
  await page.getByRole('button', {name: /Novo lançamento/}).click();
  await form.getByRole('button', {name: 'Transferência'}).click();
  await form.getByLabel('Conta de origem').selectOption({label: 'Cofre'});
  await form.getByLabel('Conta de destino').selectOption({label: 'Caixa'});
  await form.getByLabel('Valor').fill('4');
  await form.getByLabel('Descrição').fill('Sem resposta');
  broken = async ({name}, reply) => { if (name === 'create_transfer') { await reply(); return 'lost'; } };
  await save();
  await form.getByText(/Verifique sua internet/).waitFor();
  broken = () => undefined;
  await form.getByRole('button', {name: 'Cancelar'}).click();
  await row('Sem resposta').first().waitFor();
  assert.equal(await row('Sem resposta').count(), 2);
  // Nor when the list cannot be read either: it is read again before another one is entered.
  await page.getByRole('button', {name: /Novo lançamento/}).click();
  await form.getByRole('button', {name: 'Transferência'}).click();
  await form.getByLabel('Conta de origem').selectOption({label: 'Cofre'});
  await form.getByLabel('Conta de destino').selectOption({label: 'Caixa'});
  await form.getByLabel('Valor').fill('5');
  await form.getByLabel('Descrição').fill('Sem internet');
  broken = async ({name}, reply) => { if (name === 'create_transfer') await reply(); return 'lost'; };
  await save();
  await form.getByText(/Verifique sua internet/).waitFor();
  await form.getByRole('button', {name: 'Cancelar'}).click();
  await page.getByText('A última transferência pode já ter sido registrada').waitFor({timeout: 30_000});
  assert.equal(await row('Sem internet').count(), 0);
  broken = () => undefined;
  await page.getByRole('button', {name: /Novo lançamento/}).click();
  await row('Sem internet').first().waitFor();
  await form.getByRole('button', {name: 'Cancelar'}).click();
  // With a filter on, it is there and not on the list: this is said.
  await act(`insert into transaction_tags (company_id, name) values ($1, 'Obra')`, [company_id]);
  await open('Contas e caixas');
  await open('Lançamentos');
  const filtered = ({name, url}) => name === 'transactions' && url.includes('transaction_tag_links') ? {json: [], headers: {'access-control-expose-headers': 'content-range', 'content-range': '*/0'}} : undefined;
  broken = async asked => filtered(asked);
  await page.getByRole('combobox', {name: /^Tag/}).selectOption({label: 'Obra'});
  await row('Sem internet').first().waitFor({state: 'detached'});
  await page.getByRole('button', {name: /Novo lançamento/}).first().click();
  await form.getByRole('button', {name: 'Transferência'}).click();
  await form.getByLabel('Conta de origem').selectOption({label: 'Cofre'});
  await form.getByLabel('Conta de destino').selectOption({label: 'Caixa'});
  await form.getByLabel('Valor').fill('7');
  await form.getByLabel('Descrição').fill('Fora do filtro');
  broken = async (asked, reply) => { if (asked.name === 'create_transfer') { await reply(); return 'lost'; } return filtered(asked); };
  await save();
  await form.getByText(/Verifique sua internet/).waitFor();
  broken = async asked => filtered(asked);
  await form.getByRole('button', {name: 'Cancelar'}).click();
  await page.getByText('A última transferência já foi registrada, embora não apareça').waitFor();
  broken = () => undefined;
  await act(`delete from transactions where description = 'Fora do filtro' and type = 'income'`);
  await open('Contas e caixas');
  await open('Lançamentos');
  // Deleted on another computer while its form is open: the list loses it too.
  await row('Sem internet').first().getByRole('button', {name: 'Editar'}).click();
  await form.getByLabel('Valor').fill('6');
  await act(`delete from transactions where description = 'Sem internet' and type = 'income'`);
  await save();
  await form.getByText(/não existe mais/).waitFor();
  await row('Sem internet').first().waitFor({state: 'detached'});
  await form.getByRole('button', {name: 'Cancelar'}).click();
  await act(`delete from transactions where description = 'Sem resposta' and type = 'income'`);
  passed('tela: a transferência é criada uma vez só, mesmo sem resposta, e só os saldos mudam');

  // 8. Changing, deleting, joining and separating.
  const edit = async name => { await row(name).first().getByRole('button', {name: 'Editar'}).click(); await form.waitFor(); };
  await edit('Depósito do dia');
  assert.deepEqual([await form.getByLabel('Conta de origem').inputValue(), await form.getByLabel('Conta de destino').inputValue(), await form.getByLabel('Valor').inputValue()], [till, bank, '120,5']);
  assert.equal(await form.getByRole('group', {name: 'Tipo'}).count(), 0);
  await form.getByLabel('Valor').fill('130');
  // Changed on another computer meanwhile: what was not typed here takes what is new.
  await act('select update_transfer($1, $2, $3, $4, $5, $6, 120.5, null, $7)', [company_id, made, await at(await side(made, 'expense')), await at(await side(made, 'income')), till, bank, 'Depósito da semana']);
  await save();
  await form.getByText('Esta transferência mudou em outro lugar').waitFor();
  assert.deepEqual([await form.getByLabel('Valor').inputValue(), await form.getByLabel('Descrição').inputValue()], ['130', 'Depósito da semana']);
  broken = async ({name}, reply) => { if (name === 'update_transfer') { await reply(); return 'lost'; } };
  await save();
  await form.getByText(/Verifique sua internet/).waitFor();
  broken = () => undefined;
  await save();
  await closed();
  assert.deepEqual(await sides(made), [['expense', 130, await day(-2), 'Caixa'], ['income', 130, await day(-2), 'Banco']]);
  await v3(await side(made, 'income'), 'income', 130, 'linha-tela', bank, null);
  await edit('Depósito da semana');
  await form.getByText('O extrato do banco já confirmou').waitFor();
  assert.deepEqual(await Promise.all(['Conta de origem', 'Conta de destino', 'Valor', /^Data/, 'Descrição'].map(label => form.getByLabel(label).isDisabled())), [false, true, true, true, false]);
  await form.getByLabel('Conta de origem').selectOption({label: 'Cofre'});
  await form.getByLabel('Descrição').fill('');
  await save();
  await closed();
  assert.deepEqual(await sides(made), [['expense', 130, await day(-2), 'Cofre'], ['income', 130, await day(-2), 'Banco']]);

  // The text that the app wrote says the accounts, and follows them.
  const auto = async () => (await query('select distinct description from transactions where transfer_id = $1', [thirty])).map(item => item.description);
  const [thirty] = (await query(`select transfer_id as id from transactions where description = 'Transferência de Banco para Cofre' and amount = 30`)).map(({id}) => id);
  await edit('Transferência de Banco para Cofre');
  await form.getByLabel('Conta de destino').selectOption({label: 'Caixa'});
  await save();
  await closed();
  assert.deepEqual(await auto(), ['Transferência de Banco para Caixa']);
  // Moved, on another computer, to an account that this screen does not know.
  const recent = await account('Nubank');
  await change(thirty, {to: recent, amount: 30, name: 'Reserva'});
  await edit('Transferência de Banco para Caixa');
  assert.equal(await form.getByLabel('Conta de destino').inputValue(), recent);
  // Confirmed by the bank while the form is open: what is locked shows what was saved.
  await form.getByLabel('Valor').fill('99');
  await form.getByLabel('Descrição').fill('Reserva do mês');
  await v3(await side(thirty, 'expense'), 'expense', 30, 'linha-trinta', bank, null);
  await save();
  await form.getByText('O extrato do banco já confirmou esta transferência: o valor, a data e a conta confirmada não podem mudar.').waitFor();
  assert.deepEqual([await form.getByLabel('Valor').inputValue(), await form.getByLabel('Valor').isDisabled()], ['30', true]);
  await form.getByLabel('Conta de destino').selectOption({label: 'Cofre'});
  await form.getByLabel('Descrição').fill('');
  await save();
  await closed();
  assert.deepEqual([await auto(), (await sides(thirty))[1]], [['Transferência de Banco para Cofre'], ['income', 30, today, 'Cofre']]);
  await act('update financial_accounts set active = false where id = $1', [recent]);

  await entry('Retirada', 640, 'expense', {category_id: category});
  await entry('Entrada no caixa', 640, 'income', {account_id: till, paid_at: `${await day(-3)}T12:00:00Z`, due_date: await day(-3)});
  await entry('Longe demais', 640, 'income', {account_id: till, paid_at: `${await day(-20)}T12:00:00Z`, due_date: await day(-20)});
  await open('Contas e caixas');
  await open('Lançamentos');
  // The form of an ordinary entry does not stay open over one that becomes a transfer.
  await edit('Retirada');
  await menu('Retirada', 'Juntar como transferência');
  await dialog.getByLabel('Onde o dinheiro entrou').waitFor();
  assert.deepEqual(await dialog.getByLabel('Onde o dinheiro entrou').locator('option').allTextContents(), ['Selecione o lançamento', `Caixa · Entrada no caixa · ${written(await day(-3))}`]);
  await shot('juntar');
  await dialog.getByRole('button', {name: 'Juntar como transferência'}).click();
  await dialog.waitFor({state: 'detached'});
  await row('Retirada').getByText('De Banco para Caixa').waitFor();
  await form.waitFor({state: 'detached'});
  const [pair] = await byName('Retirada');
  assert.deepEqual(await sides(pair), [['expense', 640, today, 'Banco'], ['income', 640, await day(-3), 'Caixa']]);
  await row('Entrada no caixa').first().waitFor();
  // The day of each side stays, unless it is changed here.
  await edit('Entrada no caixa');
  await form.getByText(`Na conta de destino, entrou em ${written(await day(-3))}`).waitFor();
  await shot('editar');
  await form.getByLabel('Valor').fill('650');
  await save();
  await closed();
  assert.deepEqual(await sides(pair), [['expense', 650, today, 'Banco'], ['income', 650, await day(-3), 'Caixa']]);
  await menu('Retirada', 'Separar em dois lançamentos');
  await alert.getByText('Volta a ser uma despesa em Banco e uma receita em Caixa').waitFor();
  await alert.getByRole('button', {name: 'Separar'}).click();
  await alert.waitFor({state: 'detached'});
  await row('Retirada').getByText('Despesa').waitFor();
  assert.deepEqual(await sides(pair), []);
  await edit('Retirada');
  await form.getByLabel('Valor').fill('641');
  const [away, here] = (await query(`select id from transactions where description in ('Retirada', 'Entrada no caixa') order by type`)).map(({id}) => id);
  const again = request();
  await link(away, here, again);
  await save();
  await page.getByText('Este lançamento virou parte de uma transferência em outro lugar').waitFor();
  await form.waitFor({state: 'detached'});
  assert.equal((await sides(again))[0][1], 650);
  await act('select unlink_transfer($1, $2)', [company_id, again]);
  await open('Contas e caixas');
  await open('Lançamentos');
  await menu('Longe demais', 'Juntar como transferência');
  await dialog.getByText(/^Nenhum lançamento de/).waitFor();
  await dialog.getByRole('button', {name: 'Cancelar'}).click();
  const had2 = await total();
  await menu('Transferência de Banco para Cofre', 'Excluir');
  await alert.getByText('Os dois lados são excluídos').waitFor();
  await alert.getByRole('button', {name: 'Excluir transferência'}).click();
  await alert.waitFor({state: 'detached'});
  assert.equal(await total(), had2 - 2);
  passed('tela: editar vale para os dois lados, e dá para juntar, separar e excluir');

  // 9. The other screens.
  await open('Contas a pagar');
  await page.getByRole('group', {name: 'Situação'}).getByRole('button', {name: /^Pagas/}).click();
  await row('Retirada').first().waitFor();
  assert.equal(await row('Depósito da semana').count() + await row('Transferência de').count(), 0);
  await open('Contas e caixas');
  await menu('Cofre', 'Excluir');
  await alert.getByRole('button', {name: 'Excluir conta'}).click();
  await page.getByText('“Cofre” tem transferências com outras contas').waitFor();
  await row('Cofre').getByRole('button', {name: 'Extrato'}).click();
  await page.getByRole('heading', {level: 1, name: 'Cofre'}).waitFor();
  assert.match(await row('Transferência de Cofre para Banco').innerText(), /Transferência\s/);
  assert.equal(await page.getByRole('cell', {name: /^(Receita|Despesa)$/}).count(), 0);
  await shot('extrato');
  passed('tela: contas a pagar não lista transferências, e o extrato da conta diz o que elas são');

  // 10. The statement of the bank.
  await entry('Pix recebido no caixa', 410, 'income', {account_id: till, paid_at: `${await day(-1)}T12:00:00Z`, due_date: await day(-1)});
  let files = 0;
  const upload = async (where, lines) => {
    await open('Conciliação bancária');
    await page.getByLabel('Conta ou caixa').selectOption({label: where});
    await page.locator('.loading-state').waitFor({state: 'detached'});
    await page.locator('input[type="file"]').setInputFiles({name: `extrato${++files}.csv`, mimeType: 'text/csv', buffer: Buffer.from(['Data;Descrição;Valor', ...lines.map(([text, value, date]) => `${written(date)};${text};${value.toFixed(2).replace('.', ',')}`)].join('\n'))});
    await row(lines[0][0]).waitFor();
  };
  const decision = name => page.getByLabel(`O que fazer com ${name}`);
  const confirm = () => page.locator('.reconciliation-confirm .primary').click();
  const ofBank = [['PIX ENVIADO PROPRIO', -410, today], ['TED PARA O COFRE', -77, today], ['TARIFA MENSAL', -12, today]];
  await upload('Banco', ofBank);
  assert.equal(await decision('PIX ENVIADO PROPRIO').inputValue(), '__review__');
  await row('PIX ENVIADO PROPRIO').getByText('“Pix recebido no caixa” entrou em Caixa').waitFor();
  await row('PIX ENVIADO PROPRIO').getByText('Transferência?', {exact: true}).waitFor();
  assert.equal(await decision('TARIFA MENSAL').inputValue(), '__new__');
  await decision('PIX ENVIADO PROPRIO').selectOption({label: `Transferência com Pix recebido no caixa, Caixa · ${written(await day(-1))}`});
  await decision('TED PARA O COFRE').selectOption({label: 'Transferência para Cofre'});
  await decision('TARIFA MENSAL').selectOption('__skip__');
  await row('TED PARA O COFRE').getByText('Transferência não tem categoria').waitFor();
  await page.getByText('Ao confirmar: 2 transferências registradas.').waitFor();
  await row('TED PARA O COFRE').scrollIntoViewIfNeeded();
  await shot('conciliar');
  let lost = 0;
  broken = async ({name}, reply) => { if (name === 'reconcile_transfer' && !lost++) { await reply(); return 'lost'; } };
  await confirm();
  await page.getByText('A conciliação foi interrompida').waitFor();
  await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
  await confirm();
  await page.getByText(/como transferência/).waitFor();
  broken = () => undefined;
  const fromBank = async name => (await query('select transfer_id as id from transactions where description = $1 and account_id = $2', [name, bank]))[0].id;
  assert.deepEqual(await sides(await fromBank('PIX ENVIADO PROPRIO')), [['expense', 410, today, 'Banco'], ['income', 410, await day(-1), 'Caixa']]);
  assert.deepEqual(await sides(await fromBank('TED PARA O COFRE')), [['expense', 77, today, 'Banco'], ['income', 77, today, 'Cofre']]);
  assert.equal((await query('select count(*)::int as n from transactions where amount in (410, 77)'))[0].n, 4);
  // In the other account, the line finds the side that is already there.
  await upload('Cofre', [['TED RECEBIDA', 77, today]]);
  assert.match(await decision('TED RECEBIDA').locator('option:checked').innerText(), /^Vincular a TED PARA O COFRE \(transferência\)/);
  await row('TED RECEBIDA').getByText('Transferência não tem categoria').waitFor();
  await confirm();
  await page.getByText(/1 movimentação conciliada/).waitFor();
  assert.equal((await query('select count(*)::int as n from bank_reconciliations br join transactions t on t.id = br.transaction_id where t.amount = 77'))[0].n, 2);

  // What the account already has for the line is not written again, and what else explains the line is said first.
  await entry('Saque lançado', 222, 'expense', {category_id: category});
  await entry('Reforço lançado', 222, 'income', {account_id: till});
  await entry('Mensal do banco', 333, 'expense', {category_id: category});
  await entry('Vai sumir', 444, 'income', {account_id: till});
  await entry('Venda qualquer', 555, 'income', {account_id: till});
  for (const name of ['Aluguel da loja', 'Curso']) await act(`insert into transactions (company_id, type, description, amount, due_date, account_id) values ($1, 'expense', $2, 555, $3, $4)`, [company_id, name, today, bank]);
  const [{id: interest}] = await act(`insert into transactions (company_id, type, description, amount, due_date, account_id) values ($1, 'income', 'Recebida com juros', 660, $2, $3) returning id`, [company_id, today, till]);
  await act('select settle_transaction($1, $2, $3, now(), $4, 666, false)', [interest, await at(interest), request(), till]);
  await entry('Já conciliada', 777, 'expense', {});
  await v3((await query(`select id from transactions where description = 'Já conciliada'`))[0].id, 'expense', 777, 'outra-referencia', bank, null);
  await entry('Entrada da conciliada', 777, 'income', {account_id: till});
  const many = [['SAQUE LANCADO', -222, today], ['MENSAL BANCO', -333, today], ['PIX SUMIDO', -444, today], ['PAGTO QUINHENTOS', -555, today], ['SAIDA COM JUROS', -666, today], ['PIX ENVIADO', -777, today]];
  await upload('Banco', many);
  const says = async (name, text) => row(name).getByText(text).waitFor();
  await decision('SAQUE LANCADO').selectOption({label: 'Transferência para Caixa'});
  await says('SAQUE LANCADO', /Usa “Saque lançado”.*Lá já está “Reforço lançado”/);
  await decision('SAQUE LANCADO').selectOption({label: `Transferência com Reforço lançado, Caixa · ${written(today)}`});
  await says('SAQUE LANCADO', 'Usa “Saque lançado”, que já está nesta conta');
  await decision('MENSAL BANCO').selectOption({label: 'Transferência para Caixa'});
  await says('MENSAL BANCO', 'e cria a entrada em Caixa');
  await decision('PIX SUMIDO').selectOption({label: `Transferência com Vai sumir, Caixa · ${written(today)}`});
  await says('PAGTO QUINHENTOS', 'Se não, escolha a baixa da conta em aberto.');
  assert.deepEqual([await decision('SAIDA COM JUROS').inputValue(), await decision('SAIDA COM JUROS').getByText('Recebida com juros').count()], ['__new__', 0]);
  await says('PIX ENVIADO', 'Existe uma conciliação muito parecida');
  await says('PIX ENVIADO', 'Duplicidade?');
  for (const name of ['PAGTO QUINHENTOS', 'SAIDA COM JUROS', 'PIX ENVIADO']) await decision(name).selectOption('__skip__');
  await act(`delete from transactions where description = 'Vai sumir'`);
  const then = await total();
  await confirm();
  await page.getByText('A conciliação foi interrompida').waitFor();
  await page.locator('[aria-busy="true"]').waitFor({state: 'detached'});
  assert.equal(await decision('PIX SUMIDO').inputValue(), '__review__');
  await says('PIX SUMIDO', 'O que você escolheu para a transferência mudou em outro lugar.');
  assert.equal(await total(), then + 1);
  assert.deepEqual(await sides(await fromBank('Saque lançado')), [['expense', 222, today, 'Banco'], ['income', 222, today, 'Caixa']]);
  assert.deepEqual(await sides(await fromBank('Mensal do banco')), [['expense', 333, today, 'Banco'], ['income', 333, today, 'Caixa']]);
  // One entry and two lines: it is of the line that chose it, and the other one writes its own.
  const [four, three, one] = [await day(-4), await day(-3), await day(-1)];
  const loose = await entry('Avulso do dia', 1500, 'expense', {paid_at: `${four}T12:00:00Z`, due_date: four});
  await entry('Assinatura', 1600, 'expense', {paid_at: `${four}T12:00:00Z`, due_date: four, installment_group_id: request(), installment_number: 1, installment_total: 1});
  await open('Lançamentos');
  await upload('Banco', [['ZXA', -1500, three], ['ZXB', -1500, one], ['ZXC', -1600, three]]);
  const toTill = {label: 'Transferência para Caixa'};
  await decision('ZXA').selectOption(toTill);
  await says('ZXA', 'Usa “Avulso do dia”');
  await decision('ZXA').selectOption(loose);
  await decision('ZXB').selectOption(toTill);
  await says('ZXB', 'Cria também a entrada em Caixa');
  await says('ZXC', 'se o dinheiro foi entre suas contas, escolha “Transferência”');
  await decision('ZXC').selectOption(toTill);
  await says('ZXC', '“Assinatura” já está nesta conta');
  const before3 = await total();
  await confirm();
  await page.getByText(/3 movimentações conciliadas/).waitFor();
  assert.equal(await total(), before3 + 4);
  assert.deepEqual(await sides(await fromBank('Avulso do dia')), []);
  assert.deepEqual([await sides(await fromBank('ZXB')), await sides(await fromBank('ZXC'))], [1500, 1600].map((amount, index) => ['expense', 'income'].map(type => [type, amount, [one, three][index], type === 'expense' ? 'Banco' : 'Caixa'])));
  // The only other account was turned off: what it already has can still be the other side.
  await entry('Saldo final', 888, 'expense', {account_id: safe});
  const others = [till, safe];
  await act('update financial_accounts set active = false where id = any($1)', [others]);
  await open('Lançamentos');
  await upload('Banco', [['SALDO DA OUTRA CONTA', 888, today]]);
  await says('SALDO DA OUTRA CONTA', '“Saldo final” saiu de Cofre');
  await decision('SALDO DA OUTRA CONTA').selectOption({label: `Transferência com Saldo final, Cofre · ${written(today)}`});
  await confirm();
  await page.getByText(/como transferência/).waitFor();
  assert.deepEqual(await sides(await fromBank('SALDO DA OUTRA CONTA')), [['expense', 888, today, 'Cofre'], ['income', 888, today, 'Banco']]);
  await act('update financial_accounts set active = true where id = any($1)', [others]);
  passed('tela: a Conciliação não repete o que já está lançado, não decide sozinha e diz o que mais explica a linha');

  // Small and dark, with nothing cut.
  await page.emulateMedia({colorScheme: 'dark'});
  await page.setViewportSize({width: 900, height: 620});
  await open('Lançamentos');
  await page.getByRole('button', {name: /Novo lançamento/}).click();
  await form.getByRole('button', {name: 'Transferência'}).click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await shot('pequena');
  assert.deepEqual([outside, unknown, pageErrors], [[], [], []]);
  passed('tela: a linha do extrato vira transferência, e a da outra conta encontra o lado que já existe');

  // 11. Deleting: one side takes the other. An account in use stays, a whole company goes.
  await assert.rejects(act('delete from financial_accounts where id = $1', [safe]), error => error.code === '23503');
  const existing = await total();
  await act('delete from transactions where id = $1', [await side(first, 'income')]);
  assert.deepEqual([await sides(first), await total()], [[], existing - 2]);
  await act('delete from transactions where account_id = $1 and transfer_id <> $2', [safe, second]);
  await act('delete from financial_accounts where id = $1', [safe]);
  await act('delete from transactions where transfer_id = $1', [second]);
  assert.deepEqual(await sides(second), []);
  // The history of changes already keeps a company from being deleted. Without it, the transfers do not.
  await db.exec(`do $$ declare r record; begin for r in select tgrelid::regclass as t, tgname from pg_trigger where tgfoid = 'capture_audit_log'::regproc loop execute format('drop trigger %I on %s', r.tgname, r.t); end loop; end $$`);
  await query('delete from companies where id = $1', [company_id]);
  assert.equal(await total(), 0);
  passed('excluir um lado exclui os dois; conta com transferência não é excluída; a empresa inteira é');

  console.log(JSON.stringify({ok: true, results}, null, 2));
} catch (error) {
  console.error(JSON.stringify({results}, null, 2));
  throw error;
} finally {
  await browser?.close();
  await server?.close();
  await database?.db.close();
  await fs.rm(artifacts, {recursive: true, force: true});
}
