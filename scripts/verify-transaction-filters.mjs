// JavaScript · search, filters and totals of Lançamentos, on the real rules of the database and in the built app · Windows/Chromium · Node/Playwright/PGlite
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
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-filters-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'filters-fixture-key';
const port = 4183, address = `http://127.0.0.1:${port}`;
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const ana = '11111111-1111-4111-8111-111111111111';
const results = [], outside = [], unknown = [], pageErrors = [];
const passed = label => results.push(label);
let server, browser, database;

try {
  const built = build(app); // while the database is prepared
  database = await createDatabase(qaRequire, root);
  const {db, as, migrate, names} = database;
  await migrate(names);

  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (sql, values) => (await as(ana, tx => tx.query(sql, values))).rows;
  await query(`insert into auth.users (id, email) values ($1, 'ana@example.invalid')`, [ana]);
  await act(`select create_company_with_owner('Oficina de teste')`);
  const [{id: company_id}] = await query('select id from companies');
  const [{id: bank}] = await act(`update financial_accounts set name = 'Banco' where company_id = $1 returning id`, [company_id]);
  const add = async (table, values) => {
    const data = {company_id, ...values}, keys = Object.keys(data);
    return (await act(`insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning id`, Object.values(data)))[0].id;
  };
  const till = await add('financial_accounts', {name: 'Caixa', kind: 'cash'});
  const goods = await add('categories', {name: 'Mercadoria', type: 'expense'});
  const partner = await add('business_partners', {name: 'João Padeiro', kind: 'supplier'});
  const work = await add('transaction_tags', {name: 'Obra'});
  const [{day: today, month}] = await query(`select current_date::text as day, date_trunc('month', current_date)::date::text as month`);
  // More than the server gives at a time, from today back.
  await act(`insert into transactions (company_id, type, description, amount, due_date, status, paid_at, account_id)
    select $1, case when n % 3 = 0 then 'income' else 'expense' end, 'Movimento ' || n, n + 0.1, current_date - (n / 3), 'paid', now(), $2 from generate_series(1, 1205) n`, [company_id, bank]);
  const far = await add('transactions', {type: 'expense', description: 'Conta de Água', amount: 4321.09, due_date: '2020-02-29', status: 'pending', account_id: till, category_id: goods, partner_id: partner});
  await act('insert into transaction_tag_links (company_id, transaction_id, tag_id) values ($1, $2, $3)', [company_id, far, work]);
  await act(`select create_transfer($1, gen_random_uuid(), $2, $3, 777, $4::date + interval '12 hours', 'Troco do caixa')`, [company_id, bank, till, today]);
  const sum = async (where, values = []) => (await query(`select coalesce(sum(amount) filter (where type = 'income' and transfer_id is null), 0)::float8 as income, coalesce(sum(amount) filter (where type = 'expense' and transfer_id is null), 0)::float8 as expense, count(*)::int as n from transactions where ${where}`, values))[0];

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
    if (pathname.endsWith('/transactions')) requests += 1;
    const given = await broken({method: request.method(), name: pathname.split('/').pop(), url: request.url(), sent: request.postDataJSON()}, reply) ?? await reply();
    await (given === 'lost' ? route.abort() : route.fulfill(given)).catch(() => {});
  });
  await context.addInitScript(id => {
    const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
    const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
    localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid', app_metadata: {}, user_metadata: {}, created_at: '2026-01-02T12:00:00Z'}}));
  }, ana);
  let requests = 0;
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(address);
  await page.getByRole('heading', {level: 1}).first().waitFor();
  const open = async name => {
    await page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: new RegExp(`^${name}(,|$)`)}).click();
    await page.getByRole('heading', {level: 1, name}).waitFor();
    await page.locator('.loading-state').waitFor({state: 'detached'});
  };
  const row = name => page.getByRole('row').filter({hasText: name});
  const form = page.locator('form.form-panel');
  const shot = async name => { if (process.env.VALORA_QA_SHOTS) await page.screenshot({path: path.join(process.env.VALORA_QA_SHOTS, `filtros-${name}.png`)}); };
  const bar = page.getByRole('group', {name: 'Busca e filtros dos lançamentos'});
  const search = bar.getByRole('searchbox'), status = bar.getByRole('status');
  const due = bar.getByRole('combobox', {name: /^Vencimento/});
  const says = async text => bar.locator('.toolbar-result').filter({hasText: text}).waitFor();
  const rows = async () => (await page.locator('tbody tr td:first-child strong').allInnerTexts());
  const real = value => value.toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'}).replace(/\s/g, ' ');
  const amounts = async () => (await bar.locator('dd').allInnerTexts()).map(text => text.replace(/\s/g, ' '));
  const clear = async () => { await bar.getByRole('button', {name: 'Limpar filtros'}).click(); await says('de 1.208 lançamentos'); };
  const save = () => form.locator('.form-actions .primary').click();

  // 1. The search is over all of them, and asks the server only once.
  await open('Lançamentos');
  await says('100 de 1.208 lançamentos');
  assert.equal(await bar.locator('dl').count(), 0);
  await shot('sem');
  requests = 0;
  await search.pressSequentially('agua joao');
  await says('1 lançamento encontrado');
  assert.deepEqual([await rows(), await amounts()], [['Conta de Água'], [real(0), real(4321.09)]]);
  const asked = requests;
  await search.fill('4.321');
  await says('1 lançamento encontrado');
  await search.fill('movimento');
  await says('100 de 1.205 lançamentos encontrados');
  const all = await sum(`description like 'Movimento%'`);
  assert.deepEqual([await amounts(), requests], [[real(all.income), real(all.expense)], asked]);
  await page.getByRole('button', {name: 'Mostrar mais 100'}).click();
  await says('200 de 1.205');
  await page.getByRole('button', {name: 'Mostrar todos os 1.205'}).click();
  await page.getByText('Fim da lista: 1.205 lançamentos encontrados.').waitFor();
  assert.deepEqual([(await rows()).length, requests], [1205, asked]);
  await search.fill('nada disso');
  await page.getByText('Nenhum lançamento com estes filtros').waitFor();
  assert.equal(await status.innerText(), '0 lançamentos encontrados');
  await page.getByRole('button', {name: 'Mostrar todos', exact: true}).click();
  await says('100 de 1.208 lançamentos');
  assert.equal((await rows()).length, 100);
  passed('a busca acha em todos os lançamentos, sem acento, por cliente ou valor, e lê a lista uma vez só');

  // 2. The filters, together, and the totals, against the database.
  await due.selectOption({label: 'Este mês'});
  const ofMonth = await sum(`date_trunc('month', due_date) = $1::date`, [month]);
  await says(new RegExp(`(^| )${ofMonth.n} lançamentos? encontrados?`));
  assert.deepEqual(await amounts(), [real(ofMonth.income), real(ofMonth.expense), '2 de transferência']);
  await bar.getByRole('button', {name: 'Transferências'}).click();
  await says('2 lançamentos encontrados');
  assert.deepEqual([await rows(), await amounts()], [['Troco do caixa', 'Troco do caixa'], [real(0), real(0), '2 de transferência']]);
  await shot('transferencias');
  await bar.getByRole('button', {name: 'Despesas'}).click();
  const spent = await sum(`date_trunc('month', due_date) = $1::date and type = 'expense' and transfer_id is null`, [month]);
  await says(`${spent.n} lançamento`);
  assert.deepEqual(await amounts(), [real(0), real(spent.expense)]);
  await clear();
  await bar.getByRole('button', {name: 'Mais filtros'}).click();
  await bar.getByLabel('Conta', {exact: true}).selectOption({label: 'Caixa'});
  await says('2 lançamentos encontrados');
  await bar.getByLabel('Situação').selectOption({label: 'Em atraso'});
  await bar.getByLabel('Categoria').selectOption({label: 'Mercadoria'});
  await bar.getByLabel('Tag').selectOption({label: 'Obra'});
  await says('1 lançamento encontrado');
  await shot('mais');
  await bar.getByRole('button', {name: 'Menos filtros'}).click();
  assert.equal(await bar.getByRole('button', {name: /^Mais filtros/}).innerText().then(text => text.replace(/\s+/g, ' ')), 'Mais filtros 4');
  await clear();
  assert.equal(await bar.getByRole('button', {name: /^Mais filtros/}).innerText(), 'Mais filtros');
  await due.selectOption({label: 'Este mês'});
  await due.selectOption({label: 'Escolher datas'});
  assert.equal(await bar.getByLabel(/^De/).inputValue(), month.split('-').reverse().join('/'));
  for (const label of [/^De/, /^Até/]) { await bar.getByLabel(label).fill('29/02/2020'); await bar.getByLabel(label).press('Tab'); }
  await says('1 lançamento encontrado');
  await shot('datas');
  await clear();
  passed('os filtros se somam, e as receitas e despesas são as do banco, sem as transferências');

  // 3. What is saved with a filter on: it is said when it does not show.
  const fill = async (description, amount) => { await form.getByLabel('Descrição').fill(description); await form.getByLabel('Valor').fill(amount); };
  await search.fill('agua');
  await says('1 lançamento encontrado');
  await page.getByRole('button', {name: /Novo lançamento/}).first().click();
  await fill('Compra de tinta', '35');
  await save();
  await page.getByText('Foi salvo, mas não aparece na lista por causa dos filtros.').waitFor();
  assert.deepEqual(await rows(), ['Conta de Água']);
  await page.getByRole('button', {name: /Novo lançamento/}).first().click();
  await page.getByText('Foi salvo, mas').waitFor({state: 'detached'});
  await fill('Água mineral', '12');
  await save();
  await says('2 lançamentos encontrados');
  assert.deepEqual([await rows(), await page.getByText('Foi salvo, mas').count()], [['Água mineral', 'Conta de Água'], 0]);
  await row('Conta de Água').getByRole('button', {name: 'Editar'}).click();
  await form.getByLabel('Descrição').fill('Saneamento');
  await save();
  await page.getByText('Foi salvo, mas').waitFor();
  assert.deepEqual(await rows(), ['Água mineral']);
  await row('Água mineral').getByRole('button', {name: /^Mais opções/}).click();
  await page.getByRole('menuitem', {name: 'Excluir'}).click();
  await page.getByRole('alertdialog').getByRole('button', {name: 'Excluir lançamento'}).click();
  await page.getByText('Nenhum lançamento com estes filtros').waitFor();
  assert.equal((await sum(`description = 'Água mineral'`)).n, 0);
  await act(`delete from transactions where description = 'Compra de tinta'`);
  await act(`update transactions set description = 'Conta de Água' where id = $1`, [far]);
  passed('salvar com um filtro ligado diz quando o lançamento não aparece, e editar ou excluir atualiza o que foi achado');

  // Made by the assistant too. The list is read again here: what changed above did not go through the screen.
  await open('Relatórios');
  await open('Lançamentos');
  await search.fill('agua');
  await says('1 lançamento encontrado');
  broken = async ({name}) => name === 'valora-ai' ? {status: 200, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify({draft: {type: 'expense', description: 'Internet da loja', amount: 189.9, due_date: today, status: 'pending', account_id: bank, category_id: null, cost_center_id: null, partner_id: null, tag_ids: [], confidence: 'high', summary: 'Internet', warnings: []}})} : undefined;
  await page.getByRole('button', {name: 'Criar com IA'}).click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('internet da loja 189,90 hoje');
  await page.getByRole('dialog').locator('button.primary').click();
  await page.getByRole('dialog').getByRole('button', {name: 'Criar lançamento'}).click();
  await page.getByRole('dialog').waitFor({state: 'detached'});
  broken = () => undefined;
  await page.getByText('Foi salvo, mas').waitFor();
  assert.deepEqual([await rows(), (await sum(`description = 'Internet da loja'`)).n], [['Conta de Água'], 1]);
  await act(`delete from transactions where description = 'Internet da loja'`);
  // The button leaves with the notice, and the focus stays in the page.
  await page.locator('.notice').getByRole('button', {name: 'Mostrar todos'}).press('Enter');
  await page.getByText('Foi salvo, mas').waitFor({state: 'detached'});
  assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');

  // 4. The list could not be read whole: a part of it never passes for all there is.
  await open('Contas e caixas');
  await open('Lançamentos');
  await says('100 de 1.208 lançamentos');
  const refused = {status: 400, contentType: 'application/json', body: JSON.stringify({message: 'Falha de teste', code: 'XX000'})};
  broken = async ({name, method}) => name === 'transactions' && method === 'GET' ? refused : undefined;
  await search.fill('movimento 1');
  await page.getByText('Não foi possível procurar em todos os lançamentos').waitFor();
  assert.deepEqual([await rows(), await bar.locator('dl').count(), await search.inputValue()], [[], 0, 'movimento 1']);
  await shot('falha');
  broken = () => undefined;
  await page.getByRole('button', {name: 'Tentar novamente'}).click();
  const ones = (await query(`select count(*)::int as n from transactions where description ~ '^Movimento .*1' or (description like 'Movimento%' and amount::text like '1%')`))[0].n;
  await says(`100 de ${ones.toLocaleString('pt-BR')} lançamentos encontrados`);
  // More rows asked for while a change is still being read again: they stay.
  let done;
  const slow = new Promise(resolve => { done = resolve; });
  await row('Movimento 1').first().getByRole('button', {name: 'Editar'}).click();
  broken = async ({name, method}) => { if (name === 'financial_accounts' && method === 'GET') await slow; };
  await save();
  await form.waitFor({state: 'detached'});
  await page.getByRole('button', {name: 'Mostrar mais 100'}).click();
  await says('200 de');
  done();
  broken = () => undefined;
  await page.waitForTimeout(500);
  assert.equal((await rows()).length, 200);
  // The customer, the entry and the tag were made on another computer while this list was open.
  await open('Contas e caixas');
  await open('Lançamentos');
  await says('100 de 1.208 lançamentos');
  const newcomer = await add('business_partners', {name: 'Padaria Sol', kind: 'customer'});
  const bread = await add('transactions', {type: 'income', description: 'Encomenda', amount: 60, due_date: '2020-01-05', status: 'pending', partner_id: newcomer});
  await act('insert into transaction_tag_links (company_id, transaction_id, tag_id) values ($1, $2, $3)', [company_id, bread, work]);
  await search.fill('padaria 5/1');
  await says('1 lançamento encontrado');
  assert.deepEqual(await rows(), ['Encomenda']);
  await bar.getByRole('button', {name: 'Mais filtros'}).click();
  await bar.getByLabel('Tag').selectOption({label: 'Obra'});
  await says('1 lançamento encontrado');
  await search.fill('padaria 6/1');
  await page.getByText('Mude a busca, o vencimento ou outro filtro').waitFor();
  await act('delete from transactions where id = $1', [bread]);
  // Tags that could not be read again: the filter stays, after a change and in a new search.
  const untagged = async ({name, method}) => name === 'transaction_tag_links' && method === 'GET' ? {...refused, body: refused.body.replace('Falha', 'Outra falha')} : undefined;
  await search.fill('');
  await says('2 lançamentos encontrados'); // The one deleted on the other computer is still here.
  broken = untagged;
  await row('Conta de Água').getByRole('button', {name: 'Editar'}).click();
  await save();
  await form.waitFor({state: 'detached'});
  await page.waitForTimeout(500);
  assert.deepEqual([await rows(), await bar.getByLabel('Tag').inputValue()], [['Conta de Água'], work]);
  broken = () => undefined;
  await open('Contas e caixas');
  await open('Lançamentos');
  await says('100 de 1.208 lançamentos');
  broken = untagged;
  await bar.getByRole('button', {name: 'Mais filtros'}).click();
  await bar.getByLabel('Tag').selectOption({label: 'Obra'});
  await page.getByText('As tags não puderam ser lidas.').waitFor();
  assert.deepEqual([await rows(), await bar.locator('dl').count()], [[], 0]);
  // Without the tag, it is searched again at once, and with it too.
  await bar.getByRole('button', {name: 'Despesas'}).click();
  await bar.getByLabel('Tag').selectOption('');
  await says('lançamentos encontrados');
  broken = () => undefined;
  await bar.getByRole('button', {name: 'Todos', exact: true}).click();
  await bar.getByLabel('Tag').selectOption({label: 'Obra'});
  await says('1 lançamento encontrado');
  assert.deepEqual(await rows(), ['Conta de Água']);
  // Slow, and cleared meanwhile: the list of before is there, and the late answer changes nothing on the screen.
  await open('Contas e caixas');
  await open('Lançamentos');
  await says('100 de 1.208 lançamentos');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  broken = async ({name, method}) => { if (name === 'transactions' && method === 'GET') await held; };
  await search.fill('agua');
  await says('Procurando em todos os lançamentos…');
  assert.deepEqual(await rows(), []);
  await shot('procurando');
  await clear();
  assert.deepEqual([(await rows()).length, await page.getByRole('button', {name: 'Mostrar mais 100'}).isEnabled(), await page.evaluate(() => document.activeElement.tagName !== 'BODY')], [100, true, true]);
  release();
  broken = () => undefined;
  await page.waitForTimeout(500);
  assert.deepEqual([(await rows()).length, await status.innerText()], [100, '100 de 1.208 lançamentos']);
  await search.fill('agua');
  await says('1 lançamento encontrado');
  passed('sem ler a lista inteira, a tela diz que não conseguiu procurar, e não mostra uma parte como se fosse tudo');

  // 5. Small, dark and by keyboard, with nothing cut.
  await page.emulateMedia({colorScheme: 'dark'});
  for (const [width, height] of [[900, 620], [390, 780]]) {
    await page.setViewportSize({width, height});
    if (await bar.getByRole('button', {name: /^Mais filtros/}).count()) await bar.getByRole('button', {name: /^Mais filtros/}).click();
    await due.selectOption({label: 'Escolher datas'});
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, ...[...document.querySelectorAll('.toolbar :is(input, select, button, dd)')].filter(item => item.offsetParent && item.getBoundingClientRect().right > innerWidth + 1).map(item => item.outerHTML.slice(0, 90))]), [true]);
    await shot(`pequena-${width}`);
  }
  assert.deepEqual([outside, unknown, pageErrors], [[], [], []]);
  passed('janela pequena: nada fica cortado');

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
