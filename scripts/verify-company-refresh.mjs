// JavaScript · company refresh · Windows/Chromium · Node/Playwright
// Saving, or a session that renews itself, reads the companies again: the open page has to stay as it was.
// Entering, leaving, changing and creating a company still go through the opening screen.
// When that first reading fails, a notice with another try takes its place. Never the first access: it would repeat the company.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const { chromium } = qaRequire('playwright-core');
const { build } = await import('vite');
const artifacts = await fs.mkdtemp(path.join(os.tmpdir(), 'valora-company-refresh-'));
process.env.VITE_SUPABASE_URL = 'https://valora-ui-test.invalid';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'company-refresh-fixture-key';

const ana = {id: '11111111-1111-4111-8111-111111111111', email: 'ana@example.invalid', name: 'Ana de Teste'};
const bia = {id: '11111111-1111-4111-8111-222222222222', email: 'bia@example.invalid', name: 'Bia de Teste'};
const ids = {padaria: '22222222-2222-4222-8222-222222222222', oficina: '22222222-2222-4222-8222-333333333333', nova: '22222222-2222-4222-8222-444444444444'};
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const late = part => ` ${part} pode demorar um pouco para mostrar a mudança.`;
const opening = '(abertura)', preparing = '(preparando)';
const wizard = 'Conte um pouco sobre a empresa', failure = 'Não foi possível carregar suas empresas';
const failed = 'Verifique sua internet e tente de novo. O que você já salvou continua guardado.';
const failedAgain = 'Ainda não deu certo. Verifique sua internet ou espere alguns minutos e tente de novo.';
const membersPath = '/rest/v1/company_members';

function session(person, lifetime = 3600) {
  const expires = Math.floor(Date.now() / 1000) + lifetime;
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    access_token: `${part({alg: 'HS256', typ: 'JWT'})}.${part({sub: person.id, role: 'authenticated', exp: expires})}.fixture`,
    refresh_token: 'fixture', token_type: 'bearer', expires_in: lifetime, expires_at: expires,
    user: {id: person.id, aud: 'authenticated', role: 'authenticated', email: person.email, app_metadata: {provider: 'email'}, user_metadata: {full_name: person.name}, created_at: '2026-01-01T00:00:00Z'},
  };
}

/** Small in-memory database: what a screen saves is what the next reading brings back. */
function createDatabase() {
  const company = (id, name) => ({id, name, slug: id, created_at: '2026-01-01', logo_url: null});
  const db = {
    companies: {[ids.padaria]: company(ids.padaria, 'Padaria Modelo'), [ids.oficina]: company(ids.oficina, 'Oficina Modelo')},
    members: [
      {person: ana, company: ids.padaria, role: 'owner'},
      {person: ana, company: ids.oficina, role: 'admin'},
      {person: bia, company: ids.oficina, role: 'owner'},
    ],
    offline: false, failReadings: false, failNextReading: false, readings: 0, renewals: 0,
  };
  db.role = (person, id) => db.members.find(member => member.person === person && member.company === id);

  const functions = {
    create_company_with_owner(body, person) {
      db.companies[ids.nova] = company(ids.nova, body.company_name);
      db.members.push({person, company: ids.nova, role: 'owner'});
      return ids.nova;
    },
    list_company_team: body => db.members.filter(member => member.company === body.p_company_id)
      .map(({person, role, listedRole}) => ({user_id: person.id, full_name: person.name, email: person.email, role: listedRole ?? role, joined_at: '2026-01-01T12:00:00Z'})),
    update_company_member_role(body) {
      const member = db.members.find(item => item.person.id === body.p_user_id && item.company === body.p_company_id);
      member.role = member.listedRole = body.p_role;
    },
    get_ai_operational_context: () => ({accounts: []}),
    get_financial_planning_context: () => ({budgets: [], goals: []}),
  };

  db.answer = request => {
    const url = new URL(request.url());
    const token = request.headers().authorization?.split('.')[1];
    const person = token && [ana, bia].find(item => item.id === JSON.parse(Buffer.from(token, 'base64url')).sub);
    const body = () => request.postDataJSON();
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'password') return {json: session([ana, bia].find(item => item.email === body().email))};
      db.renewals += 1;
      // The checks move the clock of the page forward, not this one: each renewal has to last longer.
      return {json: session(ana, db.renewals * 3 * 3600)};
    }
    if (url.pathname === '/auth/v1/logout') return {status: 204};
    if (url.pathname.startsWith('/storage/v1/object/public/')) return {contentType: 'image/png', body: image};
    if (url.pathname.startsWith('/storage/')) return {json: request.method() === 'DELETE' ? [] : {Id: 'fixture', Key: 'fixture'}};
    if (url.pathname === membersPath) {
      db.readings += 1;
      if (db.failReadings || db.failNextReading) { db.failNextReading = false; return {status: 500, json: {code: 'XX000', message: 'Falha simulada'}}; }
      return {json: db.members.filter(member => member.person === person).map(member => ({role: member.role, created_at: '2026-01-01', company: db.companies[member.company]}))};
    }
    if (url.pathname === '/rest/v1/companies') {
      const row = db.companies[url.searchParams.get('id')?.slice(3)];
      if (request.method() === 'PATCH') { Object.assign(row, body()); return {status: 204}; }
      const created = db.members.filter(member => member.person === person && member.role === 'owner');
      return {json: row ?? created.map(member => db.companies[member.company])};
    }
    const call = functions[url.pathname.split('/rpc/')[1]];
    return {json: call?.(body(), person) ?? []};
  };
  return db;
}

