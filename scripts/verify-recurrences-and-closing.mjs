// JavaScript · recurrences and monthly closing, on the real rules of the database · Windows/Chromium · Node/Playwright/PGlite
// Shows the defects on the database as it was, applies the migration that repairs them, and then uses the built app on it.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createApi, createDatabase } from './local-database.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-recurrences-and-closing-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'recurrences-fixture-key';
const address = 'http://127.0.0.1:4179';
const repair = '20261224223000_recurrences_and_monthly_closing.sql';
const ana = '11111111-1111-4111-8111-111111111111', rui = '33333333-3333-4333-8333-333333333333';
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  const position = names.indexOf(repair);
  assert.notEqual(position, -1, `${repair} is missing`);
  await migrate(names.slice(0, position));

  /** Straight to the database, or as the app does it: as a person, under the policies. */
  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values, user = ana) => (await as(user, tx => tx.query(sql, values))).rows;
  await query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'ana@example.invalid', '{"full_name":"Ana de Teste"}'), ($2, 'rui@example.invalid', '{"full_name":"Rui de Teste"}')`, [ana, rui]);
  await act(`select create_company_with_owner('Oficina de teste')`);
  const [{id: company_id}] = await query('select id from companies');
  await query(`insert into company_members (company_id, user_id, role) values ($1, $2, 'viewer')`, [company_id, rui]);
  const add = async (table, row) => {
    const data = {company_id, ...row}, keys = Object.keys(data);
    return (await act(`insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  const relation = (id, kind) => act('update business_partners set kind = $2 where id = $1', [id, kind]);
  const generate = user => act('select materialize_recurring_transactions($1, current_date + 90) as created', [company_id], user).then(rows => rows[0].created);
  const entries = async id => (await query('select count(*)::int as total from transactions where recurring_rule_id = $1', [id]))[0].total;
  const stopped = () => query(`select source_id, title, message, severity, target_page from alerts where kind = 'recurrence_stopped' and active order by title`);
  const [{base}] = await query('select current_date::text as base'); // the same until the end, even if the day turns meanwhile
  const day = async days => (await query('select ($1::date + $2::int)::text as day', [base, days]))[0].day;
  const addRule = async (type, description, amount, days, more) => {
    const start = await day(days);
    return add('recurring_rules', {type, description, amount, frequency: 'monthly', start_date: start, next_due_date: start, ...more});
  };

  // 1. One refused recurrence stops every recurrence of the company.
  const central = await add('business_partners', {kind: 'both', name: 'Imobiliária Central'});
  const maria = await add('business_partners', {kind: 'both', name: 'Maria Souza'});
  const rent = await addRule('expense', 'Aluguel', 2000, 3, {partner_id: central});
  const light = await addRule('expense', 'Energia', 300, 5);
  const monthly = await addRule('income', 'Mensalidade', 900, 7, {partner_id: maria});
  await relation(central, 'customer');
  await assert.rejects(generate(), /Business partner must belong/);
  assert.deepEqual(await Promise.all([rent, light, monthly].map(entries)), [0, 0, 0]);

  // 2. The closing leaves out the expenses of a category whose group is an income one. Each entry has its own power of
  // two in cents, so the total of a line tells which entries are in it.
  const groups = ['revenue', 'other_income', 'tax', 'cost', 'operating_expense', 'other_expense', null];
  const [{month, year, today}] = await query(`select to_char(current_date - interval '1 month', 'YYYY-MM') as month, to_char(current_date - interval '3 months', 'YYYY-MM') as year, now() as today`);
  const lines = {revenue: 0, other_income: 0, taxes: 0, costs: 0, operating_expenses: 0, other_expenses: 0};
  const pay = (type, cents, period, category_id = null) => add('transactions', {type, description: 'Teste', amount: cents / 100, status: 'paid', due_date: `${period}-10`, paid_at: `${period}-10T15:00:00Z`, category_id});
  let cents = 1;
  for (const group of [...groups, 'none']) {
    const category = group === 'none' ? null : await add('categories', {name: `Grupo ${group}`, type: 'both', dre_group: group});
    for (const type of ['income', 'expense']) {
      const line = type === 'income' ? (group === 'other_income' ? 'other_income' : 'revenue')
        : {tax: 'taxes', cost: 'costs', other_expense: 'other_expenses'}[group] ?? 'operating_expenses';
      await pay(type, cents, month, category);
      lines[line] += cents;
      cents *= 2;
    }
  }
  const close = period => act('select * from close_monthly_financial_period($1, $2)', [company_id, `${period}-01`]).then(rows => rows[0]);
  const wrong = await close(month);
  assert.notEqual(wrong.snapshot.dre.net_result, wrong.snapshot.result);
  await query(`update monthly_financial_closings set ai_summary = 'Resumo com os números antigos'`);
  await pay('income', 35, year);
  await pay('expense', 800_000, year);
  await assert.rejects(close(year), /numeric field overflow/);
  passed('banco de antes: uma recusada para todas, a DRE não fecha com o mês e um mês de centavos não fecha');

  // The owner may paste the file twice.
  assert.deepEqual([await migrate([repair]), await migrate([repair])], [1, 0].map(meses_fechados_corrigidos => [{resultado: 'Pronto: recorrências e fechamento mensal atualizados.', meses_fechados_corrigidos}]));
  await migrate(names.slice(position + 1));

  const [{snapshot, ai_summary, revision}] = await query('select * from monthly_financial_closings');
  const [{preview: current}] = await act('select get_monthly_close_preview($1, $2) as preview', [company_id, `${month}-01`]);
  for (const {dre, income, expense, result} of [snapshot, current]) {
    assert.deepEqual(Object.fromEntries(Object.keys(lines).map(line => [line, Math.round(dre[line] * 100)])), lines);
    assert.deepEqual([dre.net_result, dre.revenue + dre.other_income].map(value => value.toFixed(2)), [result, income].map(value => value.toFixed(2)));
    assert.equal(Math.round((dre.taxes + dre.costs + dre.operating_expenses + dre.other_expenses) * 100), Math.round(expense * 100));
  }
  assert.deepEqual(snapshot, current);
  assert.deepEqual([ai_summary, revision], [null, 2]);
  assert.equal(Number((await close(year)).margin).toFixed(2), '-22856.14');
  passed('fechamento: cada valor na sua linha, o mês já fechado foi acertado e o mês de centavos fecha');

  // 3. The app on the repaired database.
  const answer = await createApi(database, unknown);
  await built;
  server = await preview({...app, preview: {host: '127.0.0.1', port: 4179, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  let requests = [], answering = 0, broken = () => undefined;

  async function signIn(user) {
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'UTC'});
    await context.clock.setFixedTime(today); // the day of the database, even if it turns meanwhile
    await context.route('**/*', async route => {
      const request = route.request(), {hostname, pathname} = new URL(request.url());
      if (hostname === '127.0.0.1') return route.continue();
      if (hostname !== 'valora-ui-test.invalid') return outside.push(hostname), route.abort();
      const asked = {method: request.method(), name: pathname.split('/').pop(), sent: request.postDataJSON()};
      requests.push(asked);
      answering += 1;
      const reply = () => answer(request, user);
      await route.fulfill(await broken(asked, reply) ?? await reply()).catch(() => {});
      answering -= 1;
    });
    await context.addInitScript(id => {
      const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
      const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
      localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid', app_metadata: {}, user_metadata: {full_name: 'Pessoa de Teste'}, created_at: '2026-01-02T12:00:00Z'}}));
    }, user);
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(address);
    await page.getByRole('heading', {level: 1}).first().waitFor();
    return page;
  }
  const page = await signIn(ana);

  /** The screen and the database change a little after a click: reads until they are as expected. */
  async function becomes(read, expected) {
    const limit = Date.now() + 30_000;
    let actual = await read();
    while (!isDeepStrictEqual(actual, expected) && Date.now() < limit) {
      await page.waitForTimeout(50);
      actual = await read();
    }
    assert.deepEqual(actual, expected);
  }
  /** Every request was answered, and the screen had the time to show it. */
  const settled = async () => {
    await becomes(() => answering, 0);
    await page.waitForTimeout(100);
  };
  const menu = title => page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: new RegExp(`^${title}(,|$)`)});
  const open = async title => {
    await menu(title).click();
    await page.getByRole('heading', {name: title, level: 1}).waitFor();
  };
  const form = page.locator('form.form-panel');
  const field = (label, place = form) => place.locator('label').filter({hasText: new RegExp(`^${label}`)}).locator('input, select');
  const chosen = label => field(label).evaluate(select => select.selectedOptions[0].text);
  const row = name => page.getByRole('row', {name: new RegExp(`^${name}`)});
  const button = (name, action) => row(name).getByRole('button', {name: action, exact: true});
  const more = name => row(name).getByRole('button', {name: /^Mais opções de/});
  const option = action => page.getByRole('menuitem', {name: action, exact: true});
  /** “Editar” is in sight; the rest is in the menu of the row. */
  const press = async (name, action) => {
    requests = [];
    if (action === 'Editar') return button(name, action).click();
    await more(name).click();
    await option(action).click();
  };
  const edit = name => press(name, 'Editar');
  const warnings = () => form.getByRole('alert').allInnerTexts();
  const save = async () => {
    requests = [];
    await form.getByRole('button', {name: /^Salvar/}).click();
    await page.waitForFunction(() => !document.querySelector('form.form-panel') || document.querySelector('form.form-panel [role="alert"]'));
    return await form.count() ? (await warnings()).join(' ') : 'salvo';
  };
  const remove = async name => {
    await press(name, 'Excluir');
    await page.getByRole('alertdialog').getByRole('button', {name: /^Excluir/}).click();
  };
  const refresh = () => page.getByRole('button', {name: 'Atualizar 90 dias'}).click();
  const kind = async id => (await query('select kind from business_partners where id = $1', [id]))[0].kind;
  const notice = page.locator('.workspace-content > .notice');
  const words = text => text.replace(/\s+/g, ' ').trim();
  const amounts = text => words(text).match(/[−-]?R\$ [\d.,]+/)[0];
  const metric = async label => amounts(await page.locator('.metric').filter({hasText: label}).innerText());
  /** The number in the menu follows the alerts of the database. */
  const counted = () => becomes(async () => {
    await act('select refresh_company_alerts($1)', [company_id]);
    const unread = (await act('select * from list_company_alerts($1)', [company_id])).filter(alert => !alert.is_read).length;
    return await menu('Alertas').getAttribute('aria-label') === (unread ? `Alertas, ${unread} ${unread === 1 ? 'não lido' : 'não lidos'}` : 'Alertas');
  }, true);
  const gate = () => { let pass; const passed = new Promise(resolve => { pass = resolve; }); return {passed, pass}; };
  /** What the screen does before the database finishes updating the recurrences. */
  const meanwhile = async run => {
    const updating = gate();
    broken = ({name}) => name === 'materialize_recurring_transactions' ? updating.passed : undefined;
    try { await run(); } finally { broken = () => undefined; updating.pass(); }
  };
  /** As it was before the entries of the recurrence were created. */
  const rewind = async id => {
    await query('delete from transactions where recurring_rule_id = $1', [id]);
    await query('update recurring_rules set next_due_date = start_date where id = $1', [id]);
  };

  const written = date => date.split('-').reverse().join('/');
  const [{start: rentDay}] = await query('select start_date::text as start from recurring_rules where id = $1', [rent]);
  const reason = `Faltam os lançamentos a partir de ${written(rentDay)}, porque “Imobiliária Central” consta só como cliente. Em Clientes, mude a relação para “Cliente e fornecedor”.`;
  const title = 'A recorrência “Aluguel” não está gerando lançamentos';
  assert.deepEqual(await stopped(), [{source_id: rent, title, message: reason, severity: 'critical', target_page: 'customers'}]);
  assert.deepEqual(await Promise.all([rent, light, monthly].map(entries)), [0, 3, 3]);
  const alert = page.getByRole('listitem').filter({hasText: title});
  await alert.waitFor();
  await counted();
  passed('ao abrir: as outras recorrências geram, e o Início e o menu mostram a que parou');

  await open('Alertas');
  assert((await alert.innerText()).includes(reason));
  await alert.getByRole('button', {name: 'Ver clientes'}).click();
  await page.getByRole('heading', {name: 'Clientes', level: 1}).waitFor();
  passed('alerta: diz o motivo e leva para onde se conserta');

  await edit('Imobiliária Central');
  await field('Telefone').fill('(11) 5555-0100');
  assert.equal(await save(), 'salvo');
  assert.deepEqual([await kind(central), 'kind' in requests.find(({method}) => method === 'PATCH').sent], ['customer', false]);
  await edit('Imobiliária Central');
  await open('Fornecedores');
  assert.deepEqual([await form.count(), await kind(central)], [0, 'customer']);
  passed('cadastro: editar o telefone não reenvia a relação, e o formulário aberto não passa de Clientes para Fornecedores');

  await open('Recorrências');
  assert.equal(words(await notice.innerText()), `1 recorrência não está gerando lançamentos Aluguel: ${reason}`);
  assert.match(await row('Aluguel').innerText(), /Com erro/);
  assert.match(await row('Energia').innerText(), /Ativa/);
  await page.getByText('1 sem gerar lançamentos').waitFor();
  await page.screenshot({path: path.join(artifacts, 'recurrences.png')});
  await edit('Aluguel');
  assert.equal(await chosen('Fornecedor'), 'Sem vínculo');
  /** Why a field shows none of what was chosen. */
  const notes = () => form.locator('small').allInnerTexts();
  const leaves = (reason, name) => `${reason}. Ao salvar, a recorrência fica sem ${name}.`;
  assert.deepEqual(await notes(), [leaves('“Imobiliária Central” consta só como cliente', 'fornecedor')]);
  assert.equal(await save(), 'salvo');
  await becomes(async () => [await entries(rent), await stopped(), await notice.count()], [3, [], 0]);
  assert.deepEqual(await query('select amount::text from recurring_rules where id = $1', [rent]), [{amount: '2000.00'}]);
  assert.match(await row('Aluguel').innerText(), /Ativa/);
  passed('Recorrências: aponta a que parou, e salvar como o formulário mostra põe para andar');

  const till = await add('financial_accounts', {name: 'Conta da oficina', kind: 'checking'});
  const gone = {account_id: await add('financial_accounts', {name: 'Conta antiga', kind: 'checking'}), category_id: await add('categories', {name: 'Categoria antiga', type: 'expense'}), cost_center_id: await add('cost_centers', {name: 'Centro antigo'}), partner_id: await add('business_partners', {kind: 'supplier', name: 'Fornecedor antigo'})};
  const phone = await addRule('expense', 'Telefone', 80, 4, gone);
  for (const [column, table] of Object.entries({account_id: 'financial_accounts', category_id: 'categories', cost_center_id: 'cost_centers', partner_id: 'business_partners'})) await act(`update ${table} set active = false where id = $1`, [gone[column]]);
  await open('Categorias');
  await open('Recorrências');
  assert.match(words(await row('Telefone').innerText()), /Fornecedor antigo.*Categoria antiga Centro antigo/);
  await edit('Telefone');
  assert.deepEqual(await Promise.all(['Conta', 'Categoria', 'Centro', 'Fornecedor'].map(chosen)), ['Conta antiga · inativa', 'Categoria antiga · inativa', 'Centro antigo · inativo', 'Fornecedor antigo · inativo']);
  assert.equal(await save(), 'salvo');
  assert.deepEqual((await query('select account_id, category_id, cost_center_id, partner_id from recurring_rules where id = $1', [phone]))[0], gone);
  /** What was sent to the recurrences since the last save or click, once the screen has read them again. */
  const sent = async methods => {
    await becomes(() => requests.filter(({name}) => name === 'recurring_rules').map(({method}) => method), [...methods, 'GET']);
    await settled();
  };
  await sent(['PATCH']);
  await becomes(() => query(`select t.due_date = t.recurrence_date and (t.amount, t.account_id, t.category_id, t.cost_center_id, t.partner_id) = (r.amount, r.account_id, r.category_id, r.cost_center_id, r.partner_id) as same from transactions t join recurring_rules r on r.id = t.recurring_rule_id where r.id = $1`, [phone]), Array(3).fill({same: true}));
  passed('Recorrências: o que foi desativado depois continua à vista, continua salvo e vai para os lançamentos');

  const rows = () => page.locator('tbody tr').evaluateAll(all => all.map(one => one.querySelector('strong').innerText));
  for (const [action, active, label] of [['Pausar', false, 'Pausada'], ['Reativar', true, 'Ativa']]) {
    let order;
    requests = [];
    await meanwhile(async () => {
      await more('Energia').click();
      await option(action).dblclick({delay: 150}); // the menu is gone between the two clicks
      await row('Energia').getByText(label, {exact: true}).waitFor();
      order = await rows();
    });
    await sent(['PATCH']);
    await row('Energia').getByText(label, {exact: true}).waitFor();
    assert.deepEqual([await rows(), await query('select active from recurring_rules where id = $1', [light])], [order, [{active}]]);
    await edit('Energia');
    assert.equal(await save(), 'salvo');
    await sent(['PATCH']);
    assert.deepEqual(await query('select active from recurring_rules where id = $1', [light]), [{active}]); // saving does not turn a paused one on
  }
  passed('Recorrências: um clique duplo em Pausar ou em Reativar vale por um, e a linha vai na hora para o lugar dela');

  await page.getByRole('button', {name: 'Nova recorrência'}).click();
  await field('Descrição').fill('Internet');
  await field('Valor').fill('100');
  await field('Início').focus();
  await page.keyboard.type('030426');
  await page.keyboard.press('Tab');
  assert.equal(await field('Início').inputValue(), '03/04/2026'); // and not the year 26
  await field('Início').fill('0202-03-03'); // a digit is missing
  await form.getByRole('button', {name: /^Salvar/}).click();
  assert.equal(await field('Início').evaluate(input => input.validity.valid), false);
  assert.deepEqual(await query(`select id from recurring_rules where description = 'Internet'`), []);
  const start = await day(10);
  await field('Descrição').fill('Segurança');
  await field('Início').fill(start);
  await field('Término').fill(await day(45));
  await field('Conta').selectOption({label: 'Conta da oficina'});
  assert.equal(await save(), 'salvo');
  await becomes(() => query(`select r.account_id is not null as account, num_nonnulls(r.category_id, r.cost_center_id, r.partner_id) as others, r.active, count(t.id)::int as entries, min(t.due_date)::text as first from recurring_rules r left join transactions t on t.recurring_rule_id = r.id where r.description = 'Segurança' group by r.id`), [{account: true, others: 0, active: false, entries: 2, first: start}]);
  const [{id: guard}] = await query(`select id from recurring_rules where description = 'Segurança'`);
  const plan = async name => (await query('select amount::int, frequency, start_date::text as start, end_date::text as end, next_due_date::text as next, active from recurring_rules where description = $1', [name]))[0];
  const state = async () => [(await plan('Segurança')).active, await entries(guard)];
  const over = async () => {
    await row('Segurança').getByText('Encerrada').waitFor();
    assert.match(words(await row('Segurança').innerText()), /^Segurança Despesa — Mensal, até/);
    assert.deepEqual(await row('Segurança').locator('[role="menuitem"]').allTextContents(), ['Excluir']); // and not "Pausar" or "Reativar"
  };
  await over();
  // It takes the place of the one paused just above it, with "Editar" under the second half of a double click.
  const above = (await rows())[(await rows()).indexOf('Segurança') - 1];
  await press(above, 'Pausar');
  await row(above).getByText('Pausada').waitFor();
  await page.mouse.down({clickCount: 2});
  await page.mouse.up({clickCount: 2});
  assert.equal(await form.count(), 0);
  await sent(['PATCH']);
  await press(above, 'Reativar');
  await sent(['PATCH']);
  const active = page.getByText('Ativa', {exact: true}); // and not "Reativar"
  const hint = form.getByText('Volta a criar lançamentos');
  const until = async days => {
    await edit('Segurança');
    assert.equal(await hint.count(), 0);
    await field('Término').fill(await day(days));
    const says = await hint.allInnerTexts();
    assert.equal(await save(), 'salvo');
    await sent(['PATCH']);
    return says;
  };
  const {next: coming} = await plan('Segurança');
  assert.deepEqual(await until(400), [`Volta a criar lançamentos a partir de ${written(coming)}. Para começar depois, mude o Início.`]);
  await row('Segurança').filter({has: active}).waitFor();
  assert.deepEqual(await state(), [true, 3]);
  assert.deepEqual(await until(80), []);
  await over();
  assert.deepEqual(await state(), [false, 3]);
  // Another start, even on that last day, brings it back too: it creates the entry of the day, and ends again.
  await edit('Segurança');
  await field('Início').fill(await day(80));
  assert.equal(await hint.count(), 0);
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  await over();
  assert.deepEqual(await state(), [false, 4]);
  // An older version of the app shortens the end date and leaves the recurrence active.
  await act(`update recurring_rules set active = true where description = 'Segurança'`);
  await open('Categorias');
  await open('Recorrências');
  await over();
  passed('término: a recorrência gera até ele e aparece como encerrada; adiar traz de volta e o formulário diz a partir de quando, e antecipar encerra na hora');

  // An older version of the app still saves it.
  const typo = await add('recurring_rules', {type: 'expense', description: 'Internet', amount: 100, frequency: 'monthly', start_date: '0026-03-03', next_due_date: '0026-03-03', partner_id: maria});
  const yearly = await add('recurring_rules', {type: 'expense', description: 'Anuidade', amount: 700, frequency: 'yearly', start_date: '1995-02-10', next_due_date: await day(200)});
  const warranty = await addRule('expense', 'Garantia', 40, 200); // after the 90 days: nothing was created from it
  await act('update recurring_rules set start_date = $2 where id = $1', [warranty, await day(30)]); // and it corrects the start, but not the next entry
  await rewind(light);
  await refresh();
  await becomes(async () => [await entries(typo), await entries(light), (await stopped()).map(({message}) => message)], [0, 3, ['Faltam os lançamentos a partir de 03/03/0026. Em Recorrências, confira a data de início e os outros dados.']]);
  await row('Internet').getByText('03/03/0026').waitFor();
  assert.equal((await rows()).at(-1), 'Segurança'); // the one that ended goes last, even left active
  await edit('Segurança');
  await field('Término').fill(''); // and without an end date it goes on
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  await row('Segurança').filter({has: active}).waitFor();
  await edit('Internet');
  assert.match(await field('Início').evaluate(input => input.validationMessage), /^A data não pode ser antes de/);
  await form.getByRole('button', {name: 'Cancelar'}).click();
  const repeats = async id => `Esta recorrência já criou lançamentos até ${(await query(`select to_char(max(recurrence_date), 'DD/MM/YYYY') as day from transactions where recurring_rule_id = $1`, [id]))[0].day}. Em Início, escolha a data do próximo, depois desse dia.`;
  const elsewhere = 'Esta recorrência acabou de mudar. Confira os dados antes de salvar.';
  const unanswered = 'Não foi possível atualizar esta recorrência.';
  const restart = async (name, days) => {
    await edit(name);
    await field('Início').fill(await day(days));
    const answer = await save();
    if (answer === 'salvo') await sent(['PATCH']);
    return answer;
  };
  // It had none yet, then chosen after the ones it has: before its next one, and paused, far after it.
  assert.equal(await restart('Garantia', 3), 'salvo');
  assert.equal(await entries(warranty), 3);
  assert.equal(await restart('Garantia', 80), 'salvo');
  assert.equal(await entries(warranty), 4);
  await meanwhile(async () => {
    await press('Garantia', 'Pausar');
    await row('Garantia').getByText('Pausada').waitFor();
    await edit('Garantia');
    await field('Início').fill(await day(150));
    assert.equal(await save(), 'salvo');
  });
  await sent(['PATCH']);
  const {start: far, next: after, active: on} = await plan('Garantia');
  assert.deepEqual([far, after, on], [await day(150), await day(150), false]);
  await press('Garantia', 'Reativar');
  await sent(['PATCH']);
  await row('Garantia').filter({has: active}).waitFor();
  // And back. The due date of its last entry was moved, but it is still the one of that day.
  await act('update transactions set due_date = due_date - 40 where recurring_rule_id = $1 and recurrence_date = $2', [warranty, await day(80)]);
  assert.equal(await restart('Garantia', -60), await repeats(warranty));
  broken = ({name}) => name === 'transactions' ? {status: 503, json: {message: 'fixture'}} : undefined;
  assert.equal(await save(), unanswered);
  assert.equal(requests.filter(({name}) => name === 'transactions').length, 1); // it does not insist while the person waits
  broken = () => undefined;
  await field('Início').fill(await day(87));
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  assert.equal(await entries(warranty), 5);
  // What repeated every year is to repeat every month: not only from next year on.
  const domain = await addRule('expense', 'Domínio', 50, 2, {frequency: 'yearly'});
  await open('Categorias');
  await open('Recorrências');
  await row('Domínio').waitFor();
  await generate(ana); // another computer creates its entry, and the list was not read again yet
  await edit('Domínio');
  await field('Frequência').selectOption({label: 'Mensal'});
  assert.equal(await save(), await repeats(domain));
  await field('Início').fill(await day(33));
  assert.equal(await save(), elsewhere); // the list is from before that entry
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  assert.equal(await entries(domain), 3);
  await edit('Domínio');
  await field('A cada').fill('2');
  assert.equal(await save(), await repeats(domain));
  await field('Início').fill(await day(66));
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  assert.deepEqual(await query(`select interval_count, next_due_date = start_date + interval '2 months' as later from recurring_rules where id = $1`, [domain]), [{interval_count: 2, later: true}]);
  passed('início e repetição: mudar um deles faz recomeçar no Início, que precisa vir depois do último lançamento criado');

  // Two computers: the list on the screen is from before what the other one did.
  const changes = (name, set) => act(`update recurring_rules set ${set}, updated_at = now() + interval '7 microseconds' where description = $1`, [name]); // PGlite keeps only the milliseconds of now()
  const inForm = async () => [await chosen('Frequência'), ...(await Promise.all(['Início', 'Término', 'Valor'].map(label => field(label).inputValue()))).map(text => text.split('/').reverse().join('-'))];
  /** Saving and pausing write the time: by it, the other computer knows that its list is old. */
  const stamped = async name => (await query('select updated_at = $2 as now from recurring_rules where description = $1', [name, today]))[0].now;
  const next = await day(565), end = await day(900);
  await meanwhile(async () => {
    await edit('Anuidade');
    await field('Valor').fill('750');
    assert.equal(await save(), 'salvo');
    assert(await stamped('Anuidade'));
    // It creates the entry of this year.
    await add('transactions', {type: 'expense', description: 'Anuidade', amount: 750, due_date: await day(200), recurring_rule_id: yearly, recurrence_date: await day(200)});
    await changes('Anuidade', `next_due_date = '${next}'`);
    await edit('Anuidade');
    assert.equal(await field('Valor').inputValue(), '750');
    await field('Término').fill(end);
    assert.equal(await save(), elsewhere);
    await row('Anuidade').getByText(written(next)).waitFor();
    assert.equal(await save(), 'salvo');
  });
  await sent(['PATCH']);
  assert.deepEqual(await plan('Anuidade'), {amount: 750, frequency: 'yearly', start: '1995-02-10', end, next, active: true});
  // It changes the value and when the recurrence repeats, before the form opens here or with it already open. Here, only
  // the value: the form keeps what was typed, shows the rest as it is now, and asks for a look before it is saved.
  for (const [amount, days, formOpen] of [['760', 300, false], ['770', 310, true]]) {
    const start = await day(days);
    const change = () => changes('Anuidade', `amount = 1, frequency = 'monthly', start_date = '${start}', end_date = null, next_due_date = '${start}'`);
    if (!formOpen) await change();
    await edit('Anuidade');
    await field('Valor').fill(amount);
    if (formOpen) {
      await change();
      await refresh();
      await becomes(warnings, [elsewhere]);
      // It stays until this one is saved, whatever else is done. What the list says is not about the form.
      broken = ({name, method}) => name === 'recurring_rules' && method === 'PATCH' ? {status: 500, json: {message: 'fixture'}} : undefined;
      await press('Energia', 'Pausar');
      await page.locator('.notice--held').getByText('fixture').waitFor();
      assert.deepEqual(await warnings(), [elsewhere]);
      broken = () => undefined;
      await refresh();
      await sent(['PATCH']);
      assert.deepEqual(await warnings(), [elsewhere]);
    } else assert.equal(await save(), elsewhere);
    assert.deepEqual(await inForm(), ['Mensal', start, '', amount]);
    assert.equal(await save(), 'salvo');
    await sent(['PATCH']);
    assert.deepEqual(await plan('Anuidade'), {amount: Number(amount), frequency: 'monthly', start, end: null, next: start, active: true});
  }
  // The same name and the same numbers on both, and a pause: nothing to look at again, and it stays paused.
  await edit('Anuidade');
  await field('Descrição').fill('Anuidade do site ');
  await field('Valor').fill('780,00');
  await field('A cada').fill('02');
  await changes('Anuidade', `description = 'Anuidade do site', amount = 780, interval_count = 2, active = false`);
  await refresh();
  await row('Anuidade').getByText('Pausada').waitFor();
  assert.deepEqual(await warnings(), []);
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  // It changes the value and sets an end date. Here, only the start: the value is the same, written in another way.
  const later = await day(320);
  await changes('Anuidade do site', `amount = 790, end_date = '${end}'`);
  await edit('Anuidade do site');
  await field('Valor').fill('780,00');
  await field('Início').fill(later);
  assert.equal(await save(), elsewhere);
  assert.deepEqual(await inForm(), ['Mensal', later, end, '790']);
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  assert.deepEqual(await plan('Anuidade do site'), {amount: 790, frequency: 'monthly', start: later, end, next: later, active: false});
  // It creates the entries after this one asked for them, and before this one saves another start.
  await rewind(light);
  await open('Categorias');
  await open('Recorrências');
  await edit('Energia');
  await field('Início').fill(await day(8));
  broken = async ({name, method}) => {
    if (name !== 'recurring_rules' || method !== 'PATCH') return;
    broken = () => undefined;
    await generate(ana);
  };
  assert.equal(await save(), elsewhere);
  assert.equal(await entries(light), 3);
  // Another one is paused, and the list shows it as the database has it. When that ends, this answer is still here.
  await changes('Garantia', 'amount = 45');
  await meanwhile(async () => {
    await press('Garantia', 'Pausar');
    await row('Garantia').getByText('Pausada').waitFor();
    assert.deepEqual([amounts(await row('Garantia').innerText()), await stamped('Garantia')], ['−R$ 45,00', true]);
    assert.equal(await save(), await repeats(light));
  });
  await sent([]);
  assert.deepEqual(await warnings(), [await repeats(light)]);
  await form.getByRole('button', {name: 'Cancelar'}).click();
  // It deletes the recurrence.
  await act('delete from recurring_rules where id = $1', [domain]);
  await edit('Domínio');
  await field('Valor').fill('55');
  const deleted = async name => assert.deepEqual([await warnings(), await row(name).count(), await form.getByRole('button', {name: 'Salvar alterações'}).isDisabled()], [['Esta recorrência foi excluída.'], 0, true]);
  assert.equal(await save(), 'Esta recorrência foi excluída.');
  await settled();
  await deleted('Domínio');
  assert.equal(await field('Valor').inputValue(), '55');
  // Another one, noticed by the list, with its form open and a click on its row.
  await act('delete from recurring_rules where id = $1', [yearly]);
  await edit('Anuidade');
  assert.deepEqual(await warnings(), []);
  await press('Anuidade', 'Reativar');
  await sent(['PATCH']);
  await deleted('Anuidade');
  await form.getByRole('button', {name: 'Cancelar'}).click();
  passed('dois computadores: salvar aqui não desfaz nem repete o que o outro fez, e o formulário mostra o que mudou no meio');

  // The type and the classification. The type it already has changes nothing, and another one says what no longer fits.
  const links = () => Promise.all(['Conta', 'Categoria', 'Centro', '(Cliente|Fornecedor)'].map(chosen));
  const choose = async options => { for (const [label, option] of Object.entries(options)) await field(label).selectOption({label: option}); };
  const type = name => form.getByRole('button', {name}).click();
  await edit('Telefone');
  const original = await links();
  await type('Despesa');
  assert.deepEqual([await links(), await notes()], [original, []]);
  await type('Receita');
  assert.deepEqual([await links(), await notes()], [[original[0], 'Sem categoria', original[2], 'Sem vínculo'], [leaves('“Categoria antiga” não aceita receitas', 'categoria'), leaves('“Fornecedor antigo” consta só como fornecedor', 'cliente')]]);
  await type('Despesa');
  // The other computer changes the type, and what goes with it.
  await changes('Telefone', `type = 'income', description = 'Celular', account_id = null, category_id = (select id from categories where name = 'Grupo revenue'), partner_id = '${central}'`);
  await refresh();
  await becomes(links, ['Definir na baixa', 'Grupo revenue', original[2], 'Imobiliária Central']);
  assert.deepEqual([await field('Descrição').inputValue(), await warnings(), await notes()], ['Celular', [elsewhere], []]);
  await field('Descrição').fill('Celular da oficina');
  await field('Valor').fill('1234,56');
  await choose({Conta: 'Conta da oficina', Categoria: 'Grupo tax', Cliente: 'Maria Souza'});
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  // Chosen here, and deactivated or deleted there before it is saved.
  const categoryChanged = 'A categoria foi excluída ou mudou de tipo e não aceita este lançamento. Escolha outra.';
  for (const [table, data] of [['financial_accounts', {name: 'Banco Azul', kind: 'checking'}], ['cost_centers', {name: 'Obra'}], ...['Peças', 'Tarifas', 'Tecidos'].map(name => ['categories', {name, type: 'expense'}]), ...['Papelaria Norte', 'Confecção Lima'].map(name => ['business_partners', {name, kind: 'supplier'}])]) await add(table, data);
  await open('Categorias');
  await open('Recorrências');
  await edit('Celular da oficina');
  await type('Despesa');
  assert.deepEqual([await links(), await notes()], [['Conta da oficina', 'Grupo tax', original[2], 'Maria Souza'], []]); // they take both types
  await choose({Conta: 'Banco Azul', Categoria: 'Peças', Centro: 'Obra', Fornecedor: 'Papelaria Norte'});
  for (const [table, name] of [['financial_accounts', 'Banco Azul'], ['cost_centers', 'Obra']]) await act(`update ${table} set active = false where name = $1`, [name]);
  for (const [table, name] of [['categories', 'Peças'], ['business_partners', 'Papelaria Norte']]) await act(`delete from ${table} where name = $1`, [name]);
  assert.equal(await save(), categoryChanged);
  await sent(['PATCH']);
  const nothing = ['Definir na baixa', 'Sem categoria', 'Sem centro de custo', 'Sem vínculo'];
  assert.deepEqual([await links(), await notes()], [nothing, [
    leaves('O cadastro “Banco Azul” foi desativado', 'conta'),
    leaves('O cadastro escolhido foi excluído', 'categoria'),
    leaves('O cadastro “Obra” foi desativado', 'centro de custo'),
    leaves('O cadastro escolhido foi excluído', 'fornecedor'),
  ]]);
  // Saved like that, and only the answer is lost. The list then shows what the form already did: nothing new to look at.
  broken = async ({name, method}, reply) => { if (name === 'recurring_rules' && method === 'PATCH') return await reply(), {status: 502, body: ''}; };
  assert.equal(await save(), unanswered);
  await sent(['PATCH']);
  broken = () => undefined;
  assert.deepEqual([await links(), await warnings()], [nothing, [unanswered]]);
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  assert.deepEqual(await query('select type, description, amount::text, num_nonnulls(account_id, category_id, cost_center_id, partner_id) as links from recurring_rules where id = $1', [phone]), [{type: 'expense', description: 'Celular da oficina', amount: '1234.56', links: 0}]);
  // Chosen here, and left out because of the type: the other computer saves it, and the form does not show it.
  await edit('Energia');
  await choose({Categoria: 'Tarifas'});
  await type('Receita');
  await changes('Energia', `category_id = (select id from categories where name = 'Tarifas')`);
  await refresh();
  await becomes(warnings, [elsewhere]);
  assert.deepEqual([await chosen('Categoria'), await notes()], ['Sem categoria', [leaves('“Tarifas” não aceita receitas', 'categoria')]]);
  // The form shows it, and it is deleted there.
  await edit('Energia');
  assert.deepEqual([await chosen('Categoria'), await warnings()], ['Tarifas', []]);
  await act(`delete from categories where name = 'Tarifas'`);
  await refresh();
  await becomes(warnings, [elsewhere]);
  assert.deepEqual([await chosen('Categoria'), await notes()], ['Sem categoria', []]);
  // A new one: the database refuses what was deleted there, and the next time it is saved without it.
  const relationChanged = 'Um cliente ou fornecedor usado aqui mudou de relação ou foi excluído. Veja o nome no lançamento, na recorrência ou na proposta e, em Clientes ou em Fornecedores, mude a relação para “Cliente e fornecedor”. Se ele foi excluído, escolha outro.';
  await form.getByRole('button', {name: 'Cancelar'}).click();
  await page.getByRole('button', {name: 'Nova recorrência'}).click();
  await field('Descrição').fill('Uniformes');
  await field('Valor').fill('90');
  await field('Início').fill(await day(200)); // after the 90 days: nothing is created from it
  await choose({Categoria: 'Tecidos', Fornecedor: 'Confecção Lima'});
  for (const [table, name, refusal, left] of [
    ['categories', 'Tecidos', categoryChanged, ['categoria']],
    ['business_partners', 'Confecção Lima', relationChanged, ['categoria', 'fornecedor']],
  ]) {
    await act(`delete from ${table} where name = $1`, [name]);
    assert.equal(await save(), refusal);
    await sent(['POST']);
    assert.deepEqual(await notes(), left.map(field => leaves('O cadastro escolhido foi excluído', field)));
  }
  assert.equal(await save(), 'salvo');
  await sent(['POST']);
  assert.deepEqual(await query(`select num_nonnulls(account_id, category_id, cost_center_id, partner_id) as links from recurring_rules where description = 'Uniformes'`), [{links: 0}]);
  passed('classificação: cada campo é salvo como o formulário mostra, e ele diz por que o que foi escolhido não fica');

  // While one is being saved, no other form opens in its place, and it is not paused or deleted. The read after it is
  // answered only after the next save.
  {
    const [writing, reading, updating] = [gate(), gate(), gate()];
    let reads = 0, updates = 0;
    broken = async ({name, method}, reply) => {
      if (name === 'recurring_rules' && method === 'PATCH') await writing.passed;
      if (name === 'recurring_rules' && method === 'GET' && ++reads === 1) {
        const old = await reply();
        await reading.passed;
        return old;
      }
      if (name === 'materialize_recurring_transactions' && ++updates === 2) await updating.passed;
    };
    await edit('Garantia');
    await field('Valor').fill('41');
    await form.getByRole('button', {name: /^Salvar/}).click();
    await form.getByRole('button', {name: 'Salvando…'}).waitFor();
    for (const other of [form.getByRole('button', {name: 'Cancelar'}), page.getByRole('button', {name: 'Fechar'}), button('Energia', 'Editar'), more('Garantia')]) assert(await other.isDisabled());
    assert.equal(await more('Energia').isDisabled(), false);
    writing.pass();
    await form.waitFor({state: 'detached'});
    await becomes(() => reads, 1);
    await edit('Garantia');
    await field('Valor').fill('42');
    await field('Término').fill((await plan('Garantia')).next); // with one entry still to come
    assert.equal(await save(), 'salvo');
    await becomes(() => updates, 2);
    reading.pass();
    await becomes(() => answering, 1);
    await page.waitForTimeout(100);
    assert.equal(amounts(await row('Garantia').innerText()), '−R$ 42,00');
    updating.pass();
    await becomes(() => [reads, answering], [2, 0]);
    broken = () => undefined;
    assert.equal(amounts(await row('Garantia').innerText()), '−R$ 42,00');
  }
  // Deleted here with its form open: the form closes, and what it said goes with it.
  await edit('Celular da oficina');
  await changes('Celular da oficina', 'amount = 55');
  await refresh();
  await becomes(warnings, [elsewhere]);
  await remove('Celular da oficina');
  await form.waitFor({state: 'detached'});
  assert.equal(await page.getByText(elsewhere).count(), 0);
  await page.getByRole('button', {name: 'Nova recorrência'}).click();
  assert.deepEqual(await warnings(), []);
  await form.getByRole('button', {name: 'Cancelar'}).click();
  await sent(['DELETE']);
  /** Does something while the list is being read again. That reading is from before it: when it arrives, it changes nothing. */
  const duringReading = async (run, read, expected) => {
    const late = gate();
    let held = 0;
    broken = async ({name, method}, reply) => {
      if (name !== 'recurring_rules' || method !== 'GET') return;
      const old = await reply();
      held += 1;
      await late.passed;
      return old;
    };
    await refresh();
    await becomes(() => held, 1);
    await meanwhile(async () => {
      await run();
      await becomes(read, expected);
      late.pass();
      await becomes(() => answering, 1); // the update that comes after what was done
      await page.waitForTimeout(100);
      assert.deepEqual(await read(), expected);
    });
  };
  await edit('Garantia');
  await field('Valor').fill('43,00');
  await field('Categoria').selectOption({label: 'Grupo cost'});
  await duringReading(() => press('Garantia', 'Reativar'), () => row('Garantia').filter({has: active}).count(), 1);
  await sent(['PATCH']);
  await duringReading(() => remove('Segurança'), () => row('Segurança').count(), 0);
  await sent(['DELETE']);
  assert.deepEqual([await field('Valor').inputValue(), await chosen('Categoria'), await warnings()], ['43,00', 'Grupo cost', []]); // the open form goes on as it was
  passed('enquanto salva, pausa ou exclui: nenhum outro formulário toma o lugar, e uma leitura atrasada não traz de volta o que havia antes');

  broken = ({name}) => name === 'recurring_rules' ? {status: 500, json: {message: 'fixture'}} : undefined;
  assert.equal(await save(), unanswered);
  await sent(['PATCH']);
  assert.deepEqual(await warnings(), [unanswered]); // the list could not be read either
  // Saved, and only the answer is lost. The list then shows it as saved here, which is nothing new to look at.
  broken = async ({name, method}, reply) => { if (name === 'recurring_rules' && method === 'PATCH') return await reply(), await changes('Garantia', 'amount = amount'), {status: 502, body: ''}; };
  assert.equal(await save(), unanswered);
  await sent(['PATCH']);
  assert.deepEqual(await warnings(), [unanswered]);
  broken = () => undefined;
  assert.equal(await save(), 'salvo');
  await sent(['PATCH']);
  assert.deepEqual(await query('select r.amount::int, c.name from recurring_rules r join categories c on c.id = r.category_id where r.id = $1', [warranty]), [{amount: 43, name: 'Grupo cost'}]);
  passed('sem resposta ao salvar: a tela diz, lê a lista de novo, e salvar outra vez funciona mesmo que já estivesse salvo');

  // The server gives 1,000 rows at a time. After them come this recurrence, which is paused, and all that it uses.
  await changes('Uniformes', `active = false, account_id = '${till}', category_id = (select id from categories where name = 'Grupo cost'), cost_center_id = '${gone.cost_center_id}', partner_id = '${maria}'`);
  await refresh();
  await row('Uniformes').getByText('Pausada').waitFor();
  await edit('Uniformes');
  const {length: few} = await rows();
  const crowds = {
    financial_accounts: [`name, kind`, `n::text, 'checking'`],
    categories: [`name, type`, `n::text, 'expense'`],
    cost_centers: [`name`, `n::text`],
    business_partners: [`name, kind`, `n::text, 'supplier'`],
    recurring_rules: [`description, type, amount, frequency, start_date, next_due_date`, `n::text, 'expense', 1, 'monthly', current_date + 200, current_date + 200`],
  };
  for (const [table, [columns, values]] of Object.entries(crowds)) await act(`insert into ${table} (company_id, ${columns}) select $1, ${values} from generate_series(1000, 1999) as n`, [company_id]);
  await refresh();
  await becomes(async () => (await rows()).length, few + 1000);
  assert.deepEqual([await links(), await notes(), await warnings()], [['Conta da oficina', 'Grupo cost', 'Centro antigo · inativo', 'Maria Souza'], [], []]);
  for (const [table, [columns]] of Object.entries(crowds)) await act(`delete from ${table} where ${columns.split(',')[0]} ~ '^1[0-9]{3}$'`);
  await refresh();
  await becomes(async () => (await rows()).length, few);
  await form.getByRole('button', {name: 'Cancelar'}).click();
  passed('mais de 1.000 cadastros: nenhum que ficou para depois passa por excluído');

  await meanwhile(async () => {
    await press('Internet', 'Pausar');
    await row('Internet').getByText('Pausada').waitFor();
  });
  await becomes(async () => [await stopped(), await notice.count()], [[], 0]);
  await press('Internet', 'Reativar');
  await becomes(async () => [(await stopped()).length, await notice.count()], [1, 1]);
  // An older version of the app pauses it and leaves the alert on.
  await act('update recurring_rules set active = false where id = $1', [typo]);
  await open('Alertas');
  await page.getByRole('listitem').filter({hasText: '“Internet”'}).getByText('03/03/0026', {exact: true}).waitFor();
  await open('Recorrências');
  await row('Internet').getByText('Pausada').waitFor();
  assert.deepEqual([(await stopped()).length, await notice.count()], [1, 0]);
  await edit('Internet');
  await meanwhile(async () => {
    await remove('Internet');
    await row('Internet').waitFor({state: 'detached'});
    assert.equal(await form.count(), 0); // its own
  });
  await becomes(async () => [await stopped(), await notice.count(), await row('Internet').count()], [[], 0, 0]);
  passed('ano digitado com dois números: o formulário não aceita, o banco não cria nada, e pausar ou excluir tira o aviso');

  await open('Clientes');
  const change = async (name, option) => {
    await edit(name);
    await field('Relação').selectOption({label: option});
    const answer = await save();
    if (answer !== 'salvo') await form.getByRole('button', {name: 'Cancelar'}).click();
    return answer;
  };
  await relation(central, 'both');
  await act('update recurring_rules set partner_id = $2 where id = $1', [rent, central]);
  await rewind(rent);
  const proposer = await add('business_partners', {kind: 'both', name: 'Padaria Sol'});
  await add('proposals', {customer_id: proposer, proposal_number: 1, title: 'Reforma'});
  const free = await add('business_partners', {kind: 'both', name: 'Sem uso'});
  await open('Fornecedores');
  await open('Clientes');
  const keep = use => `Há ${use}. Mantenha a relação “Cliente e fornecedor”.`;
  assert.equal(await change('Imobiliária Central', 'Cliente'), keep('recorrências de despesa com este cliente'));
  await act('update recurring_rules set partner_id = null where id = $1', [rent]);
  await add('transactions', {type: 'expense', description: 'Aluguel antigo', amount: 1900, status: 'paid', due_date: await day(-40), paid_at: `${await day(-40)}T15:00:00Z`, account_id: till, partner_id: central});
  assert.equal(await change('Imobiliária Central', 'Cliente'), keep('lançamentos de despesa com este cliente'));
  broken = ({name}) => name === 'recurring_rules' ? {status: 500, json: {message: 'fixture'}} : undefined;
  assert.equal(await change('Sem uso', 'Cliente'), 'Não foi possível atualizar este cliente.');
  broken = () => undefined;
  assert.deepEqual([await kind(central), await kind(free)], ['both', 'both']);
  assert.equal(await change('Sem uso', 'Cliente'), 'salvo');
  await open('Fornecedores');
  assert.equal(await change('Padaria Sol', 'Fornecedor'), keep('propostas com este fornecedor'));
  assert.equal(await change('Maria Souza', 'Fornecedor'), keep('recorrências de receita com este fornecedor'));
  assert.deepEqual([await kind(free), await kind(proposer), await kind(maria)], ['customer', 'both', 'both']);
  await page.getByRole('button', {name: 'Novo fornecedor'}).click();
  await field('Nome').fill('Gráfica Lua');
  assert.equal(await save(), 'salvo');
  assert.deepEqual(await query(`select kind from business_partners where name = 'Gráfica Lua'`), [{kind: 'supplier'}]);
  passed('cadastro: não perde o lado que recorrências, lançamentos ou propostas ainda usam, e um fornecedor novo nasce fornecedor');

  const shop = await add('business_partners', {kind: 'both', name: 'Loja Azul'});
  const freight = await addRule('expense', 'Frete', 60, 4, {partner_id: shop, frequency: 'weekly', interval_count: 2});
  await relation(shop, 'customer');
  await generate();
  assert.equal((await stopped()).length, 1);
  await open('Clientes');
  await remove('Loja Azul');
  await becomes(async () => [await entries(freight), await stopped()], [7, []]);
  passed('cadastro: excluir quem segurava a recorrência faz ela andar');

  await act('update recurring_rules set partner_id = $2 where id = $1', [rent, central]);
  await rewind(rent);
  await generate();
  // An older version of the app still takes the side away.
  await relation(central, 'customer');
  await open('Contas a pagar');
  const pays = async name => {
    await row(name).first().getByRole('button', {name: 'Marcar como pago'}).click();
    const payment = page.getByRole('dialog', {name: 'Registrar pagamento'});
    await payment.getByLabel('Conta / caixa').selectOption({label: 'Conta da oficina'});
    await payment.getByRole('button', {name: 'Registrar pagamento'}).click();
  };
  const typeDiffers = 'Um lançamento criado por uma recorrência precisa ter o mesmo tipo dela: receita ou despesa. Acerte o tipo em Recorrências ou em Lançamentos, ou exclua o lançamento.';
  const leave = () => page.getByRole('dialog', {name: 'Registrar pagamento'}).getByRole('button', {name: 'Cancelar'}).click();
  await pays('Aluguel');
  await page.getByText(relationChanged).waitFor();
  await leave();
  await act(`update recurring_rules set type = 'income' where id = $1`, [light]);
  await pays('Energia');
  await page.getByText(typeDiffers).waitFor();
  await leave();
  await page.getByRole('button', {name: 'Nova conta a pagar'}).click();
  await open('Contas a receber');
  assert.equal(await form.count(), 0);
  await open('Recorrências');
  for (const doNext of [() => press('Garantia', 'Pausar'), refresh]) {
    await remove('Aluguel');
    await page.getByText(relationChanged).waitFor();
    assert.equal(await row('Aluguel').count(), 1);
    await doNext();
    await page.getByText(relationChanged).waitFor({state: 'detached'});
  }
  passed('baixa ou exclusão recusada: a tela diz como resolver, e o formulário aberto não passa de Contas a pagar para Contas a receber');

  // What no longer fits when the form opens is out of it, and the form says so. What changes after that is refused.
  await open('Lançamentos');
  await edit('.*Aluguel antigo');
  assert.deepEqual([await chosen('Fornecedor'), await notes()], ['Sem vínculo', ['“Imobiliária Central” consta só como cliente. Ao salvar, o lançamento fica sem fornecedor.']]);
  await relation(central, 'both');
  await open('Contas a pagar');
  await open('Lançamentos');
  await edit('.*Aluguel antigo');
  assert.deepEqual([await chosen('Fornecedor'), await notes()], ['Imobiliária Central', []]);
  await relation(central, 'customer');
  assert.equal(await save(), relationChanged);
  await row('.*Frete').first().getByRole('button', {name: 'Editar', exact: true}).click();
  await form.getByRole('button', {name: 'Receita'}).click();
  assert.equal(await save(), typeDiffers);
  await open('Conciliação bancária');
  await page.getByRole('combobox', {name: 'Conta ou caixa'}).selectOption({label: 'Conta da oficina'});
  await page.locator('input[type="file"]').setInputFiles({name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(`Data;Descrição;Valor\n${written(await day(-40))};Aluguel antigo;-1900,00\n`)});
  const classify = group => row('.*Aluguel antigo').getByRole('combobox', {name: /categoria/i}).selectOption({label: `Grupo ${group}`});
  await classify('cost');
  await page.getByRole('button', {name: 'Confirmar 1 item'}).click();
  await page.getByText(`A conciliação foi interrompida após 0 itens, em “Aluguel antigo”. ${relationChanged}`).waitFor();
  await relation(central, 'both');
  await page.getByRole('button', {name: 'Confirmar 1 item'}).click();
  await page.getByText('1 movimentação conciliada.').waitFor();
  await relation(central, 'customer');
  await classify('tax');
  await page.getByRole('button', {name: 'Salvar 1 categoria'}).click();
  const interrupted = reason => page.getByText(`As conciliações foram preservadas, mas a atualização de categorias parou após 0 itens. ${reason}`).waitFor();
  await interrupted(relationChanged);
  broken = ({method}) => method === 'PATCH' ? {status: 500, json: {message: 'fixture'}} : undefined;
  await page.getByRole('button', {name: 'Salvar 1 categoria'}).click();
  await interrupted('Tente de novo em instantes.');
  broken = () => undefined;
  passed('edição ou conciliação recusada: a tela diz como resolver, e em que item a conciliação parou');

  // With the rules of the database: a bill is settled, and only then reconciled.
  const bill = async () => (await query(`select t.status, (t.paid_at at time zone 'UTC')::text as paid, a.name as account, r.statement_reference is not null as reconciled
    from transactions t left join financial_accounts a on a.id = t.account_id left join bank_reconciliations r on r.transaction_id = t.id where t.description = 'Conta de gás'`)).map(Object.values);
  await query(`insert into transactions (company_id, created_by, type, description, amount, due_date, status)
    select company_id, created_by, 'expense', 'Conta de gás', 73.21, $1::date, 'pending' from transactions where description = 'Aluguel antigo' limit 1`, [await day(-31)]);
  await open('Contas a pagar');
  await open('Conciliação bancária');
  await page.getByRole('combobox', {name: 'Conta ou caixa'}).selectOption({label: 'Conta da oficina'});
  await page.locator('input[type="file"]').setInputFiles({name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(`Data;Descrição;Valor\n${written(await day(-30))};PAGTO GÁS;-73,21\n`)});
  await page.getByText('A dar baixa', {exact: true}).waitFor();
  assert.deepEqual(await bill(), [['pending', null, null, false]]);
  await page.getByRole('button', {name: 'Confirmar 1 item'}).click();
  await page.getByText('1 movimentação conciliada, com baixa em 1 conta.').waitFor();
  assert.deepEqual(await bill(), [['paid', `${await day(-30)} 12:00:00`, 'Conta da oficina', true]]);
  await query(`delete from bank_reconciliations where transaction_id in (select id from transactions where description = 'Conta de gás')`);

  // The same bill by the other way, "Importar extrato". The file that was imported before does not bring it again.
  await query(`update transactions set status = 'pending', paid_at = null, account_id = null where description = 'Conta de gás'`);
  await open('Lançamentos');
  await page.getByRole('button', {name: 'Importar extrato'}).click();
  const statementWindow = page.getByRole('dialog', {name: 'Importar extrato'});
  await statementWindow.getByLabel('Conta ou caixa').selectOption({label: 'Conta da oficina'});
  const give = async () => statementWindow.locator('input[type="file"]').setInputFiles({name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(`Data;Descrição;Valor\n${written(await day(-30))};PAGTO GÁS;-73,21\n`)});
  await give();
  await statementWindow.getByRole('button', {name: 'Importar 1 lançamento'}).click();
  await statementWindow.getByText('1 lançamento importado, com baixa em 1 conta em aberto.').waitFor();
  assert.deepEqual(await bill(), [['paid', `${await day(-30)} 12:00:00`, 'Conta da oficina', false]]);
  await give();
  await statementWindow.getByText('“Conta de gás” já está pago nesta conta').waitFor();
  assert.equal((await query(`select id from transactions where description = 'PAGTO GÁS'`)).length, 0);
  await statementWindow.getByRole('button', {name: 'Cancelar', exact: true}).click();
  await statementWindow.waitFor({state: 'detached'});
  await query(`delete from transactions where description = 'Conta de gás'`);
  passed('conciliação: a conta em aberto recebe a baixa no dia e na conta do banco, e é conciliada');

  await rewind(rent);
  await generate();
  assert.equal((await stopped()).length, 1);
  await open('Clientes');
  await meanwhile(async () => assert.equal(await change('Imobiliária Central', 'Cliente e fornecedor'), 'salvo'));
  await becomes(async () => [await entries(rent), await stopped()], [3, []]);
  await counted();
  passed('cadastro: voltar a relação faz a recorrência andar e atualiza o menu na hora');

  const fails = response => { broken = ({name}) => name === 'materialize_recurring_transactions' ? response : undefined; };
  const failure = page.getByText('As recorrências não foram atualizadas');
  const retry = page.locator('.notice').filter({has: failure}).getByRole('button', {name: 'Tentar novamente'}); // a screen that fails has one too
  fails({status: 502, body: ''});
  await page.reload();
  await failure.waitFor();
  assert(await page.getByText('O servidor não respondeu como esperado. Tente de novo em instantes.').isVisible());
  fails({status: 500, json: {code: '57014', message: 'canceling statement due to statement timeout'}});
  await retry.press('Enter');
  await page.getByText('O servidor demorou demais para responder. Tente de novo em instantes.').waitFor();
  assert(await retry.evaluate(button => button === document.activeElement));
  await open('Recorrências');
  await row('Frete').waitFor();
  await page.getByRole('button', {name: 'Nova recorrência'}).click();
  await field('Descrição').fill('Seguro do carro');
  await field('Valor').fill('90');
  assert.equal(await save(), 'salvo');
  await row('Seguro do carro').waitFor();
  await page.getByRole('button', {name: 'Nova recorrência'}).click();
  await field('Descrição').fill('Contador');
  requests = [];
  await retry.click();
  await becomes(() => requests.filter(({name}) => name === 'materialize_recurring_transactions').length, 1);
  await retry.waitFor();
  assert(await failure.isVisible());
  await becomes(() => requests.some(({name}) => name === 'list_company_alerts'), true);
  assert.deepEqual(requests.filter(({method}) => method === 'GET'), []); // nothing was created: the open screen stays as it is
  await addRule('expense', 'Consultoria', 700, 5); // as if registered on another computer
  broken = () => undefined;
  await retry.click();
  await failure.waitFor({state: 'detached'});
  await row('Consultoria').waitFor();
  assert.equal(await field('Descrição').inputValue(), 'Contador');
  passed('falha geral: avisa acima da tela, mostra o que foi salvo, e tentar de novo não apaga o que estava digitado');

  const inCents = text => Number(text.replace(/\D/g, '')) * (/^[−-]/.test(text) ? -1 : 1);
  const balance = () => metric('Saldo previsto em 30 dias').then(inCents);
  /** What a screen asks to show itself. */
  const reading = ({method, name}) => method === 'GET' || name.startsWith('get_');
  const reads = () => requests.filter(reading).map(({name}) => name).sort();
  const loading = page.locator('.loading-state');
  const before = page.getByText('resposta de antes');
  const refused = {status: 500, json: {message: 'resposta de antes'}};
  const errors = () => page.locator('.notice--error').allInnerTexts();
  const dialog = page.getByRole('alertdialog');
  await add('financial_goals', {period_start: `${(await day(0)).slice(0, 7)}-01`, kind: 'revenue', amount: 10});
  /** On each screen that has one, an action for the database to refuse. */
  const actions = {
    'Lançamentos': () => remove('.*Aluguel antigo'),
    'Contas a pagar': () => pays('Energia'),
    'Recorrências': () => press('Frete', 'Pausar'),
    'Fornecedores': () => remove('Maria Souza'),
    'Planejamento': () => remove('Meta de receita'),
    'Fechamento mensal': async () => {
      await page.getByRole('button', {name: 'Atualizar fechamento'}).click();
      await dialog.getByRole('button', {name: 'Atualizar fechamento'}).click();
    },
    'Alertas': () => page.getByRole('button', {name: 'Dispensar'}).first().click(),
  };
  /** The recurrences are still to be updated, and the open screen has nothing of theirs. */
  const outdated = async () => {
    await open('Recorrências');
    fails({status: 502, body: ''});
    await refresh();
    await failure.waitFor();
    await open('Categorias');
    await loading.waitFor({state: 'detached'});
    requests = [];
  };
  for (const [screen, view, own = reading] of [
    ['Início'], ['Lançamentos'], ['Contas a pagar'], ['Recorrências'], ['Fornecedores'], ['Planejamento'], ['Relatórios'], ['Relatórios', 'Projeção'], ['Relatórios', 'Cenários'], ['Fechamento mensal'], ['Alertas'],
    ['Alertas', '', ({name}) => name === 'refresh_financial_planning_alerts'], // which it waits for before it reads
  ]) {
    const tab = page.getByRole('button', {name: view, exact: true});
    const opens = async () => {
      if (screen === 'Início') await menu(screen).click(); else await open(screen);
    };
    const shows = async () => {
      await outdated();
      await opens();
      if (view) await tab.click();
      await loading.waitFor({state: 'detached'});
    };
    await shows();
    const opened = reads(), had = screen === 'Início' && await balance();
    if (screen === 'Início') await addRule('expense', 'Reforma', 1000, 6);
    assert.notDeepEqual(opened, []);
    if (actions[screen]) {
      broken = ({method, name}) => ['PATCH', 'DELETE'].includes(method) || /^(set|close)_/.test(name) ? refused : undefined;
      await actions[screen]();
      await page.locator('.notice--error').waitFor();
      if (await dialog.count()) await dialog.getByRole('button', {name: 'Cancelar'}).click();
      if (screen === 'Contas a pagar') await leave();
    }
    const said = await errors();
    if (screen === 'Planejamento') assert.deepEqual(said, ['Não foi possível excluir esta meta. Tente novamente.']);
    await page.evaluate(() => {
      window.emptied = false;
      // The panel of alerts in Início says that it is checking them again: only the rest of the screen has to stay.
      const emptied = () => [...document.querySelectorAll('.loading-state')].some(({textContent}) => textContent !== 'Conferindo os alertas');
      new MutationObserver(() => { window.emptied ||= emptied(); }).observe(document.body, {childList: true, subtree: true});
    });
    broken = () => undefined;
    requests = [];
    await retry.click();
    await becomes(reads, opened);
    if (screen === 'Início') await becomes(async () => had - await balance(), 1000_00);
    await settled();
    assert.deepEqual([await page.evaluate(() => window.emptied), await errors()], [false, said]); // it changes in place, and does not take a message away

    await shows();
    broken = asked => own(asked) ? refused : undefined;
    await retry.click();
    await before.waitFor();
    assert.equal(await page.locator('.empty-state--error').count(), 0); // what it had stays

    // What it had asked before failed, or is only answered after the new numbers: neither stays on the screen.
    for (const late of [false, true]) {
      await outdated();
      if (view) {
        await opens();
        await loading.waitFor({state: 'detached'});
      }
      const waiting = [];
      broken = asked => !own(asked) ? undefined : late ? new Promise(resolve => waiting.push(() => resolve(refused))) : refused;
      await (view ? tab.click() : opens());
      await (late ? becomes(() => waiting.length > 0, true) : before.waitFor());
      broken = () => undefined;
      await retry.click();
      await becomes(async () => [await failure.count(), await loading.count()], [0, 0]);
      waiting.forEach(answer => answer());
      await settled();
      await becomes(async () => [await before.count(), await loading.count()], [0, 0]);
    }
  }
  for (const [screen, period] of [['Planejamento', 'Período'], ['Fechamento mensal', 'Competência']]) {
    await outdated();
    await open(screen);
    await loading.waitFor({state: 'detached'});
    const waiting = [];
    broken = asked => reading(asked) ? new Promise(resolve => waiting.push(() => resolve(refused))) : undefined;
    await page.getByRole('button', {name: new RegExp(`^${period}`)}).click();
    await page.getByRole('button', {name: 'Ano anterior'}).click();
    await page.getByRole('dialog').getByRole('button', {name: /^janeiro/}).click(); // the chart of the closings may have one too
    await loading.waitFor();
    await becomes(() => waiting.length > 0, true);
    if (screen === 'Planejamento') { // nothing is saved before the month is read
      await page.getByRole('button', {name: '+ Novo orçamento'}).click();
      assert(await form.getByRole('button', {name: 'Salvar orçamento'}).isDisabled());
      await form.getByRole('button', {name: 'Cancelar'}).click();
      await page.getByRole('button', {name: '+ Nova meta'}).click();
    }
    broken = () => undefined;
    waiting.forEach(answer => answer());
    await page.locator('.empty-state--error').waitFor();
    assert.equal(await page.locator('.metric').count(), 0); // nothing of the month before
    if (screen === 'Planejamento') {
      assert(await form.getByRole('button', {name: 'Salvar meta'}).isDisabled());
      await form.getByRole('button', {name: 'Cancelar'}).click();
      assert.deepEqual([await page.locator('.empty-state--error p').innerText(), await page.getByRole('button', {name: '+ Nova meta'}).count()], ['Tente de novo em instantes.', 0]);
    }
    await retry.click();
    await becomes(async () => [await failure.count(), await before.count(), await loading.count()], [0, 0, 0]);
  }
  passed('tentar de novo: cada tela que mostra lançamentos previstos lê os novos sem sair do lugar nem perder o que dizia, e o que foi pedido antes não fica');

  // What someone was doing when the new entries arrived goes on as it was.
  const paid = () => query(`select paid_at::text as paid from transactions where description = 'Aluguel antigo'`);
  const wasPaid = await paid();
  const [{ahead}] = await query(`select count(*)::int as ahead from transactions t join transactions o using (company_id) where o.description = 'Aluguel antigo' and (t.due_date, t.created_at) > (o.due_date, o.created_at)`);
  for (const [days, total] of [[0, 99 - ahead], [-400, 150]]) await query(`insert into transactions (company_id, created_by, type, description, amount, due_date, status) select $1, $2, 'expense', 'Conta ' || n, 1, current_date + $3::int, 'cancelled' from generate_series(1, $4::int) n`, [company_id, ana, days, total]);
  await outdated();
  await addRule('expense', 'Licença', 30, 1);
  await open('Lançamentos');
  await edit('.*Aluguel antigo'); // the last of the 100 on the screen
  broken = () => undefined;
  await retry.click();
  await row('.*Aluguel antigo').waitFor({state: 'detached'});
  assert.equal(await save(), 'salvo');
  assert.deepEqual(await paid(), wasPaid);

  const held = [];
  const hold = wanted => { broken = ({name}) => name === wanted ? new Promise(resolve => held.push(resolve)) : undefined; };
  const release = response => { held.splice(0).forEach(answer => answer(response)); };
  const [{total}] = await query('select count(*)::int as total from transactions where company_id = $1', [company_id]);
  for (const [button, shown] of [[/^Mostrar mais 100/, 200], [/^Mostrar todos os/, total]]) {
    await outdated();
    await open('Lançamentos');
    await loading.waitFor({state: 'detached'});
    hold('transactions');
    await page.getByRole('button', {name: button}).click();
    await becomes(() => held.length, 2); // the list, and where the other side of each transfer is
    broken = () => undefined;
    await retry.click();
    await becomes(() => page.locator('tbody tr').count(), shown);
    release();
  }
  await outdated();
  hold('transaction_tags'); // read after the list
  await open('Lançamentos');
  await becomes(() => held.length, 1);
  broken = () => undefined;
  await retry.click();
  const tag = page.getByRole('combobox', {name: 'Tag', exact: true});
  await page.getByRole('button', {name: 'Mais filtros'}).click();
  await tag.waitFor();
  release(refused);
  await settled();
  assert(await tag.isVisible());

  await outdated();
  await open('Clientes');
  await edit('Imobiliária Central');
  await relation(central, 'customer'); // on another computer
  broken = () => undefined;
  requests = [];
  await retry.click();
  await becomes(reads, ['business_partners', 'transactions']);
  await settled();
  await field('Telefone').fill('(11) 5555-0200');
  assert.equal(await save(), 'salvo');
  assert.equal(await kind(central), 'customer');

  // The month is not changed while it is being saved, and what was typed in one does not go to the other.
  await add('categories', {name: 'Material', type: 'expense'});
  const [thisMonth, january] = [`${(await day(0)).slice(0, 7)}-01`, `${Number((await day(0)).slice(0, 4)) + 1}-01-01`];
  for (const [table, create, label, action, none, done] of [
    ['financial_budgets', '+ Novo orçamento', 'Limite do mês', 'Salvar orçamento', /^Nenhum orçamento em janeiro/, 'Orçamento de Material salvo em R$ 700,00.'],
    ['financial_goals', '+ Nova meta', 'Valor', 'Salvar meta', /^Nenhuma meta em janeiro/, 'Meta de receita salva em R$ 700,00.'],
  ]) {
    await open('Categorias');
    await open('Planejamento');
    await loading.waitFor({state: 'detached'});
    const fill = async amount => {
      await page.getByRole('button', {name: create}).first().click();
      if (table === 'financial_budgets') await field('Categoria').selectOption('Material');
      await field(label).fill(amount);
    };
    await fill('900');
    hold(table);
    await form.getByRole('button', {name: action}).click();
    await becomes(() => held.length, 1);
    broken = () => undefined;
    const period = page.getByRole('button', {name: /^Período/});
    assert.equal(await period.isDisabled(), true);
    release();
    await page.getByText(/ salv[oa] em /).waitFor();
    await period.click();
    await page.getByRole('button', {name: 'Próximo ano'}).click();
    await page.getByRole('dialog').getByRole('button', {name: /^janeiro/}).click();
    await page.getByText(none).waitFor();
    assert.equal(await page.getByText(/ salv[oa] em /).count(), 0);
    await fill('700');
    await form.getByRole('button', {name: action}).click();
    await page.getByText(done).waitFor();
    assert.deepEqual(await query(`select period_start::text as month, amount::int as amount from ${table} order by period_start`), [{month: thisMonth, amount: 900}, {month: january, amount: 700}]);
  }

  await outdated();
  await open('Alertas');
  await loading.waitFor({state: 'detached'});
  await add('transactions', {type: 'expense', description: 'Multa', amount: 45, due_date: await day(-1)});
  hold('refresh_company_alerts');
  await retry.click();
  await becomes(() => held.length > 1, true); // of the menu and of the screen
  broken = () => undefined;
  await page.getByRole('button', {name: 'Dispensar'}).first().click();
  await page.getByRole('listitem').filter({hasText: 'Multa venceu em'}).waitFor();
  release();
  await becomes(() => answering, 0);
  hold('set_alert_state');
  await page.getByRole('button', {name: 'Dispensar'}).first().click();
  await page.getByRole('checkbox', {name: 'Mostrar dispensados'}).check();
  await becomes(() => answering, 1);
  broken = () => undefined;
  release();
  await settled();
  assert.notEqual(await page.getByRole('button', {name: 'Restaurar'}).count(), 0);
  broken = ({name}) => name === 'set_alert_state' ? refused : undefined;
  await page.getByRole('button', {name: 'Marcar todos como lidos'}).click();
  await before.waitFor();
  await settled();
  assert(await before.isVisible());
  broken = () => undefined;
  passed('enquanto isso: a edição aberta mantém o dia do pagamento e a relação trocada em outro computador, e nem a lista inteira, nem as tags, nem o planejamento de outro mês, nem um alerta se perdem');

  await open('Fechamento mensal');
  const result = await metric('Resultado do mês');
  assert.equal(result, '−R$ 218,45');
  await page.getByText(/revisão 2\./).waitFor();
  assert.equal(amounts(await page.getByRole('row', {name: /^Resultado líquido/}).innerText()), result);
  await page.screenshot({path: path.join(artifacts, 'closing.png')});
  passed('Fechamento mensal: o resultado líquido da DRE é o resultado do mês');

  await relation(central, 'customer');
  await rewind(rent);
  await generate();
  requests = [];
  const reader = await signIn(rui);
  await reader.getByRole('listitem').filter({hasText: title}).waitFor();
  assert.deepEqual([requests.filter(({name}) => name === 'materialize_recurring_transactions').length, await reader.getByText('As recorrências não foram atualizadas').count()], [0, 0]);
  passed('quem só lê: vê a recorrência parada, sem aviso de falha');

  // 4. What the screens above do not reach.
  const listed = () => act(`select id from list_company_alerts($1) where kind = 'recurrence_stopped'`, [company_id]);
  await act(`select set_alert_state($1, 'dismiss')`, [(await listed())[0].id]);
  assert.deepEqual(await listed(), []);
  await query('update recurring_rules set next_due_date = next_due_date + 1 where id = $1', [rent]);
  await generate();
  assert.equal((await listed()).length, 1);
  passed('alerta dispensado: volta quando a recorrência para de novo em outra data');

  await act('delete from recurring_rules');
  const brothers = await add('business_partners', {kind: 'both', name: 'Irmãos Silva'}), sales = await add('categories', {name: 'Vendas', type: 'both'});
  await addRule('income', 'Contrato', 500, 40, {partner_id: brothers});
  await addRule('expense', 'Devoluções', 60, 2, {category_id: sales, partner_id: gone.partner_id});
  await relation(brothers, 'supplier');
  await act(`update categories set type = 'income' where id = $1`, [sales]);
  const [contract, returns] = (await query('select start_date::text as start from recurring_rules order by description')).map(({start}) => written(start));
  const reasons = async () => (await stopped()).map(({source_id, ...alert}) => alert);
  const expected = [
    {title: 'A recorrência “Contrato” não está gerando lançamentos', message: `Faltam os lançamentos a partir de ${contract}, porque “Irmãos Silva” consta só como fornecedor. Em Fornecedores, mude a relação para “Cliente e fornecedor”.`, severity: 'warning', target_page: 'suppliers'},
    {title: 'A recorrência “Devoluções” não está gerando lançamentos', message: `Faltam os lançamentos a partir de ${returns}, porque a categoria “Vendas” não aceita despesas. Em Recorrências, escolha outra categoria.`, severity: 'critical', target_page: 'recurrences'},
  ];
  await generate();
  assert.deepEqual(await reasons(), expected);
  await query(`update alerts set severity = 'info', title = 'x', message = 'x', target_page = 'reports' where kind = 'recurrence_stopped' and severity = 'critical'`); // written again below
  await act('select materialize_recurring_transactions($1, current_date + 10)', [company_id]); // Valora IA asks for a shorter time
  assert.deepEqual(await reasons(), expected);
  passed('cada motivo diz onde se conserta, um alerta antigo é reescrito, e pedir um prazo menor não apaga o que está mais adiante');

  const bia = '55555555-5555-4555-8555-555555555555';
  await query(`insert into auth.users (id, email) values ($1, 'bia@example.invalid')`, [bia]);
  for (const user of [rui, bia]) await assert.rejects(generate(user), /Not authorized/);
  const [{id: other}] = await act(`select create_company_with_owner('Outra empresa') as id`, [], bia);
  await act('update financial_accounts set active = false', [], bia); // it is born with one
  fails({status: 502, body: ''});
  const newcomer = await signIn(bia);
  await newcomer.getByText('Nenhuma conta ativa nesta empresa').waitFor();
  broken = asked => reading(asked) ? refused : undefined;
  await newcomer.getByRole('button', {name: 'Tentar novamente'}).click();
  await newcomer.getByText('Não foi possível carregar o Início').waitFor();
  broken = () => undefined;
  passed('empresa ainda sem nada: uma falha ao ler de novo não aparece como “Nenhuma conta ativa”');

  await query(`insert into recurring_rules (company_id, created_by, type, description, amount, frequency, start_date, next_due_date) values ($1, $2, 'expense', 'De outra empresa', 10, 'monthly', current_date, current_date)`, [other, bia]);
  await query(`insert into alerts (company_id, kind, severity, alert_key, title, message, reference_date) values ($1, 'recurrence_stopped', 'critical', 'x', 'x', 'x', current_date)`, [other]);
  await generate();
  assert.deepEqual(await query('select r.next_due_date = r.start_date as waiting, a.active from recurring_rules r join alerts a using (company_id) where company_id = $1', [other]), [{waiting: true, active: true}]);
  passed('só gera quem edita a empresa, e só nela');

  await query(`create function broken_insert() returns trigger language plpgsql as $$ begin raise exception using errcode = 'deadlock_detected'; end $$`);
  await query('create trigger a_broken_insert before insert on transactions for each row execute function broken_insert()');
  await addRule('expense', 'Outra', 10, 1);
  await assert.rejects(generate(), {code: '40P01'});
  passed('uma falha do banco, e não da recorrência, desfaz tudo e é avisada');

  assert.deepEqual([outside, unknown, pageErrors], [[], [], []]);
  console.log(JSON.stringify({status: 'passed', artifacts, results}, null, 2));
} finally {
  await browser?.close();
  await server?.close();
  await database?.db.close();
}
