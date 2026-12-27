import { z } from 'zod';
import {
  analyze,
  read,
  propose,
  doctor,
  check,
  contract,
} from './workbench.ts';
const url = Deno.env.get('SUPABASE_URL'),
  service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const issuer = url + '/functions/v1/review-studio',
  resource = issuer + '/mcp';
const origin = 'https://shivr-dev.github.io',
  page = origin + '/Reviewbox/?connect=studio';
// Client identity, consent and token audience stay separate from the model-independent tools.
const clients = new Map([
  [
    'reviewbox-studio',
    { redirect: 'https://chatgpt.com/connector_platform_oauth_redirect' },
  ],
]);
const metadata = {
  issuer,
  authorization_endpoint: issuer + '/authorize',
  token_endpoint: issuer + '/token',
  registration_endpoint: issuer + '/register',
  revocation_endpoint: issuer + '/revoke',
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  scopes_supported: ['studio'],
  authorization_response_iss_parameter_supported: true,
};
const challenge =
  'Bearer resource_metadata="' +
  issuer +
  '/.well-known/oauth-protected-resource", scope="studio", error="invalid_token", error_description="Sign in to Reviewbox to continue"';
const headers = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Headers':
    'authorization,content-type,mcp-protocol-version',
  'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
const respond = (value, status = 200, extra = {}) =>
  new Response(value == null ? null : JSON.stringify(value), {
    status,
    headers: { ...headers, ...extra },
  });
const base64 = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
const random = () => base64(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (s) =>
  base64(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)),
    ),
  );
const until = (seconds = 0) =>
  new Date(Date.now() + seconds * 1000).toISOString();
