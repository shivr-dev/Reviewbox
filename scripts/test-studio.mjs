import { build } from 'esbuild';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
const bundle = await build({
  stdin: {
    contents: `
export * from './supabase/functions/review-studio/workbench'
export * from './supabase/functions/review-studio/index'
export * from './lib/exam-examples'
export * from './lib/learning-example'
`,
    resolveDir: process.cwd(),
  },
  format: 'esm',
  platform: 'browser',
  bundle: true,
  write: false,
  minify: true,
});
globalThis.Deno = {
  env: { get: () => 'https://test.invalid' },
  serve: () => {},
};
const m = await import(
  'data:text/javascript;base64,' +
    Buffer.from(bundle.outputFiles[0].contents).toString('base64')
).catch((e) => {
  throw Error(e.message);
});
const discovery = await (
  await m.handler(
    new Request(
      'https://test.invalid/functions/v1/review-studio/.well-known/openid-configuration',
    ),
  )
).json();
assert.equal(discovery.authorization_endpoint, discovery.issuer + '/authorize');
assert.deepEqual(discovery.scopes_supported, ['studio']);
assert.deepEqual(discovery.subject_types_supported, []);
assert.deepEqual(discovery.id_token_signing_alg_values_supported, []);
assert.deepEqual(
  await (await m.handler(new Request(discovery.jwks_uri))).json(),
  { keys: [] },
);
const pack = m.IMPORT_EXAMPLE;
const writes = (p) => p.changes.map((c) => c.after);
const original = await m.propose([], { action: 'pack', document: pack });
const rows = JSON.parse(JSON.stringify(writes(original)));
assert.equal(original.requires_delete, false);
const id = pack.questions[0].id;
const patch = {
  action: 'patch',
  packId: pack.manifest.id,
  baseVersion: pack.manifest.version,
  version: '1.0.1',
  edits: [{ id, fields: { explanation: '补充说明' } }],
};
const changed = await m.propose(rows, patch);
assert.equal(changed.diff.filter((x) => x.kind === 'question').length, 1);
await assert.rejects(m.propose(rows, { ...patch, baseVersion: '0' }));
await assert.rejects(
  m.propose(rows, { ...patch, edits: [{ id, fields: { verified: true } }] }),
);
const removal = await m.propose(rows, { ...patch, action: 'remove_pack' });
assert(removal.requires_delete);
const applied = rows[0].updated_at;
const undo = await m.propose(
  rows,
  { action: 'rollback' },
  { ...original, applied },
);
assert(undo.requires_delete);
const examples = Object.values(m.EXAM_SKILL_EXAMPLES);
for (const exam of m.contract.exams) {
  const doc = examples.find((e) => e.exam === exam);
  const plan = await m.propose([], { action: 'ce', document: doc });
  assert(
    writes(plan).some(
      (w) => w.kind === 'job' && w.payload.kind === 'exam-paper',
    ),
  );
  assert(writes(plan).some((w) => w.kind === 'question'));
  const paper = writes(plan).find((w) => w.payload.kind === 'exam-paper');
  const first = writes(plan).find((w) => w.kind === 'question');
  const revised = await m.propose(writes(plan), {
    action: 'ce_revision',
    paperId: paper.id,
    edits: [{ id: first.id, fields: { explanation: 'A new explanation' } }],
  });
  assert(writes(revised).every((w) => w.id !== paper.id && w.id !== first.id));
}
const repaired = await m.doctor([], {
  text: JSON.stringify(pack).slice(0, -1) + ',}',
});
assert(repaired.repairedText);
const data = [
  ...rows,
  ...Array.from({ length: 5 }, (_, i) => ({
    kind: 'event',
    payload: {
      id: String(i),
      questionId: id,
      subject: 'math',
      nodeId: pack.knowledge[0].id,
      skillId: 'vertex',
      source: 'test',
      score: 0.4,
      difficulty: 2,
      occurredAt: new Date().toISOString(),
    },
  })),
];
assert.equal(m.analyze(data, { mode: 'transfer' }).focus[0].errors, 5);
assert.equal(
  m.read(data, { collection: 'mastery' }).items[0].skills[0].attemptCount,
  5,
);
const post = async (route, body, headers = {}) =>
  m.handler(
    new Request('https://test.invalid/' + route, {
      method: 'POST',
      body,
      headers,
    }),
  );
