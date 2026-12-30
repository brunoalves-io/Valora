// JavaScript · editing accounts and categories · Windows/Chromium · Node/Playwright
// A small in-memory database stands in for Supabase. It has the columns the migrations create and, like the
// real one, refuses any other, so a screen that sends one cannot save here either.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build, preview } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-record-editing-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'record-editing-fixture-key';
const address = 'http://127.0.0.1:4178';
const uid = '11111111-1111-4111-8111-111111111111', company_id = '22222222-2222-4222-8222-222222222222';
const created_at = '2026-01-02T12:00:00+00:00';

const columns = {};
const migrations = path.join(root, 'supabase/migrations');
for (const file of (await fs.readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
  const sql = (await fs.readFile(path.join(migrations, file), 'utf8')).replaceAll('\r', '');
  for (const [, table, body] of sql.matchAll(/create table (?:if not exists )?public\.(\w+) \(\n(.*?)\n\);/gs))
    columns[table] = Array.from(body.matchAll(/^ {2}(?!unique|primary|constraint|check|foreign)(\w+) /gm), match => match[1]);
  for (const [, table, body] of sql.matchAll(/alter table public\.(\w+)([^;]*);/g))
    columns[table]?.push(...Array.from(body.matchAll(/add column if not exists (\w+)/g), match => match[1]));
}

const id = name => `id-${name}`;
const account = (name, kind, opening_balance, active = true) => ({id: id(name), company_id, name, kind, opening_balance, active, created_at});
const category = (name, type, dre_group, parent = null, active = true) => ({id: id(name), company_id, name, type, active, created_at, parent_id: parent && id(parent), dre_group});
const tables = {
  financial_accounts: [account('Banco principal', 'checking', 12500.75), account('Gaveta', 'cash', -80, false), account('Reserva', 'savings', 1000)],
  categories: [
    category('Tecnologia', 'expense', 'operating_expense'), category('Software', 'expense', 'cost', 'Tecnologia'),
    category('Obras', 'expense', 'cost'), category('Antiga', 'expense', 'other_expense', null, false),
    category('Suporte', 'expense', 'tax', 'Antiga'), category('Vendas', 'income', 'other_income'),
    category('Aluguel', 'expense', 'operating_expense'), category('Tarifas', 'both', 'tax'), category('Livre', 'expense', 'cost'),
    category('Parcerias', 'both', 'other_income', null, false),
  ],
  // What is tied to the type of a category.
  transactions: [{id: 't1', company_id, category_id: id('Vendas'), type: 'income', status: 'pending'}],
  recurring_rules: [{id: 'r1', company_id, category_id: id('Aluguel'), type: 'expense'}],
  bank_categorization_rules: [{id: 'b1', company_id, category_id: id('Tarifas'), transaction_type: 'expense'}],
};
const refuse = (status, code, message) => ({status, json: {code, message, details: null, hint: null}});

/** The rules of `categories` in the database: its unique key and `validate_category_parent_scope`. */
function categoryProblem(next, rows) {
  if (rows.some(row => row.id !== next.id && row.name === next.name && row.type === next.type))
    return refuse(409, '23505', 'duplicate key value violates unique constraint "categories_company_id_name_type_key"');
  if (next.parent_id && !rows.some(row => row.id === next.parent_id && row.id !== next.id && !row.parent_id))
    return refuse(400, 'P0001', 'Parent category must belong to the same company and be a root category');
}

function answer(request) {
  const url = new URL(request.url());
  const name = url.pathname.split('/').pop();
  if (url.pathname.includes('/rpc/')) return {json: []};
  if (name === 'company_members') return {json: [{role: 'owner', created_at, company: {id: company_id, name: 'Oficina de teste', slug: 'oficina', created_by: uid, created_at, logo_url: null}}]};
  if (!tables[name]) return {json: []};
  const method = request.method();
  const {select = '*', order = '', limit, offset, columns: _, ...filters} = Object.fromEntries(url.searchParams);
  const [sent] = [request.postDataJSON() ?? {}].flat();
  const used = [...select.split(','), ...order.split(',').map(item => item.split('.')[0]), ...Object.keys(filters), ...Object.keys(sent)];
  const unknown = used.find(column => column && column !== '*' && !columns[name].includes(column));
  if (unknown) return refuse(400, 'PGRST204', `Could not find the '${unknown}' column of '${name}' in the schema cache`);
  if (Object.values(filters).some(value => !value.startsWith('eq.'))) return refuse(400, 'PGRST100', 'Only equality is known here');
  const rows = tables[name].filter(row => Object.entries(filters).every(([column, value]) => String(row[column]) === value.slice(3)));
  if (method === 'GET') return {json: rows};
  if (method === 'POST' && name === 'categories') {
    const created = {active: true, created_at, ...sent, id: `new-${sent.name}`};
    const problem = categoryProblem(created, tables.categories);
    if (!problem) tables.categories.push(created);
    return problem ?? {status: 201, json: [created]};
  }
  if (method === 'DELETE' && name === 'categories') {
    tables.categories = tables.categories.filter(row => !rows.includes(row));
    for (const row of tables.categories) if (rows.some(gone => gone.id === row.parent_id)) row.parent_id = null;
    return {status: 204};
  }
  assert.equal(method, 'PATCH', `Unexpected ${method} ${name}`);
  for (const row of rows) {
    const problem = name === 'categories' && categoryProblem({...row, ...sent}, tables.categories);
    if (problem) return problem;
    Object.assign(row, sent);
  }
  return {status: 204};
}

// The built app opens many times faster than the development server, and it is what people run.
const app = {root, configLoader: 'runner', logLevel: 'error', build: {outDir: path.join(artifacts, 'app'), emptyOutDir: true, minify: false, reportCompressedSize: false}};
const results = [], outside = [], pageErrors = [];
let server, browser;
try {
  await build(app);
  server = await preview({...app, preview: {host: '127.0.0.1', port: 4178, strictPort: true}});
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce'});
  await context.route('**/*', route => {
    const {hostname} = new URL(route.request().url());
    if (hostname === '127.0.0.1') return route.continue();
    if (hostname === 'valora-ui-test.invalid') return route.fulfill(answer(route.request()));
    outside.push(hostname);
    return route.abort();
  });
  await context.addInitScript(id => {
    const payload = {sub: id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600};
    const jwt = btoa(JSON.stringify({alg: 'HS256', typ: 'JWT'})) + '.' + btoa(JSON.stringify(payload)) + '.fixture';
    localStorage.setItem('sb-valora-ui-test-auth-token', JSON.stringify({access_token: jwt, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at: payload.exp, user: {id, aud: 'authenticated', role: 'authenticated', email: 'ana@example.invalid', app_metadata: {}, user_metadata: {full_name: 'Ana de Teste'}, created_at: '2026-01-02T12:00:00Z'}}));
  }, uid);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(address);

  const form = page.locator('form.form-panel');
  const row = name => page.getByRole('row', {name: new RegExp(`^${name} `)});
  const shown = () => form.locator('input, select').evaluateAll(fields => fields.map(field => field.selectedOptions?.[0]?.text ?? field.value));
  const submit = () => form.getByRole('button', {name: /^Salvar/}).click();
  const open = async title => {
    await page.getByRole('navigation', {name: 'Navegação principal'}).getByRole('button', {name: title, exact: true}).click();
    await page.getByRole('heading', {name: title, level: 1}).waitFor();
  };

  /**
   * Opens a record, or a new category without `name`, changes the form and saves it. Returns what the form showed first.
   * `expected`: what saving changes in the database (the new row, without `name`), or the reason to refuse, which leaves it as it was.
   */
  async function check(label, name, change, expected = {}) {
    await (name ? row(name).getByRole('button', {name: 'Editar', exact: true}) : page.getByRole('button', {name: 'Nova categoria'})).click();
    const before = await shown();
    await change?.();
    const wanted = structuredClone(tables);
    const refused = typeof expected === 'string';
    if (!refused && name) Object.assign([...wanted.financial_accounts, ...wanted.categories].find(item => item.name === name), expected);
    if (!refused && !name) wanted.categories.push(expected);
    await submit();
    await page.waitForFunction(() => !document.querySelector('form.form-panel') || document.querySelector('form.form-panel [role="alert"]'));
    const problem = await form.count() ? await form.getByRole('alert').innerText() : null;
    if (problem) await form.getByRole('button', {name: 'Cancelar', exact: true}).click();
    assert.equal(problem, refused ? expected : null, `${label}: ${problem}`);
    assert.deepEqual(tables, wanted, label);
    results.push(label);
    return before;
  }
  const field = label => form.getByLabel(label);

  await open('Contas e caixas');
  assert.deepEqual(await check('conta: salvar sem mudar nada', 'Banco principal'), ['Banco principal', 'Conta corrente', '12500,75']);
  assert.deepEqual(await check('conta inativa e negativa: salvar sem mudar nada', 'Gaveta'), ['Gaveta', 'Caixa', '-80']);
  await check('conta: nome em branco', 'Reserva', () => field('Nome').fill('  '), 'Informe um nome para a conta ou caixa.');
  await check('conta: nome, tipo e saldo', 'Banco principal', async () => {
    await field('Nome').fill('Banco da Praça');
    await field('Tipo').selectOption({label: 'Poupança'});
    await field('Saldo inicial').fill('-1.234,56');
  }, {name: 'Banco da Praça', kind: 'savings', opening_balance: -1234.56});
  const edited = (await row('Banco da Praça').innerText()).replace(/\s+/g, ' ');
  assert(edited.includes('Poupança') && edited.includes('−R$ 1.234,56'), `The list does not show what was saved: ${edited}`);
  await page.screenshot({path: path.join(artifacts, 'accounts.png')});

  await open('Categorias');
  const parent = label => field('Categoria principal').selectOption({label});
  const type = label => field('Tipo').selectOption({label});
  const parents = () => field('Categoria principal').locator('option').allTextContents();
  assert.deepEqual(await check('subcategoria: salvar sem mudar nada', 'Software', async () => {
    assert.deepEqual(await parents(), ['Nenhuma', 'Tecnologia', 'Obras', 'Aluguel', 'Tarifas', 'Livre']);
  }), ['Software', 'Tecnologia', 'Despesa', 'Custos diretos']);
  await check('categoria: nome em branco', 'Software', () => field('Nome').fill('  '), 'Informe um nome para a categoria.');
  assert.deepEqual(await check('principal inativa: continua na lista depois de outra escolha', 'Suporte', async () => {
    await parent('Nenhuma');
    await parent('Antiga · inativa');
  }), ['Suporte', 'Antiga · inativa', 'Despesa', 'Impostos e deduções']);
  await check('tipo: tentar outro e voltar não perde nada', 'Suporte', async () => {
    await type('Receita');
    assert.deepEqual(await parents(), ['Nenhuma', 'Vendas', 'Tarifas']);
    await type('Despesa');
  });
  await check('tipo: sair de Ambos e voltar não perde nada', 'Parcerias', async () => { await type('Despesa'); await type('Ambos'); });
  await check('tipo: sai da principal que não aceita o novo', 'Suporte', () => type('Receita'), {type: 'income', parent_id: null, dre_group: 'revenue'});
  await check('categoria com subcategorias não entra em outra', 'Tecnologia', async () => {
    assert(await field('Categoria principal').isDisabled(), 'The form offers a third level');
    assert(await form.getByText('Uma categoria com subcategorias não pode ficar dentro de outra.').isVisible());
    await page.screenshot({path: path.join(artifacts, 'main-category.png')});
  });
  const repeated = 'Já existe uma categoria com este nome e tipo.';
  await check('nome repetido: a tela diz por quê', 'Obras', async () => {
    assert.deepEqual(await parents(), ['Nenhuma', 'Tecnologia', 'Aluguel', 'Tarifas', 'Livre']);
    await field('Nome').fill('Tecnologia');
  }, repeated);

  const inUse = uses => `Há ${uses} nesta categoria. Use o tipo “Ambos” ou crie outra categoria.`;
  await check('tipo: usado em lançamento', 'Vendas', () => type('Despesa'), inUse('lançamentos de receita'));
  await check('tipo: usado em recorrência', 'Aluguel', () => type('Receita'), inUse('recorrências de despesa'));
  await check('tipo: usado em regra', 'Tarifas', () => type('Receita'), inUse('regras de categorização de despesa'));
  await check('tipo: usado em subcategoria', 'Tecnologia', () => type('Receita'), inUse('subcategorias de despesa'));

  // After this list was read, another person made it “Ambos” and gave it an income recurrence.
  const free = tables.categories.find(item => item.name === 'Livre');
  free.type = 'both';
  tables.recurring_rules.push({id: 'r2', company_id, category_id: free.id, type: 'income'});
  await check('tipo: uso mais novo que a lista', 'Livre', () => field('Nome').fill('Livre agora'), inUse('recorrências de receita'));
  tables.recurring_rules.pop();
  free.type = 'expense';
  const known = columns.recurring_rules;
  columns.recurring_rules = [];
  await check('tipo: sem conseguir conferir o uso, não salva', 'Livre', () => type('Receita'), 'Não foi possível atualizar esta categoria.');
  columns.recurring_rules = known;

  await check('tipo: só perde o que não usa', 'Tarifas', () => type('Despesa'), {type: 'expense'});
  await check('tipo: receita que passa a Ambos', 'Vendas', async () => {
    await type('Ambos');
    assert(await form.getByText('As receitas vão para esta linha; as despesas, para Despesas operacionais.').isVisible());
  }, {type: 'both'});
  await check('tipo: sem uso, muda livremente', 'Livre', () => type('Receita'), {type: 'income', dre_group: 'revenue'});
  tables.transactions.push({id: 't2', company_id, category_id: id('Software'), type: 'expense', status: 'paid'});
  await check('tipo: depois da recusa, Ambos salva e mantém o resto', 'Software', async () => {
    await type('Receita');
    await submit();
    assert.equal(await form.getByRole('alert').innerText(), inUse('lançamentos de despesa'));
    await page.screenshot({path: path.join(artifacts, 'type-in-use.png')});
    await type('Ambos');
  }, {type: 'both'});
  await check('subcategoria: outra principal e depois outro tipo', 'Software', async () => {
    await parent('Obras');
    await type('Despesa');
  }, {type: 'expense', parent_id: id('Obras')});
  await check('subcategoria: sem principal e depois outro tipo', 'Software', async () => {
    await parent('Nenhuma');
    await type('Ambos');
  }, {type: 'both', parent_id: null});
  await check('subcategoria: nome e outra principal', 'Software', async () => {
    await field('Nome').fill('Programas');
    await parent('Obras');
  }, {name: 'Programas', parent_id: id('Obras')});
  assert.match(await row('Programas').innerText(), /Dentro de Obras/);

  await check('nova: nome repetido', null, () => field('Nome').fill('Tecnologia'), repeated);
  await check('nova: subcategoria', null, async () => {
    await field('Nome').fill('Nuvem');
    await parent('Tecnologia');
    await field('Grupo na DRE').selectOption({label: 'Custos diretos'});
    await type('Ambos');
    assert.deepEqual(await shown(), ['Nuvem', 'Tecnologia', 'Ambos', 'Despesas operacionais']);
    await type('Despesa');
  }, {...category('Nuvem', 'expense', 'operating_expense', 'Tecnologia'), id: 'new-Nuvem'});
  await check('nova: sai da principal que não aceita o tipo', null, async () => {
    await field('Nome').fill('Comissões');
    await parent('Tecnologia');
    await type('Receita');
    assert.deepEqual(await shown(), ['Comissões', 'Nenhuma', 'Receita', 'Receita bruta']);
  }, {...category('Comissões', 'income', 'revenue'), id: 'new-Comissões'});
  await page.screenshot({path: path.join(artifacts, 'categories.png')});

  await check('principal excluída com o formulário aberto', 'Nuvem', async () => {
    await field('Nome').fill('Servidores');
    await row('Tecnologia').getByRole('button', {name: /^Mais opções de Tecnologia, /}).click();
    await page.getByRole('menuitem', {name: 'Excluir', exact: true}).click();
    await page.getByRole('alertdialog').getByRole('button', {name: 'Excluir categoria', exact: true}).click();
    await row('Tecnologia').waitFor({state: 'detached'});
    await row('Nuvem').waitFor();
    assert.deepEqual(await shown(), ['Servidores', 'Nenhuma', 'Despesa', 'Despesas operacionais']);
  }, {name: 'Servidores'});

  assert.deepEqual(outside, []);
  assert.deepEqual(pageErrors, []);
  console.log(JSON.stringify({results, fixtureOnly: true, artifacts}, null, 2));
} finally {
  await browser?.close();
  await server?.close();
}