/** Keeps the name of every screen React shows, even one that lasts a single frame. */
function recordScreens({opening, preparing}) {
  const name = () => document.querySelector('.splash') ? opening
    : document.querySelector('h1')?.textContent ?? (document.querySelector('.loading-state--page') && preparing);
  window.screens = [];
  window.markScreen = () => { window.screens = [name()]; };
  new MutationObserver(() => {
    const now = name();
    if (now && window.screens.at(-1) !== now) window.screens.push(now);
  }).observe(document, {childList: true, subtree: true, characterData: true});
}

/** Whoever has no company yet. */
const alone = db => { db.members = db.members.filter(member => member.person !== ana); };

const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'};
const results = [], outside = [];
let files, browser;

/** One person at the app, in a window of its own: the checks follow one another and stop at the first that fails. */
async function sitting({person = ana, last = ids.padaria, prepare, clock = false}, steps) {
  const db = createDatabase();
  prepare?.(db);
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'pt-BR', reducedMotion: 'reduce', contrast: 'more'});
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') {
      const name = url.pathname === '/' ? '/index.html' : url.pathname;
      return route.fulfill(files.has(name) ? {contentType: types[path.extname(name)], body: files.get(name)} : {status: 404});
    }
    if (url.hostname !== 'valora-ui-test.invalid') { outside.push(url.hostname); return route.abort(); }
    if (db.offline) return route.abort('internetdisconnected');
    return route.fulfill(db.answer(route.request()));
  });
  await context.addInitScript(recordScreens, {opening, preparing});
  if (person) await context.addInitScript(([saved, company]) => {
    localStorage.setItem('sb-valora-ui-test-auth-token', saved);
    if (company) localStorage.setItem('valora.activeCompanyId', company);
  }, [JSON.stringify(session(person)), db.role(person, last)?.company]);
  if (clock) await context.clock.install();
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message || 'rejeição sem tratamento'));

  const screens = () => page.evaluate(() => window.screens);
  const app = {
    page, db, screens,
    button: name => page.getByRole('button', {name, exact: true}),
    title: name => page.getByRole('heading', {level: 1, name, exact: true}).waitFor(),
    mark: () => page.evaluate(() => window.markScreen()),
    /** The app got here through these screens, and never offered the company choice on the way. */
    async arrived(...last) {
      await page.waitForFunction(names => names.every((name, i) => window.screens.at(i - names.length) === name), last).catch(() => undefined);
      const seen = await screens();
      assert.deepEqual(seen.slice(-last.length), last);
      assert(!seen.includes('Onde vamos trabalhar?'), seen.join(' > '));
    },
    /** The companies could not be read: these screens, then the notice, with these words and another try. */
    async warned(words, ...before) {
      await app.arrived(...before, failure);
      await page.getByRole('alert').getByText(words, {exact: true}).waitFor();
      await app.button('Tentar de novo').waitFor();
    },
    /** After this time the session renews itself, the reading that follows fails, and the page already dealt with it. */
    async renewedWithoutReading(time) {
      const answer = page.waitForResponse(response => response.url().includes(membersPath));
      db.failNextReading = true;
      await page.clock.fastForward(time);
      assert.equal((await answer).status(), 500);
      await page.evaluate(() => new Promise(done => setTimeout(done, 100)));
    },
    /** The page answered with this message and was never replaced, not even for an instant. */
    async stayed(name, message) {
      const notice = page.locator('.notice--success', {hasText: message});
      await notice.waitFor();
      assert.equal(await notice.innerText(), message);
      assert.deepEqual(await screens(), [name]);
      assert.deepEqual(pageErrors, []);
    },
  };
  let current = 'abrir o aplicativo';
  const check = async (name, run) => {
    current = name;
    await run();
    results.push({check: name, ok: true});
  };
  try {
    await page.goto('http://127.0.0.1/');
    await steps(app, check);
  } catch (error) {
    results.push({check: current, ok: false, problem: error.message});
    await page.screenshot({path: path.join(artifacts, `${current}.png`)}).catch(() => undefined);
  } finally {
    await context.close();
  }
}