async function db(path, body?, method = body ? 'POST' : 'GET') {
  const r = await fetch(url + '/rest/v1/' + path, {
    method,
    headers: {
      apikey: service,
      Authorization: 'Bearer ' + service,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await r.json();
  if (!r.ok)
    throw Error(
      ['stale_preview', 'protected_record', 'clock_conflict'].includes(
        result?.message,
      )
        ? '内容已变化或受保护，请重新预览'
        : '请求未完成，请检查授权、同步状态或内容大小',
    );
  return result;
}
const one = async (...args) => {
  const [v] = await db(...args);
  check(v, '授权或记录已失效');
  return v;
};
const valid = () => '&revoked=eq.false&expires=gt.' + until();
function authorization(p) {
  check(
    clients.get(p.client_id)?.redirect === p.redirect_uri &&
      !!p.redirect_uri &&
      p.response_type === 'code' &&
      p.code_challenge_method === 'S256' &&
      /^[\w-]{43}$/.test(p.code_challenge ?? '') &&
      p.state &&
      p.state.length <= 2048 &&
      (!p.scope || p.scope === 'studio') &&
      (!p.resource || p.resource === resource),
    '无效的客户端、权限、回调或 PKCE 参数',
  );
}
async function token(p) {
  check(
    clients.has(p.client_id) &&
      (!p.resource || p.resource === resource) &&
      (!p.scope || p.scope === 'studio'),
    'invalid_client',
  );
  const first = p.grant_type === 'authorization_code';
  check(first || p.grant_type === 'refresh_token', 'invalid_grant');
  const key = first ? p.code : p.refresh_token;
  check(/^[\w-]{43}$/.test(key ?? ''), 'invalid_grant');
  let where =
    (first ? 'code_hash' : 'refresh_hash') +
    '=eq.' +
    (await hash(key)) +
    valid();
  if (first) {
    check(
      p.redirect_uri === clients.get(p.client_id).redirect &&
        /^[\w.~\-]{43,128}$/.test(p.code_verifier ?? ''),
      'invalid_grant',
    );
    where +=
      '&challenge=eq.' +
      (await hash(p.code_verifier)) +
      '&redirect_uri=eq.' +
      encodeURIComponent(p.redirect_uri);
  }
  const access_token = random(),
    refresh_token = random();
  await one(
    'studio_grants?' + where + '&select=id',
    {
      access_hash: await hash(access_token),
      refresh_hash: await hash(refresh_token),
      code_hash: null,
      challenge: null,
      access_until: until(1800),
      ...(first ? { expires: until(2592000) } : {}),
    },
    'PATCH',
  );
  return respond({
    access_token,
    refresh_token,
    expires_in: 1800,
    scope: 'studio',
    token_type: 'Bearer',
  });
}
const permission = z.enum(['content', 'records', 'write', 'delete']);
const uuid = z.string().uuid();
const cols = 'id,title,created,applied,cancelled,requires_delete,grant_id';
async function web(b, bearer) {
  const u = await fetch(url + '/auth/v1/user', {
    headers: { apikey: service, Authorization: 'Bearer ' + bearer },
  });
  if (!u.ok) return respond({ error: '请重新登录 Reviewbox' }, 401);
  const user = await u.json(),
    actor = uuid.parse(user.id),
    owner = 'owner_id=eq.' + actor;
  if (b.action === 'authorize') {
    const p = b.params;
    authorization(p);
    const perms = z.array(permission).min(1).max(4).parse(b.permissions);
    check(
      !perms.includes('write') || perms.includes('content'),
      '管理需要读取内容',
    );
    check(
      !perms.includes('delete') || perms.includes('write'),
      '删除需要管理权限',
    );
    const sync = await fetch(url + '/rest/v1/rpc/review_sync_status', {
      method: 'POST',
      headers: {
        apikey: service,
        Authorization: 'Bearer ' + bearer,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    check(sync.ok, '请先在 Reviewbox 完成一次账号同步');
    const code = random();
    await db('studio_grants?select=id', {
      owner_id: actor,
      permissions: perms,
      challenge: p.code_challenge,
      redirect_uri: p.redirect_uri,
      expires: until(180),
      code_hash: await hash(code),
    });
    return respond({
      redirect:
        p.redirect_uri +
        '?' +
        new URLSearchParams({ state: p.state, code, iss: issuer }),
    });
  }
  if (b.action === 'list') {
    return respond({
      plan: await db('rpc/studio_plan', { actor }),
      connections: await db(
        'studio_grants?' +
          owner +
          valid() +
          '&access_hash=not.is.null&select=id,permissions,created,expires&order=created.desc',
      ),
      history: await db(
        'studio_changes?' +
          owner +
          '&select=' +
          cols +
          '&order=created.desc&limit=50',
      ),
    });
  }
  const id = uuid.parse(b.id);
  const where = owner + '&id=eq.' + id;
  if (b.action === 'revoke')
    return respond(
      await one(
        'studio_grants?' + where + '&select=id',
        { revoked: true },
        'PATCH',
      ),
    );
  if (b.action === 'cancel')
    return respond(
      await one(
        'studio_changes?' + where + '&applied=is.null&select=id',
        { cancelled: true },
        'PATCH',
      ),
    );
  if (b.action === 'inspect') {
    const op = await one(
      'studio_changes?' + where + '&select=' + cols + ',changes',
    );
    return respond({
      ...op,
      changes: op.changes.filter(
        (c) =>
          c.kind !== 'job' ||
          ['exam-paper', 'exam-asset'].includes(c.after.payload.kind),
      ),
    });
  }
  if (b.action === 'apply' && b.confirm === true)
    return respond({
      applied: await db('rpc/studio_apply', {
        actor,
        proposal: id,
        delete_confirmed: b.confirmDelete === true,
      }),
    });
  throw Error('无效操作');
}
const str = z.string().min(1).max(180);
const opt = str.optional(),
  obj = z.record(z.string(), z.unknown());
const search = {
  subject: opt,
  examId: opt,
  ce: z.enum(['all', 'SAT', 'ACT', 'DET', 'MAP', 'TOEFL']).optional(),
  lastRuns: z.number().int().min(1).max(30).optional(),
  limit: z.number().int().min(1).max(100).optional(),
};
const files = z.record(str, z.string()).optional();
const tools = {
  studio_connect: [
    'Connect or sign in to Reviewbox. Call this first for 登录、绑定账号、授权 or to reconnect. Opens the host OAuth prompt if needed.',
    z.strictObject({}),
  ],
  studio_status: [
    'Check account alias, plan, permissions and importer version',
    z.strictObject({}),
  ],
  studio_read: [
    'Read synced content or learning records. Use ce=all and lastRuns=3 for recent CE mistakes.',
    z.strictObject({
      ...search,
      collection: z.enum([
        'packs',
        'questions',
        'knowledge',
        'courses',
        'curriculum',
        'exams',
        'papers',
        'versions',
        'results',
        'runs',
        'attempts',
        'mistakes',
        'mastery',
      ]),
      id: opt,
      nodeId: opt,
      packId: opt,
      offset: z.number().int().min(0).optional(),
    }),
  ],
  studio_analyze: [
    'Study Optimizer, adaptive authoring, calibration, curriculum, coverage gaps and transfer checks',
    z.strictObject({
      ...search,
      mode: z.enum([
        'optimizer',
        'adaptive',
        'calibration',
        'curriculum',
        'coverage',
        'transfer',
      ]),
    }),
  ],
  studio_doctor: [
    'Audit installed pack or CE paper, debug JSON, suggest deterministic repairs without applying',
    z.strictObject({
      document: obj.optional(),
      packId: opt,
      paperId: opt,
      text: z.string().optional(),
      files,
    }),
  ],
  studio_preview: [
    'Save a 24-hour proposal. No content changes until the owner reviews and approves on Reviewbox. files maps CE asset paths to base64.',
    z.strictObject({
      action: z.enum([
        'pack',
        'ce',
        'ce_revision',
        'patch',
        'remove_pack',
        'rollback',
        'resume',
      ]),
      document: obj.optional(),
      files,
      packId: opt,
      paperId: opt,
      baseVersion: opt,
      version: opt,
      note: opt,
      edits: z.array(z.strictObject({ id: str, fields: obj })).optional(),
      remove: z.array(str).optional(),
      append: z.array(obj).optional(),
      nodes: z.array(obj).optional(),
      operationId: uuid.optional(),
    }),
  ],
  studio_history: [
    'Check saved previews and committed operations. Pass operationId for a specific result.',
    z.strictObject({ operationId: uuid.optional() }),
  ],
};
const definitions = Object.entries(tools).map(
  ([name, [description, schema]]) => {
    const inputSchema = z.toJSONSchema(schema, { target: 'draft-7' });
    delete inputSchema.$schema;
    const oauth = { type: 'oauth2', scopes: ['studio'] };
    const securitySchemes =
      name === 'studio_connect' ? [{ type: 'noauth' }, oauth] : [oauth];
    return {
      name,
      description,
      inputSchema,
      annotations: {
        readOnlyHint: name !== 'studio_preview',
        destructiveHint: false,
        openWorldHint: false,
      },
      securitySchemes,
      _meta: { securitySchemes },
    };
  },
);
async function records(owner, withEvents, withContent, writing) {
  const filter = [
    'kind.eq.exam',
    'and(kind.eq.job,payload->>kind.in.(exam-run,curriculum,pack-curriculum,course,exam-paper,pack-version' +
      (writing ? ',pack-version-part,pack-removal' : '') +
      '))',
  ];
  if (withEvents) filter.push('kind.eq.event');
  if (withContent)
    filter.push(
      'kind.in.(node,question,pack)',
      'and(kind.eq.job,payload->>kind.in.(exam-asset,exam-asset-chunk))',
    );
  const rows = [];
  for (;;) {
    const page = await db(
      'review_records?' +
        owner +
        '&select=id,kind,payload,updated_at,deleted&or=(' +
        filter.join(',') +
        ')&order=id.asc&limit=250&offset=' +
        rows.length,
    );
    rows.push(...page);
    if (page.length < 250) return rows;
    check(rows.length < 50000, '同步数据较大，请分批处理');
  }
}
async function call(grant, name, input) {
  const spec = Object.hasOwn(tools, name) && tools[name];
  check(spec, '未知工具');
  const a = spec[1].parse(input ?? {});
  const actor = grant.owner_id,
    owner = 'owner_id=eq.' + actor;
  const requireScope = (s) =>
    check(grant.permissions.includes(s), '需要重新授权 ' + s);
  if (name === 'studio_status' || name === 'studio_connect') {
    const version = await fetch(origin + '/Reviewbox/version.json', {
      signal: AbortSignal.timeout(3000),
    })
      .then((r) => r.json())
      .catch(() => null);
    return {
      ...contract,
      version,
      alias: actor.slice(0, 8),
      permissions: grant.permissions,
      membership: await db('rpc/studio_plan', { actor }),
      manage: page,
    };
  }
  if (name === 'studio_history') {
    requireScope('write');
    return db(
      'studio_changes?' +
        owner +
        '&select=' +
        cols +
        (a.operationId ? '&id=eq.' + a.operationId : '') +
        '&order=created.desc&limit=30',
    );
  }
  const history =
    name === 'studio_analyze' ||
    ['results', 'runs', 'attempts', 'mistakes', 'mastery'].includes(
      a.collection,
    );
  const content =
    name !== 'studio_read' ||
    !['results', 'runs', 'attempts', 'mistakes'].includes(a.collection);
  const writing = name === 'studio_preview';
  if (content) requireScope('content');
  if (history) requireScope('records');
  if (writing) requireScope('write');
  const generation = writing
    ? (
        await one(
          'review_sync_states?user_id=eq.' + actor + '&select=generation',
        )
      ).generation
    : null;
  if (writing && a.action === 'resume') {
    const id = uuid.parse(a.operationId);
    const where =
      owner +
      '&id=eq.' +
      id +
      '&applied=is.null&cancelled=eq.false&created=gt.' +
      until(-86400) +
      '&generation=eq.' +
      generation;
    const op = await one('studio_changes?' + where + '&select=' + cols);
    if (op.requires_delete) requireScope('delete');
    await one(
      'studio_changes?' + where + '&select=id',
      { grant_id: grant.id },
      'PATCH',
    );
    return {
      operationId: id,
      status: 'pending',
      review: page + '&change=' + id,
    };
  }
  if (name === 'studio_doctor' && !a.packId && !a.paperId) return doctor([], a);
  const rows = await records('user_id=eq.' + actor, history, content, writing);
  if (name === 'studio_read') return read(rows, a);
  if (name === 'studio_analyze') return analyze(rows, a);
  if (name === 'studio_doctor') return doctor(rows, a);
  const prior =
    a.action === 'rollback'
      ? await one(
          'studio_changes?' + owner + '&id=eq.' + uuid.parse(a.operationId),
        )
      : undefined;
  const { changes, base, title, requires_delete, diff, warnings } =
    await propose(rows, a, prior);
  if (requires_delete) requireScope('delete');
  const op = await one('studio_changes?select=id', {
    owner_id: actor,
    grant_id: grant.id,
    generation,
    changes,
    base,
    title,
    requires_delete,
  });
  return {
    operationId: op.id,
    title,
    status: 'pending',
    review: page + '&change=' + op.id,
    requires_delete,
    questions: Object.fromEntries(
      ['add', 'update', 'remove'].map((k) => [
        k,
        diff.filter((d) => d.kind === 'question' && d.op === k).length,
      ]),
    ),
    diff: diff.slice(0, 60),
    total: diff.length,
    warnings: warnings.slice(0, 15),
  };
}
export async function handler(req) {
  const path = new URL(req.url),
    route = path.pathname.split('/').at(-1);
  if (req.method === 'OPTIONS') return respond(null, 204);
  const bearer = req.headers
    .get('Authorization')
    ?.match(/^Bearer ([^ ]+)$/i)?.[1];
  try {
    if (route === 'oauth-protected-resource')
      return respond({
        resource,
        authorization_servers: [issuer],
        scopes_supported: ['studio'],
        bearer_methods_supported: ['header'],
      });
    if (route === 'oauth-authorization-server') return respond(metadata);
    // Path-based issuers behind the Functions gateway only control issuer-relative
    // discovery. MCP clients validate this fallback with the OIDC metadata schema.
    // We issue opaque OAuth tokens only. Never advertise openid or ID token support.
    if (route === 'openid-configuration')
      return respond({
        ...metadata,
        jwks_uri: issuer + '/jwks.json',
        subject_types_supported: [],
        id_token_signing_alg_values_supported: [],
      });
    if (route === 'jwks.json') return respond({ keys: [] });
    if (route === 'authorize') {
      const p = Object.fromEntries(path.searchParams);
      authorization(p);
      return respond(null, 302, {
        Location: page + '#' + new URLSearchParams(p),
      });
    }
    if (route === 'health') return respond(contract);
    if (req.method !== 'POST') return respond(null, 405, { Allow: 'POST' });
    if (Number(req.headers.get('content-length')) > 8500000)
      return respond({ error: 'too_large' }, 413);
    if (route === 'register') {
      // Idempotent registration of the one approved public client. Never accept arbitrary callback destinations.
      const registration = await req.json();
      const client_id = 'reviewbox-studio';
      const redirect = clients.get(client_id).redirect;
      if (
        registration.redirect_uris?.length !== 1 ||
        registration.redirect_uris[0] !== redirect
      )
        return respond({ error: 'invalid_redirect_uri' }, 400);
      if (
        registration.token_endpoint_auth_method &&
        registration.token_endpoint_auth_method !== 'none'
      )
        return respond({ error: 'invalid_client_metadata' }, 400);
      return respond(
        {
          client_id,
          redirect_uris: [redirect],
          token_endpoint_auth_method: 'none',
          grant_types: metadata.grant_types_supported,
          response_types: ['code'],
          scope: 'studio',
        },
        201,
      );
    }
    if (route === 'token')
      return await token(
        Object.fromEntries(new URLSearchParams(await req.text())),
      );
    if (route === 'revoke') {
      const h = await hash(
        new URLSearchParams(await req.text()).get('token') ?? '',
      );
      await db(
        'studio_grants?or=(access_hash.eq.' +
          h +
          ',refresh_hash.eq.' +
          h +
          ')&select=id',
        { revoked: true },
        'PATCH',
      );
      return respond({});
    }
    if (route === 'web') {
      if (!bearer || req.headers.get('origin') !== origin)
        return respond({}, 403);
      return await web(await req.json(), bearer);
    }
    if (route !== 'mcp') return respond({}, 404);
    const b = await req.json(),
      reply = (result) => respond({ jsonrpc: '2.0', id: b.id, result });
    if (b.jsonrpc !== '2.0' || !b.method)
      return respond(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid request' },
        },
        400,
      );
    if (b.method === 'initialize')
      return reply({
        protocolVersion: ['2025-03-26', '2025-06-18', '2025-11-25'].includes(
          b.params?.protocolVersion,
        )
          ? b.params.protocolVersion
          : '2025-11-25',
        serverInfo: { name: 'reviewbox-studio', version: contract.studio },
        capabilities: { tools: {} },
      });
    if (b.method.startsWith('notifications/')) return respond(null, 202);
    if (b.method === 'ping') return reply({});
    if (b.method === 'tools/list') return reply({ tools: definitions });
    if (b.method !== 'tools/call')
      return respond({
        jsonrpc: '2.0',
        id: b.id,
        error: { code: -32601, message: 'Method not found' },
      });
    const grant =
      bearer && /^[\w-]{43}$/.test(bearer)
        ? (
            await db(
              'studio_grants?access_hash=eq.' +
                (await hash(bearer)) +
                valid() +
                '&access_until=gt.' +
                until() +
                '&select=id,owner_id,permissions',
            )
          )[0]
        : null;
    // Mixed-auth entry point: ChatGPT reads the challenge from the tool result.
    if (!grant && ['studio_connect', 'studio_status'].includes(b.params?.name))
      return reply({
        isError: true,
        content: [
          {
            type: 'text',
            text: '请通过 ChatGPT 的连接按钮登录 Reviewbox 并选择权限。',
          },
        ],
        _meta: { 'mcp/www_authenticate': [challenge] },
      });
    if (!grant)
      return respond({ error: 'invalid_token' }, 401, {
        'WWW-Authenticate': challenge,
      });
    try {
      const value = await call(grant, b.params.name, b.params.arguments);
      return reply({
        content: [{ type: 'text', text: JSON.stringify(value) }],
      });
    } catch (e) {
      return reply({
        isError: true,
        content: [{ type: 'text', text: String(e.message).slice(0, 1500) }],
      });
    }
  } catch (e) {
    return respond(
      {
        error:
          route === 'token' ? 'invalid_grant' : String(e.message).slice(0, 200),
      },
      400,
    );
  }
}
Deno.serve(handler);
