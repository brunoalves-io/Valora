// JavaScript · the project's own migrations on a real Postgres, answering the built app · Node/PGlite
// PGlite is Postgres compiled to run inside Node. Nothing here reaches the network or a Supabase project.
import fs from 'node:fs/promises';
import path from 'node:path';

/** What a Supabase project already has before the first migration. */
const platform = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage; create schema extensions;
grant usage on schema public, auth, storage, extensions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as
  $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
grant execute on all functions in schema auth to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create function public.rls_auto_enable() returns void language sql as $$ select $$;`;

const operators = {eq: '=', neq: '<>', gte: '>=', lt: '<', lte: '<='};
const statuses = {'23505': 409, '23503': 409, '42501': 403};
const paging = ['order', 'limit', 'offset'], controls = ['select', 'columns', ...paging];
const orders = {asc: 'asc', desc: 'desc', nullsfirst: 'nulls first', nullslast: 'nulls last'};

/** `qaRequire` finds PGlite among the test tools, installed as docs/DESIGN_SYSTEM_PHASE1.md says. */
export async function createDatabase(qaRequire, root) {
  const {PGlite} = qaRequire('@electric-sql/pglite');
  const {pgcrypto} = qaRequire('@electric-sql/pglite/contrib/pgcrypto');
  const db = await PGlite.create({extensions: {pgcrypto}});
  const folder = path.join(root, 'supabase/migrations');
  await db.exec(platform);

  /** Runs whole files, as when they are pasted in the SQL editor. Returns the last result. */
  async function migrate(names) {
    let last;
    for (const name of names) last = (await db.exec(await fs.readFile(path.join(folder, name), 'utf8'))).at(-1);
    return last?.rows;
  }

  /** One request of the app: its own transaction, in the role and with the identity of who is signed in. */
  const as = (user, run) => db.transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({sub: user, role: 'authenticated'})]);
    await tx.exec('set local role authenticated');
    return run(tx);
  });

  return {db, as, migrate, names: (await fs.readdir(folder)).filter(name => name.endsWith('.sql')).sort()};
}

/**
 * Answers what the screens of verify-recurrences-and-closing.mjs ask of Supabase. Policies, triggers and messages are
 * the real ones. A request that this file does not know goes to `unknown`: the screen could hide its error.
 */
export async function createApi({db, as}, unknown) {
  const columns = {}, functions = {};
  for (const {name, column, type} of (await db.query(`
    select c.relname as name, a.attname as column, format_type(a.atttypid, a.atttypmod) as type
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped`)).rows)
    (columns[name] ??= {})[column] = type;
  for (const {name, ...details} of (await db.query(`
    select p.proname as name, p.proargnames as args, p.proretset as rows, t.typtype = 'c' as record, t.typname = 'void' as empty,
      (select array_agg(format_type(oid, null) order by place) from unnest(p.proargtypes::oid[]) with ordinality u(oid, place)) as types
    from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace`)).rows)
    functions[name] = details;

  const quote = name => {
    if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unexpected name: ${name}`);
    return `"${name}"`;
  };
  const fail = (status, code, message) => {
    if (/^(PGRST|XX|42883)/.test(code)) unknown.push(message); // 42883: a function called without one of its arguments
    return {status, json: {code, message, details: null, hint: null}};
  };

  return async function answer(request, user) {
    const url = new URL(request.url()), method = request.method(), called = url.pathname.includes('/rpc/');
    const name = url.pathname.split('/').pop(), sent = request.postDataJSON() ?? {};
    const prefer = request.headers().prefer ?? '';
    const values = [];
    // A list for an array of the database is written in its way: {"a","b"}.
    const bind = (value, type) => `$${values.push(Array.isArray(value) && type.endsWith('[]') ? `{${value.map(item => JSON.stringify(item)).join()}}` : value !== null && typeof value === 'object' ? JSON.stringify(value) : value === null ? null : String(value))}::text::${type}`;

    try {
      // It would answer these as if they had asked for something else.
      const wants = method === 'GET' ? /^(count=exact)?$/ : /^(return=(representation|minimal))?$/;
      const one = /pgrst\.object/.test(request.headers().accept ?? ''); // .single()
      const paged = method !== 'GET' && paging.some(key => url.searchParams.has(key));
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method) || (called && (method !== 'POST' || url.search)) || paged || !wants.test(prefer) || (one && method !== 'GET'))
        throw new Error(`Unexpected request: ${method} ${name}${url.search} ${prefer}`);
      return await as(user, async tx => {
        const read = async sql => (await tx.query(sql, values)).rows[0]?.result;
        if (called) {
          const known = functions[name];
          if (!known || Object.keys(sent).some(key => !known.args?.includes(key))) return fail(404, 'PGRST202', `Could not find the function public.${name}`);
          const args = Object.entries(sent).map(([key, value]) => `${quote(key)} => ${bind(value, known.types[known.args.indexOf(key)])}`);
          const call = `public.${quote(name)}(${args.join(', ')})`;
          if (known.empty) return await read(`select ${call}`), {status: 204};
          return {json: await read(known.rows ? `select coalesce(json_agg(r), '[]') as result from ${call} r` : known.record ? `select row_to_json(r) as result from ${call} r` : `select to_json(${call}) as result`)};
        }

        const known = columns[name];
        if (!known) return fail(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`);
        const column = key => {
          if (!known[key]) throw Object.assign(new Error(`Could not find the '${key}' column of '${name}' in the schema cache`), {code: 'PGRST204'});
          return `t.${quote(key)}`;
        };
        /** What is inside "or=(...)" and "and(...)": conditions divided by the commas that are in no other parentheses. */
        const group = (text, word) => `(${text.match(/(?:[^,()]|\([^()]*\))+/g).map(part => {
          const [, inner, content] = part.match(/^(and|or)\((.*)\)$/) ?? [];
          if (inner) return group(content, inner);
          const [, key, operator, value] = part.match(/^(\w+)\.(\w+)\.(.*)$/) ?? [];
          if (operator === 'is' && value === 'null') return `${column(key)} is null`;
          if (!operators[operator]) throw new Error(`Unexpected filter: ${part}`);
          return `${column(key)} ${operators[operator]} ${bind(value, known[key])}`;
        }).join(` ${word} `)})`;
        const {select = '*', order, limit = 1000, offset = 0} = Object.fromEntries(url.searchParams);
        const where = Array.from(url.searchParams).filter(([key]) => !controls.includes(key)).map(([key, filter]) => {
          if (key === 'or') return group(filter.slice(1, -1), 'or');
          if (filter === 'is.null') return `${column(key)} is null`;
          if (filter === 'not.is.null') return `${column(key)} is not null`;
          const [, operator, value] = filter.match(/^(\w+)\.([\s\S]*)$/);
          if (operator === 'in') return `${column(key)} in (${value.slice(1, -1).split(',').map(item => bind(item, known[key]))})`;
          if (!operators[operator]) throw new Error(`Unexpected filter: ${filter}`);
          return `${column(key)} ${operators[operator]} ${bind(value, known[key])}`;
        }).join(' and ') || 'true';

        // The one embedded read of these screens: the companies of who is signed in.
        if (name === 'company_members' && select.includes('company:'))
          return {json: await read(`select coalesce(json_agg(json_build_object('role', t.role, 'created_at', t.created_at, 'company', row_to_json(c))), '[]') as result from public.company_members t join public.companies c on c.id = t.company_id where ${where}`)};

        const list = select.split(',').map(key => key === '*' ? 't.*' : column(key)).join(', ');
        if (method === 'GET') {
          const by = order?.split(',').map(item => {
            const [key, ...how] = item.split('.');
            if (how.some(word => !orders[word])) throw new Error(`Unexpected order: ${item}`);
            return [column(key), ...how.map(word => orders[word])].join(' ');
          }).join(', ');
          const rows = await read(`select coalesce(json_agg(r), '[]') as result from (select ${list} from public.${quote(name)} t where ${where}${by ? ` order by ${by}` : ''} limit ${Number(limit)} offset ${Number(offset)}) r`);
          if (one) return rows.length === 1 ? {json: rows[0]} : fail(406, 'PGRST116', 'Cannot coerce the result to a single JSON object');
          const total = prefer.includes('count=exact') ? await read(`select count(*)::int as result from public.${quote(name)} t where ${where}`) : '*';
          return {json: rows, headers: {'access-control-expose-headers': 'content-range', 'content-range': `${rows.length ? `${offset}-${Number(offset) + rows.length - 1}` : '*'}/${total}`}};
        }

        const sentRows = [sent].flat();
        const written = [...new Set(sentRows.flatMap(Object.keys))];
        written.forEach(column);
        const record = method !== 'DELETE' && bind(sentRows, 'json');
        const source = `json_populate_recordset(null::public.${quote(name)}, ${record}) s`;
        const write = {
          POST: `insert into public.${quote(name)} as t (${written.map(quote)}) select ${written.map(key => `s.${quote(key)}`)} from ${source}`,
          PATCH: `update public.${quote(name)} t set ${written.map(key => `${quote(key)} = s.${quote(key)}`)} from ${source} where ${where}`,
          DELETE: `delete from public.${quote(name)} t where ${where}`,
        }[method];
        if (!prefer.includes('return=representation')) return await tx.query(write, values), {status: method === 'POST' ? 201 : 204};
        return {status: method === 'POST' ? 201 : 200, json: await read(`with r as (${write} returning ${list}) select coalesce(json_agg(r), '[]') as result from r`)};
      });
    } catch (error) {
      return fail(statuses[error.code] ?? 400, error.code ?? 'XX000', error.message);
    }
  };
}