const rpc = JSON.stringify({
  jsonrpc: '2.0',
  id: 3,
  method: 'tools/call',
  params: { name: 'studio_read', arguments: { collection: 'results' } },
});
assert.equal((await post('mcp', rpc)).status, 401);
const hash = (s) => createHash('sha256').update(s).digest('base64url');
const verifier = 'x'.repeat(50),
  redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
const params = {
  client_id: 'reviewbox-studio',
  response_type: 'code',
  code_challenge_method: 'S256',
  code_challenge: hash(verifier),
  state: 'sample',
  redirect_uri,
};
for (const name of ['studio_connect', 'studio_status']) {
  const result = (
    await (
      await post(
        'mcp',
        JSON.stringify({ ...JSON.parse(rpc), params: { name, arguments: {} } }),
      )
    ).json()
  ).result;
  assert.equal(result.isError, true);
  const [challenge] = result._meta['mcp/www_authenticate'];
  for (const field of ['resource_metadata', 'error', 'error_description'])
    assert(challenge.includes(field + '="'));
}
assert.equal(
  (await post('register', JSON.stringify({ redirect_uris: [redirect_uri] })))
    .status,
  201,
);
assert.equal(
  (
    await post(
      'register',
      JSON.stringify({ redirect_uris: ['https://example.com/'] }),
    )
  ).status,
  400,
);
const authorize = (extra) =>
  m.handler(
    new Request(
      'https://test.invalid/authorize?' +
        new URLSearchParams({ ...params, ...extra }),
    ),
  );
assert.equal((await authorize({})).status, 302);
for (const arg of [
  { redirect_uri: 'https://example.com/' },
  { code_challenge_method: 'plain' },
  { resource: 'other' },
])
  assert.equal((await authorize(arg)).status, 400);
const db = [];
globalThis.fetch = async (url, init) => {
  if (url.endsWith('review_sync_status')) return Response.json({});
  if (url.endsWith('/auth/v1/user'))
    return Response.json({ id: '11111111-1111-4111-8111-111111111111' });
  const qs = new URL(url).searchParams;
  if (init.method === 'POST') {
    db.push(JSON.parse(init.body));
    return Response.json([]);
  }
  const match = db.filter((g) =>
    [...qs].every(
      ([k, v]) =>
        !v.startsWith('eq.') || k === 'revoked' || g[k] === v.slice(3),
    ),
  );
  if (init.method === 'PATCH')
    for (const g of match) Object.assign(g, JSON.parse(init.body));
  return Response.json(match);
};
const auth = await post(
  'web',
  JSON.stringify({ action: 'authorize', params, permissions: ['content'] }),
  { origin: 'https://shivr-dev.github.io', authorization: 'Bearer test' },
);
const code = new URL((await auth.json()).redirect).searchParams.get('code');
const exchange = (extra) =>
  post(
    'token',
    new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: params.client_id,
      redirect_uri,
      code,
      code_verifier: verifier,
      ...extra,
    }),
  );
assert.equal((await exchange({ code_verifier: 'z'.repeat(50) })).status, 400);
const pair = await (await exchange({})).json();
assert(pair.access_token);
assert.equal((await exchange({})).status, 400);
const denied = await post('mcp', rpc, {
  authorization: 'Bearer ' + pair.access_token,
});
assert.match((await denied.json()).result.content[0].text, /records/);
const rotate = {
  grant_type: 'refresh_token',
  refresh_token: pair.refresh_token,
};
assert.equal((await exchange(rotate)).status, 200);
assert.equal((await exchange(rotate)).status, 400);
assert.equal(
  (await post('mcp', rpc, { authorization: 'Bearer ' + pair.access_token }))
    .status,
  401,
);
console.log(
  'Studio OK: pack, patch, conflicts, removal, undo, five CE formats, repair, evidence, OAuth, permissions, rotation',
);
