// JavaScript · what each role of the company can change, on the real rules of the database and in the bank function · Node/PGlite
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, createDatabase } from './local-database.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const qaRequire = createRequire(path.join(process.env.VALORA_QA_TOOLS || root, 'package.json'));
const file = '20261230180000_admin_only_writes.sql';
const people = {
  owner: '11111111-1111-4111-8111-111111111111', admin: '22222222-2222-4222-8222-222222222222',
  member: '33333333-3333-4333-8333-333333333333', viewer: '44444444-4444-4444-8444-444444444444',
  // Leader of another company, and nobody in this one.
  outsider: '55555555-5555-4555-8555-555555555555',
};
const results = [], unknown = [];
const passed = label => results.push(label);

const database = await createDatabase(qaRequire, root);
const {db, as, migrate, names} = database;
try {
  assert(names.includes(file), `${file} is missing`);
  await migrate(names.slice(0, names.indexOf(file)));

  const query = async (sql, values) => (await db.query(sql, values)).rows;
  const act = async (role, sql, values) => (await as(people[role], tx => tx.query(sql, values))).rows;
  for (const [role, id] of Object.entries(people)) await query('insert into auth.users (id, email) values ($1, $2)', [id, `${role}@example.invalid`]);
  await act('owner', `select create_company_with_owner('Oficina de teste')`);
  const [{id: company}] = await query('select id from companies');
  for (const role of ['admin', 'member', 'viewer']) await query('insert into company_members (company_id, user_id, role) values ($1, $2, $3)', [company, people[role], role]);
  await act('outsider', `select create_company_with_owner('Outra empresa')`);

  const add = async (table, data, role = 'owner') => {
    const row = {company_id: company, ...data}, keys = Object.keys(row);
    return (await act(role, `insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)}) returning *`, Object.values(row)))[0];
  };
  const [{id: account}] = await query('select id from financial_accounts where company_id = $1', [company]);
  const category = (await add('categories', {name: 'Energia', type: 'expense'})).id;
  const entry = (description, more, role) => add('transactions', {type: 'expense', description, amount: 100, due_date: '2026-12-10', account_id: account, ...more}, role);
  const light = (await entry('Luz')).id;
  const bank = (await add('bank_connections', {provider_item_id: 'item', institution_name: 'Banco'})).id;
  const outside = (await add('bank_connection_accounts', {connection_id: bank, provider_account_id: 'conta', name: 'Corrente'})).id;
  const movement = {external_account_id: outside, description: 'ENEL', movement_type: 'expense', provider_type: 'DEBIT', status: 'POSTED', amount: 100, raw_amount: -100, transaction_at: '2026-12-10T12:00:00Z', transaction_date: '2026-12-10'};
  const tag = (await add('transaction_tags', {name: 'obra'})).id, other = (await add('transaction_tags', {name: 'viagem'})).id;

  // One row of each table, another one that could be added to it, and a change to the first.
  const tables = {
    bank_connections: [null, {provider_item_id: 'outro', institution_name: 'Outro'}, `status = 'error'`],
    bank_connection_accounts: [null, {connection_id: bank, provider_account_id: 'outra', name: 'Outra'}, `local_account_id = '${account}'`],
    bank_connection_transactions: [{...movement, provider_transaction_id: 'um'}, {...movement, provider_transaction_id: 'dois'}, 'amount = 1'],
    bank_sync_runs: [{connection_id: bank, status: 'running'}, {connection_id: bank, status: 'running'}, `status = 'success'`],
    bank_categorization_rules: [{pattern: 'enel', transaction_type: 'expense', category_id: category}, {pattern: 'claro', transaction_type: 'expense', category_id: category}, 'active = false'],
    transaction_tags: [null, {name: 'fixas'}, `name = name || ' nova'`],
    transaction_tag_links: [{transaction_id: light, tag_id: tag}, {transaction_id: light, tag_id: other}, 'created_at = now()'],
    transaction_attachments: [{transaction_id: light, file_name: 'a.pdf', file_path: `${company}/a.pdf`}, {transaction_id: light, file_name: 'b.pdf', file_path: `${company}/b.pdf`}, `file_name = 'c.pdf'`],
  };
  for (const [table, [first]] of Object.entries(tables)) if (first) await add(table, first);
  const [{id: elsewhere}] = await query('select id from companies where id <> $1', [company]);

  const undo = new Error('undo');
  /** Whether this person can do it. Nothing stays changed. */
  async function can(role, sql, values) {
    let rows;
    try {
      await as(people[role], async tx => { const done = await tx.query(sql, values); rows = done.affectedRows || done.rows.length; throw undo; });
    } catch (error) {
      if (error !== undo) {
        // Who is in no way in the company does not even find what the row refers to.
        const refused = /^(Not authorized|Insufficient permission)$/.test(error.message) || (role === 'outsider' && /must belong to the same company$/.test(error.message));
        assert(error.code === '42501' || refused, `${role}: ${sql}: ${error.message}`);
        return false;
      }
    }
    return rows > 0;
  }
  const insertion = (table, data) => {
    const row = {company_id: company, ...data}, keys = Object.keys(row);
    return [`insert into ${table} (${keys}) values (${keys.map((_, index) => `$${index + 1}`)})`, Object.values(row)];
  };
  const mode = (mode, id) => ['select reconcile_bank_statement_entry_v3($1, $2, $3, $4, $5, $6, $7, $8, $9, null, $10, $11, $12)',
    [company, account, id, 'Open Finance', `linha-${mode}`, '2026-12-10', 'ENEL', 100, 'expense', mode, 99, 'mesmo valor']];
  const settled = (await entry('Luz paga', {status: 'paid', paid_at: '2026-12-10T12:00:00Z'})).id;
  const automatic = {account_id: account, source_format: 'Open Finance', statement_date: '2026-12-10', statement_description: 'ENEL', statement_amount: 100, statement_type: 'expense', reconciliation_mode: 'automatic'};
  const done = (await add('bank_reconciliations', {...automatic, transaction_id: (await entry('Gás pago', {status: 'paid', paid_at: '2026-12-10T12:00:00Z'})).id})).id;
  const payload = JSON.stringify({type: 'expense', description: 'Internet', amount: 90, due_date: '2026-12-20', status: 'pending', tag_ids: [tag]});
  const propose = ['select propose_ai_action($1, null, $2, $3::jsonb, $4, $5)', [company, 'create_transaction', payload, 'Internet', 'internet de 90']];

  /** Everything that the screens keep for the leader and the administrators: who can do it in the database. */
  async function reserved() {
    const found = {};
    const ask = async (what, ...asked) => {
      found[what] = [];
      for (const role of Object.keys(people)) if (await can(role, ...asked)) found[what].push(role);
    };
    for (const [table, [, next, change]] of Object.entries(tables)) {
      await ask(`${table}: criar`, ...insertion(table, next));
      await ask(`${table}: mudar`, `update ${table} set ${change} where company_id = $1`, [company]);
      await ask(`${table}: excluir`, `delete from ${table} where company_id = $1`, [company]);
    }
    await query('delete from bank_reconciliation_settings');
    await ask('automação: criar', ...insertion('bank_reconciliation_settings', {safe_auto_reconcile_enabled: true}));
    await add('bank_reconciliation_settings', {safe_auto_reconcile_enabled: true});
    // As the app does it: both the insertion and the change have to be allowed.
    await ask('automação: mudar', `insert into bank_reconciliation_settings (company_id, minimum_auto_score) values ($1, 95)
      on conflict (company_id) do update set minimum_auto_score = 95, updated_by = auth.uid()`, [company]);
    await ask('automação: conciliar', ...mode('automatic', settled));
    await ask('automação: gravar direto', ...insertion('bank_reconciliations', {...automatic, transaction_id: settled}));
    await ask('automação: mudar direto', 'update bank_reconciliations set statement_amount = 5, created_by = auth.uid() where id = $1', [done]);
    await ask('IA: preparar', 'select get_ai_transaction_context($1)', [company]);
    await ask('IA: propor', ...propose);
    await ask('IA: criar com tags', 'select create_transaction_with_tags($1, $2, $3, $4, $5, $6, p_tag_ids => $7::uuid[])', [company, 'expense', 'Internet', 90, '2026-12-20', 'pending', `{${tag}}`]);
    return found;
  }
  /** What a member works with every day, the team and the company, and what everyone reads: the file changes none of it. */
  async function open() {
    const found = {};
    const ask = async (what, ...asked) => {
      found[what] = [];
      for (const role of Object.keys(people)) if (await can(role, ...asked)) found[what].push(role);
    };
    await ask('lançar', ...insertion('transactions', {type: 'expense', description: 'Água', amount: 10, due_date: '2026-12-10'}));
    await ask('mudar lançamento', 'update transactions set amount = 5 where id = $1', [light]);
    // Its tags and attachments go with it.
    await ask('excluir lançamento', 'delete from transactions where id = $1', [light]);
    await ask('conciliar', ...mode('manual', settled));
    await ask('mudar cadastro', 'update financial_accounts set name = $2 where id = $1', [account, 'Caixa']);
    await ask('excluir categoria', `delete from categories where company_id = $1 and name <> 'Energia'`, [company]);
    await ask('definir orçamento', ...insertion('financial_budgets', {period_start: '2026-12-01', scope: 'category', category_id: category, amount: 100}));
    await ask('definir meta', ...insertion('financial_goals', {period_start: '2026-12-01', kind: 'revenue', amount: 100}));
    await ask('mudar empresa', 'update companies set name = $2 where id = $1', [company, 'Oficina nova']);
    await ask('convidar', `select invite_company_member($1, 'convite@example.invalid', 'member')`, [company]);
    await ask('mudar papel', `select update_company_member_role($1, $2, 'member')`, [company, people.viewer]);
    await ask('tirar da equipe', 'select remove_company_member($1, $2)', [company, people.viewer]);
    for (const table of [...Object.keys(tables), 'bank_reconciliation_settings']) await ask(`ler ${table}`, `select 1 from ${table} where company_id = $1`, [company]);
    return found;
  }
  const expected = (found, who) => Object.fromEntries(Object.keys(found).map(what => [what, who]));

  const before = await reserved(), work = await open();
  assert.deepEqual(before, expected(before, ['owner', 'admin', 'member']), 'antes do arquivo');
  const sources = `select proname, pg_get_functiondef(oid) as source, proacl::text as acl from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f' order by proname, oid`;
  const functions = await query(sources);

  const ready = [{resultado: 'Pronto: só líder e administradores mudam conexões, regras, tags, anexos e a criação por IA.'}];
  assert.deepEqual(await migrate([file]), ready);
  const after = await reserved();
  assert.deepEqual(after, expected(after, ['owner', 'admin']), 'depois do arquivo');
  assert.deepEqual(await open(), work);
  assert.deepEqual(work['ler transaction_tags'], ['owner', 'admin', 'member', 'viewer']);
  for (const what of ['lançar', 'mudar lançamento', 'excluir lançamento', 'conciliar', 'mudar cadastro', 'excluir categoria', 'definir orçamento', 'definir meta']) assert.deepEqual(work[what], ['owner', 'admin', 'member'], what);
  for (const what of ['mudar empresa', 'convidar', 'mudar papel', 'tirar da equipe']) assert.deepEqual(work[what], ['owner', 'admin'], what);
  passed(`${Object.keys(after).length} mudanças reservadas: antes o Membro fazia todas pelo banco, agora nenhuma; Líder e Administrador fazem todas`);
  passed('o trabalho do Membro continua: lançar, mudar, excluir, conciliar, cadastros, planejamento, e toda a leitura; equipe e empresa seguem com Líder e Administrador');

  // Nothing else of the functions changed, nor who may call them.
  const changed = (await query(sources)).filter(({proname, source, acl}) => {
    const was = functions.find(one => one.proname === proname && one.source.split('\n')[0] === source.split('\n')[0]);
    if (!was) return proname !== 'check_automatic_reconciliation';
    assert.equal(acl, was.acl, proname);
    if (was.source === source) return false;
    assert.equal(source, was.source.replace('can_manage_company', 'can_admin_company'), proname);
    return true;
  });
  assert.deepEqual(changed.map(({proname}) => proname), ['create_transaction_with_tags', 'execute_ai_action', 'get_ai_transaction_context', 'propose_ai_action']);

  // Pasted again, and over a policy that someone left there.
  await query('create policy "left behind" on transaction_tags for all using (can_manage_company(company_id))');
  assert.equal(await can('member', ...insertion('transaction_tags', {name: 'fixas'})), true);
  assert.deepEqual(await migrate([file]), ready);
  assert.deepEqual(await reserved(), after);
  passed('arquivo: pode ser colado de novo, e só muda a pergunta de quem está pedindo');

  // Nobody writes in another company, nor takes a row there.
  for (const role of ['owner', 'admin', 'member']) {
    assert.equal(await can(role, ...insertion('bank_connections', {company_id: elsewhere, provider_item_id: 'x', institution_name: 'X'})), false);
    assert.equal(await can(role, 'update transaction_tags set company_id = $1 where id = $2', [elsewhere, other]), false);
  }

  // What was proposed while administrator is not confirmed after leaving the role, but can be cancelled.
  const [{id: proposal}] = await act('admin', `${propose[0]} as id`, propose[1]);
  await query(`update company_members set role = 'member' where user_id = $1`, [people.admin]);
  await assert.rejects(act('admin', 'select execute_ai_action($1)', [proposal]), /^error: Not authorized|Not authorized/);
  assert.deepEqual(await query('select status from ai_action_logs where id = $1', [proposal]), [{status: 'proposed'}]);
  await act('admin', 'select cancel_ai_action($1)', [proposal]);
  assert.deepEqual(await query('select status from ai_action_logs where id = $1', [proposal]), [{status: 'cancelled'}]);
  await query(`update company_members set role = 'admin' where user_id = $1`, [people.admin]);
  const [{id: again}] = await act('admin', `${propose[0]} as id`, propose[1]);
  const [{result}] = await act('admin', 'select execute_ai_action($1) as result', [again]);
  assert.equal(result.success, true, JSON.stringify(result));
  assert.deepEqual(await query('select tag_id from transaction_tag_links where transaction_id = $1', [result.entity_id]), [{tag_id: tag}]);
  passed('IA: quem deixou de ser Administrador não confirma a proposta antiga, mas ainda cancela');

  // The rules of the database act for the member where the member cannot: a part of a bill keeps its tags.
  const [{at}] = await query('select updated_at::text as at from transactions where id = $1', [light]);
  const [{id: part}] = await act('member', 'select settle_transaction($1, $2, gen_random_uuid(), $3, $4, 40, true) as id', [light, at, '2026-12-10T12:00:00Z', account]);
  assert.deepEqual(await query('select tag_id from transaction_tag_links where transaction_id = $1', [part]), [{tag_id: tag}]);
  await act('owner', 'update bank_connection_accounts set local_account_id = $1 where id = $2', [account, outside]);
  const till = (await add('financial_accounts', {name: 'Caixa', kind: 'cash'}, 'member')).id;
  await act('owner', 'update bank_connection_accounts set local_account_id = $1 where id = $2', [till, outside]);
  await act('member', 'delete from financial_accounts where id = $1', [till]);
  assert.deepEqual(await query('select local_account_id from bank_connection_accounts where id = $1', [outside]), [{local_account_id: null}]);
  await act('member', 'delete from transactions where id = $1', [light]);
  assert.deepEqual(await query('select 1 from transaction_attachments'), []);
  passed('Membro: a parte de uma conta leva as tags, e excluir uma conta ou um lançamento desfaz os vínculos');

  // The invitations. Before the file, an administrator invites again who the leader wants as administrator, and cancels it.
  const invitations = '20261230210000_admin_invitations.sql', guest = 'convite@example.invalid';
  const invite = async (role, as, email = guest) => (await act(role, 'select invite_company_member($1, $2, $3) as id', [company, email, as]))[0].id;
  const cancel = (role, id) => act(role, 'select cancel_company_invitation($1)', [id]);
  const waiting = () => query('select id, role, status, invited_by from team_invitations where lower(trim(email)) = $1 order by created_at', [guest]);
  // In the order they were written: two of them can have the same time.
  const told = async () => (await query(`select action, changes ->> 'role' as role from audit_logs where entity_type = 'team_invitation' order by ctid`)).map(({action, role}) => `${action} ${role}`);
  let one = await invite('owner', 'admin');
  assert.equal(await invite('admin', 'member', ' Convite@Example.invalid '), one);
  await cancel('admin', one);
  assert.deepEqual(await waiting(), [{id: one, role: 'member', status: 'cancelled', invited_by: people.admin}], 'o defeito, antes do arquivo');
  await query('delete from team_invitations'); await query(`delete from audit_logs where entity_type = 'team_invitation'`);

  const untouched = `${sources.replace('where', `where proname not in ('invite_company_member', 'cancel_company_invitation') and`)}`;
  const others = await query(untouched), access = `select proname, proacl::text as acl, prosecdef, proconfig from pg_proc where proname in ('invite_company_member', 'cancel_company_invitation') order by 1`;
  const allowed = await query(access), routine = await open();
  for (let time = 0; time < 2; time++) assert.deepEqual(await migrate([invitations]), [{resultado: 'Pronto: só o líder muda o convite de um administrador, e um convite já aceito não é cancelado.'}]);
  assert.deepEqual([await query(untouched), await query(access)], [others, allowed]);
  assert.deepEqual(await open(), routine);

  one = await invite('owner', 'admin');
  const chosen = [{id: one, role: 'admin', status: 'pending', invited_by: people.owner}];
  const reserve = /Only the owner can manage administrator invitations/;
  for (const as of ['member', 'viewer']) for (const email of [guest, ' Convite@Example.invalid ']) await assert.rejects(invite('admin', as, email), reserve);
  await assert.rejects(invite('admin', 'admin'), /Only the owner can invite administrators/);
  await assert.rejects(cancel('admin', one), reserve);
  for (const role of ['member', 'viewer', 'outsider']) { await assert.rejects(invite(role, 'viewer'), /Not authorized/); await assert.rejects(cancel(role, one), /Not authorized/); }
  assert.deepEqual([await waiting(), await told()], [chosen, ['invited admin']], 'recusado, nada muda nem fica na auditoria');
  passed('convite de Administrador: só o Líder muda ou cancela, também quando o Administrador convida o mesmo e-mail de novo');

  // The leader changes it as before; one that is not of an administrator is of both.
  assert.equal(await invite('owner', 'viewer'), one);
  assert.equal(await invite('admin', 'member'), one);
  assert.deepEqual(await waiting(), [{id: one, role: 'member', status: 'pending', invited_by: people.admin}]);
  assert.equal(await invite('owner', 'admin'), one);
  await cancel('owner', one); await cancel('owner', one);
  assert.deepEqual(await told(), ['invited admin', 'invited viewer', 'invited member', 'invited admin', 'invitation_cancelled admin']);
  // Cancelled, it holds nobody: the administrator invites, and cancels it.
  const two = await invite('admin', 'viewer');
  assert.notEqual(two, one);
  await cancel('admin', two);
  // The same e-mail waits in each company by itself.
  await act('outsider', `select invite_company_member($1, $2, 'admin')`, [elsewhere, guest]);
  const three = await invite('admin', 'member');

  // Accepted, it is not cancelled: the person is in the team, and goes on there.
  const arrived = '66666666-6666-4666-8666-666666666666';
  await query('insert into auth.users (id, email) values ($1, $2)', [arrived, guest]);
  await as(arrived, tx => tx.query('select accept_my_company_invitations()'));
  const trail = await told();
  for (const role of ['owner', 'admin']) await assert.rejects(cancel(role, three), /Invitation was already accepted/);
  await assert.rejects(invite('admin', 'viewer'), /already a member of the company/);
  assert.deepEqual([await query('select role from company_members where company_id = $1 and user_id = $2', [company, arrived]), (await waiting()).find(({id}) => id === three).status, await told()], [[{role: 'member'}], 'accepted', trail]);
  await query('delete from company_members where user_id = $1', [arrived]);
  passed('convites: o Líder muda como antes, o cancelado não prende o e-mail, e o já aceito não é dito como cancelado');

  // The function that talks to the bank, on the same database, with the provider and its keys made up.
  const answer = await createApi(database, unknown), asked = [];
  let serve;
  globalThis.Deno = {
    env: {get: name => ({PLUGGY_CLIENT_ID: 'fixture', PLUGGY_CLIENT_SECRET: 'fixture', SUPABASE_URL: 'https://valora-ui-test.invalid', SUPABASE_ANON_KEY: 'fixture'})[name]},
    serve: handler => { serve = handler; },
  };
  globalThis.fetch = async (address, {method = 'GET', headers = {}, body} = {}) => {
    const url = new URL(address);
    if (url.hostname === 'api.pluggy.ai') {
      asked.push(url.pathname);
      return Response.json({'/auth': {apiKey: 'fixture'}, '/connect_token': {accessToken: 'fixture'}, '/accounts': {results: [{id: 'nova', type: 'BANK', name: 'Poupança', number: '12345'}]}, '/v2/transactions': {results: []}}[url.pathname]
        ?? {id: 'item', status: 'UPDATED', connector: {id: 1, name: 'Banco'}});
    }
    assert.equal(url.hostname, 'valora-ui-test.invalid');
    const known = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
    const given = await answer({url: () => address, method: () => method, headers: () => known, postDataJSON: () => body && JSON.parse(body)}, people[known.authorization.slice(7)]);
    return new Response(given.status === 204 ? null : JSON.stringify(given.json ?? null), {status: given.status ?? 200});
  };
  console.error = () => undefined;
  await import(new URL('../supabase/functions/open-finance/index.ts', import.meta.url));
  const call = async (role, body) => {
    asked.length = 0;
    const reply = await serve(new Request('https://valora-ui-test.invalid', {method: 'POST', headers: {Authorization: `Bearer ${role}`}, body: JSON.stringify({companyId: company, ...body})}));
    return [reply.status, await reply.json()];
  };
  const requests = [{action: 'connect-token'}, {action: 'connect-token', itemId: 'item'}, {action: 'register-item', itemId: 'item'}, {action: 'sync', connectionId: bank}];
  for (const role of ['member', 'viewer', 'outsider']) for (const body of requests) {
    assert.deepEqual(await call(role, body), [403, {error: 'Você não tem permissão para gerenciar conexões bancárias nesta empresa.'}], `${role} ${body.action}`);
    assert.deepEqual(asked, [], 'o provedor nem é chamado');
  }
  for (const role of ['owner', 'admin']) for (const body of requests) assert.equal((await call(role, body))[0], 200, `${role} ${body.action}`);
  assert.equal((await query(`select count(*)::int as total from bank_sync_runs where status = 'success'`))[0].total, 4);
  assert.equal((await call('viewer', {action: 'config'}))[1].configured, true);
  passed('Open Finance: só Líder e Administrador conectam e sincronizam, e para os outros o banco nem é chamado');
  assert.deepEqual(unknown, []);
  console.log(JSON.stringify({ok: true, results}, null, 2));
} finally {
  await db.close();
}