const sittings = [
  () => sitting({clock: true}, async ({page, db, button, mark, arrived, stayed, screens, renewedWithoutReading}, check) => {
    const title = 'Configurações da empresa';
    const row = db.companies[ids.padaria];
    const sendLogo = () => page.locator('input[type=file]').setInputFiles({name: 'logo.png', mimeType: 'image/png', buffer: image});
    async function removeLogo() {
      await button('Remover logo').click();
      await page.getByRole('alertdialog').getByRole('button', {name: 'Remover logo'}).click();
    }
    /** Saved, said so, free to go on, and nothing typed was lost. `menu` is the name and logos beside the page. */
    const saves = (name, fails, message, act, stored, menu) => check(name + (fails ? ', e a leitura falha' : ''), async () => {
      await mark();
      db.failNextReading = fails;
      await act();
      await stayed(title, message + (fails ? late('O menu lateral') : ''));
      await button('Salvar configurações').click({trial: true});
      assert.equal(await page.getByRole('alertdialog').count(), 0);
      assert.equal(await page.getByLabel('Cidade').inputValue(), 'Fortaleza');
      assert.deepEqual([row.name, Boolean(row.logo_url), row.address_city], stored);
      assert.deepEqual([await page.locator('.company-switcher-name').innerText(), await page.locator('.company-switcher-avatar img').count()], menu);
    });

    await arrived(preparing, 'Padaria Modelo');
    await button('Configurações').click();
    await page.getByLabel('Cidade').fill('Fortaleza');
    await saves('trocar a logo', true, 'Logo atualizada com sucesso.', sendLogo, ['Padaria Modelo', true, undefined], ['Padaria Modelo', 0]);
    await saves('remover a logo', false, 'Logo removida.', removeLogo, ['Padaria Modelo', false, undefined], ['Padaria Modelo', 0]);
    await saves('trocar a logo', false, 'Logo atualizada com sucesso.', sendLogo, ['Padaria Modelo', true, undefined], ['Padaria Modelo', 1]);
    await saves('remover a logo', true, 'Logo removida.', removeLogo, ['Padaria Modelo', false, undefined], ['Padaria Modelo', 1]);
    await page.getByLabel('Nome no Valora').fill('Padaria Nova');
    const save = () => button('Salvar configurações').click();
    await saves('salvar os dados', true, 'Configurações da empresa salvas com sucesso.', save, ['Padaria Nova', false, 'Fortaleza'], ['Padaria Modelo', 1]);
    await saves('salvar os dados', false, 'Configurações da empresa salvas com sucesso.', save, ['Padaria Nova', false, 'Fortaleza'], ['Padaria Nova', 0]);

    await check('sessão renovada sozinha', async () => {
      await page.getByLabel('Bairro').fill('Centro');
      await mark();
      const before = db.readings;
      db.role(ana, ids.padaria).role = 'viewer';
      await page.clock.fastForward('59:00');
      // Read again behind the page: a role changed by someone else still arrives.
      await page.locator('.company-switcher-role', {hasText: 'Somente leitura'}).waitFor();
      assert.deepEqual([db.renewals, db.readings], [1, before + 1]);
      assert.equal(await page.getByLabel('Bairro').inputValue(), 'Centro');
      assert.deepEqual(await screens(), [title]);
    });

    await check('sessão renovada sozinha, e a leitura falha', async () => {
      db.role(ana, ids.padaria).role = 'owner';
      await renewedWithoutReading('02:00:00');
      assert.equal(db.renewals, 2);
      assert.equal(await page.locator('.company-switcher-role').innerText(), 'Somente leitura');
      assert.equal(await page.getByLabel('Bairro').inputValue(), 'Centro');
      assert.deepEqual(await screens(), [title]);
    });
  }),

  // Only the leader changes roles, and nobody changes the leader's: the list has to disagree with the menu.
  () => sitting({prepare: db => { db.role(ana, ids.padaria).listedRole = 'admin'; }}, async ({page, db, button, mark, arrived, stayed}, check) => {
    await arrived(preparing, 'Padaria Modelo');
    await button('Equipe').click();
    const role = page.getByLabel('Papel de Ana de Teste');
    await role.waitFor();
    for (const [fails, next] of [[true, 'member'], [false, 'viewer']]) await check('mudar a própria permissão' + (fails ? ', e a leitura falha' : ''), async () => {
      await mark();
      db.failNextReading = fails;
      await role.selectOption(next);
      if (!fails) await page.getByText('Área restrita').waitFor();
      await stayed('Equipe', 'Permissão atualizada.' + (fails ? late('A tela') : ''));
    });
  }),

  () => sitting({person: null}, async ({page, db, button, title, mark, arrived, warned, screens}, check) => {
    async function signIn(person) {
      await title('Entrar no Valora');
      await page.getByLabel('E-mail').fill(person.email);
      await page.locator('#auth-password').fill('valor-de-teste');
      await mark();
      await button('Entrar').click();
    }
    async function enter(person, company) {
      await signIn(person);
      await arrived(preparing, company);
      assert.deepEqual((await screens()).slice(0, 2), ['Entrar no Valora', opening]);
      assert.equal(await page.locator('.company-switcher-role').innerText(), 'Líder');
    }
    const openMenu = () => page.getByRole('button', {name: /^Empresa ativa/}).click();

    await check('entrar', () => enter(ana, 'Padaria Modelo'));
    await check('trocar de empresa', async () => {
      await openMenu();
      await mark();
      await page.locator('.company-menu-item', {hasText: 'Oficina Modelo'}).click();
      await arrived(opening, preparing, 'Oficina Modelo');
    });
    await check('criar empresa', async () => {
      await openMenu();
      await page.getByRole('button', {name: /^Nova empresa/}).click();
      await page.getByLabel('Nome da nova empresa').fill('Livraria Modelo');
      await mark();
      await button('Criar empresa').click();
      await arrived('Oficina Modelo', opening, preparing, 'Livraria Modelo');
    });
    await check('trocar de empresa, e a leitura falha', async () => {
      await openMenu();
      await mark();
      db.failNextReading = true;
      await page.locator('.company-menu-item', {hasText: 'Padaria Modelo'}).click();
      await arrived(opening, preparing, 'Padaria Modelo');
    });
    await check('sair e entrar com outra pessoa', async () => {
      await button('Sair').click();
      await enter(bia, 'Oficina Modelo');
    });
    await check('entrar, e a leitura falha: outra conta entra no lugar', async () => {
      await button('Sair').click();
      db.failReadings = true;
      await signIn(ana);
      await warned(failed, 'Entrar no Valora', opening);
      db.failReadings = false;
      await button('Entrar com outra').click();
      await enter(bia, 'Oficina Modelo');
    });
  }),

  // The last company used is not the first of the list: going into the first one would be a mistake.
  () => sitting({last: ids.oficina, prepare: db => { db.failReadings = true; }}, async ({page, db, button, arrived, warned}, check) => {
    await check('abrir, e o servidor falha', () => warned(failed, opening));
    await check('tentar de novo, e o servidor ainda falha', async () => {
      await button('Tentar de novo').focus();
      await page.keyboard.press('Enter');
      await warned(failedAgain, opening);
    });
    await check('tentar de novo, e o servidor volta', async () => {
      db.failReadings = false;
      // Only the key again: the button has to keep the focus while it works.
      await page.keyboard.press('Enter');
      await arrived(opening, failure, preparing, 'Oficina Modelo');
    });
  }),

  () => sitting({clock: true, last: ids.oficina, prepare: db => { db.offline = true; }}, async ({page, db, button, arrived, warned}, check) => {
    /** Without an answer the client asks again by itself for some seconds: here they go by faster. */
    async function wait(item) {
      for (let seconds = 0; seconds < 30 && !await item.isVisible(); seconds++) await page.clock.runFor(1000);
    }
    await check('abrir sem internet', async () => {
      await wait(page.getByRole('alert'));
      await warned(failed, opening);
    });
    await check('entrar com outra conta sem internet', async () => {
      await button('Entrar com outra').click();
      await warned(failedAgain, opening);
    });
    await check('tentar de novo, e a internet volta', async () => {
      await button('Tentar de novo').click();
      await button('Tentando de novo...').waitFor();
      db.offline = false;
      await wait(page.getByRole('navigation', {name: 'Navegação principal'}));
      await arrived(opening, failure, preparing, 'Oficina Modelo');
    });
  }),

  () => sitting({clock: true, prepare: db => { alone(db); db.failReadings = true; }}, async ({page, db, button, arrived, warned, renewedWithoutReading}, check) => {
    await check('sem empresa, e o servidor falha', async () => {
      await warned(failed, opening);
      db.failReadings = false;
      await button('Tentar de novo').click();
      await arrived(opening, failure, wizard);
    });
    await check('sessão renovada no primeiro acesso, e a leitura falha', async () => {
      await page.getByLabel('Nome no Valora').fill('Livraria Modelo');
      await renewedWithoutReading('59:00');
      assert.equal(db.renewals, 1);
      assert.equal(await page.getByLabel('Nome no Valora').inputValue(), 'Livraria Modelo');
      await arrived(opening, failure, wizard);
    });
  }),

  () => sitting({prepare: alone}, async ({page, button, arrived}, check) => {
    await check('primeiro acesso', async () => {
      await arrived(opening, wizard);
      await page.getByLabel('Nome no Valora').fill('Livraria Modelo');
      await button('Continuar').click();
      await button('Revisar').click();
      await button('Entrar no Valora').click();
      await arrived(preparing, 'Livraria Modelo');
    });
  }),
];

try {
  // Answered from memory: no port to share with another run, and nothing on the way adds scripts to the page.
  const {output} = await build({root, configLoader: 'runner', logLevel: 'error', build: {write: false, minify: false, target: 'esnext'}});
  files = new Map(output.map(file => ['/' + file.fileName, Buffer.from(file.type === 'chunk' ? file.code : file.source)]));
  browser = await chromium.launch({executablePath: process.env.VALORA_QA_BROWSER || chromium.executablePath(), headless: true});
  await Promise.all(Array.from({length: 2}, async () => {
    for (let next; (next = sittings.shift());) await next();
  }));
  console.log(JSON.stringify({results, outside, fixtureOnly: true, artifacts}, null, 2));
  assert.deepEqual(outside, []);
  const failed = results.filter(result => !result.ok);
  assert.equal(failed.length, 0, `Failed: ${failed.map(result => result.check).join('; ')}`);
} finally {
  await browser?.close();
}
