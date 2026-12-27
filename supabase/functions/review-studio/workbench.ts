import { auditPack, normalizeRepeatedIssues } from '../../../lib/import-audit';
import { repairJsonCore } from '../../../lib/import-json-repair-core';
import { questionSchema, validatePack } from '../../../lib/importer';
import { parseExamPackage } from '../../../lib/exam-import';
import { previewPack, planPack, stable } from '../../../lib/pack-versions';
import { createLearningEligibility } from '../../../lib/learning-eligibility';
import { computeMastery, nodeMastery } from '../../../lib/engine';
import { QUESTION_TYPES } from '../../../lib/question-tools';
import { IMPORT_SKILL_VERSION } from '../../../lib/import-skill';

export const contract = {
  studio: '2.0.0',
  compatibility: 'Reviewbox 2.x',
  skill: IMPORT_SKILL_VERSION,
  schemaVersion: 1,
  types: QUESTION_TYPES.map((t) => t.id),
  exams: ['SAT', 'ACT', 'MAP', 'TOEFL', 'DET'],
  ce: 'flow + sectionsInline',
  pack: 'manifest + knowledge + questions',
};
export function check(ok: any, msg: string) {
  if (!ok) throw Error(msg);
}
const active = (rows, kind) =>
  rows.filter((r) => r.kind === kind && !r.deleted).map((r) => r.payload);
const recent = (a, b) => String(b.occurredAt).localeCompare(a.occurredAt);
function view(rows, a) {
  const nodes = active(rows, 'node'),
    jobs = active(rows, 'job'),
    packs = active(rows, 'pack'),
    exams = active(rows, 'exam');
  const exam = exams.find((e) => e.id === a.examId);
  check(!a.examId || exam, '找不到指定考试');
  const completed = jobs
    .filter(
      (j) =>
        j.kind === 'exam-run' &&
        j.status === 'complete' &&
        (!a.ce || a.ce === 'all' || j.exam === a.ce),
    )
    .sort((x, y) => String(y.completedAt).localeCompare(String(x.completedAt)))
    .slice(0, a.lastRuns ?? 3);
  const runs = new Set(completed.map((j) => j.id));
  const events = active(rows, 'event')
    .filter(
      (e) =>
        !e.voidedBy &&
        !e.learningEvidence?.suspect &&
        (!a.ce || runs.has(e.sessionId)) &&
        (!a.subject || e.subject === a.subject),
    )
    .sort(recent);
  const eligibility = createLearningEligibility(
    { nodes, jobs, packs, events, settings: { dailyMinutes: 30 } as any },
    { mode: exam ? 'sprint' : 'practice', exam },
  );
  const questions = active(rows, 'question');
  return {
    nodes,
    jobs,
    packs,
    exams,
    events,
    questions,
    eligibility,
    completed,
  };
}
export function read(rows, a) {
  const {
    nodes,
    jobs,
    packs,
    exams,
    events,
    questions,
    eligibility: g,
    completed,
  } = view(rows, a);
  const allowed = new Set(packs.find((p) => p.id === a.packId)?.questionIds);
  const all: any = {
    packs,
    questions: questions.filter((q) => !a.packId || allowed.has(q.id)),
    knowledge: nodes.map((n) => ({
      ...n,
      lifecycle: g.state(n).lifecycle,
      eligibility: g.node(n),
    })),
    courses: jobs
      .filter((j) => j.kind === 'course')
      .map(({ id, subject, title, nodeIds, sections }) => ({
        id,
        subject,
        title,
        nodeIds,
        sections: sections?.map((s) => s.title),
      })),
    curriculum: jobs.filter((j) =>
      ['curriculum', 'pack-curriculum'].includes(j.kind),
    ),
    exams: exams.map(
      ({ id, title, subject, scope, scopeRule, date, scheduleStatus }) => ({
        id,
        title,
        subject,
        scope,
        scopeRule,
        date,
        scheduleStatus,
      }),
    ),
    papers: jobs
      .filter((j) => j.kind === 'exam-paper')
      .map(({ id, title, exam, questions, status }) => ({
        id,
        title,
        exam,
        questions,
        status,
      })),
    results: exams.filter((e) => e.result),
    runs: completed.map(({ id, paperId, exam, completedAt, graded }) => ({
      id,
      paperId,
      exam,
      completedAt,
      graded,
    })),
    attempts: events,
    mistakes: events.filter((e) => e.score < 0.85),
    versions: jobs
      .filter(
        (j) =>
          j.kind === 'pack-version' && (!a.packId || j.packId === a.packId),
      )
      .map(({ id, version, at, counts, packId }) => ({
        id,
        version,
        at,
        counts,
        packId,
      })),
  };
  if (a.collection === 'mastery') {
    const m = computeMastery(nodes, events);
    all.mastery = nodes.map((n) => ({
      id: n.id,
      subject: n.subject,
      title: n.title,
      mastery: nodeMastery(n, m),
      skills: n.skills.map((s) => m[n.id + '::' + s.id]),
    }));
  }
  const list = all[a.collection].filter(
    (r) =>
      (!a.id || a.id === r.id) &&
      (!a.subject || r.subject === a.subject) &&
      (!a.nodeId || r.nodeId === a.nodeId),
  );
  const offset = a.offset ?? 0,
    items = list.slice(offset, offset + (a.limit ?? 20));
  return {
    total: list.length,
    items,
    next: offset + items.length < list.length ? offset + items.length : null,
  };
}
export function analyze(rows, a) {
  const {
    nodes,
    questions,
    events,
    exams,
    eligibility: g,
    completed,
  } = view(rows, a);
  const selected = nodes.filter(
    (n) => (!a.subject || n.subject === a.subject) && g.node(n).allowed,
  );
  const inScope = new Set(selected.map((n) => n.id));
  const pool = questions.filter(
    (q) => inScope.has(q.nodeId) && g.question(q).allowed,
  );
  const valid = events.filter((e) => inScope.has(e.nodeId));
  const average = (group) =>
    group.length
      ? Math.round(
          (100 * group.reduce((sum, e) => sum + e.score, 0)) / group.length,
        )
      : null;
  const byNode = selected
    .map((n) => {
      const qs = pool.filter((q) => q.nodeId === n.id),
        attempts = valid.filter((e) => e.nodeId === n.id);
      const first = new Map(),
        repeat = [];
      for (const e of [...attempts].reverse()) {
        if (e.usedHint || e.source === 'self') continue;
        if (first.has(e.questionId)) repeat.push(e);
        else first.set(e.questionId, e);
      }
      const fresh = average([...first.values()]),
        practiced = average(repeat);
      const misses = attempts.filter((e) => e.score < 0.85);
      const unseenSkills = n.skills
        .filter((s) => !qs.some((q) => q.skillId === s.id))
        .map((s) => s.title);
      const flags = [];
      if (!qs.length || unseenSkills.length) flags.push('缺少考法');
      if (repeat.length >= 2 && first.size < 3) flags.push('需要陌生题验证');
      if (first.size >= 3 && repeat.length >= 3 && practiced - fresh >= 20)
        flags.push('重复题表现高于首次独立作答');
      if (misses.length >= 2) flags.push('反复失分');
      return {
        id: n.id,
        title: n.title,
        attempts: attempts.length,
        questions: qs.length,
        unseenSkills,
        flags,
        fresh,
        practiced,
        distinct: first.size,
        errors: misses.length,
        evidence: misses.slice(0, 5).map((e) => ({
          eventId: e.id,
          questionId: e.questionId,
          skillId: e.skillId,
          score: e.score,
        })),
        priority: Math.round(
          (100 * (n.examWeight ?? 0.5) * (1 + misses.length)) /
            (2 + attempts.length),
        ),
      };
    })
    .sort((a, b) => b.priority - a.priority);
  const results = exams
    .filter((e) => e.result && (!a.subject || a.subject === e.subject))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);
  const difficulty = [1, 2, 3, 4, 5].map((level) => {
    const group = valid.filter(
      (e) => e.difficulty === level && e.source === 'test' && !e.usedHint,
    );
    const score = average(group);
    return {
      level,
      count: group.length,
      score,
      proposal:
        group.length < 5
          ? '证据不足'
          : score >= 85
            ? '增加迁移挑战'
            : score < 50
              ? '补基础后复测'
              : '维持难度',
    };
  });
  return {
    eligible: selected.length,
    sample: valid.length,
    ceRuns: a.ce ? completed.map((r) => r.id) : undefined,
    examResults: results.map((e) => ({
      id: e.id,
      date: e.date,
      subject: e.subject,
      percent: Math.round((100 * e.result.score) / e.result.maxScore),
      causes: e.review?.causes,
    })),
    difficulty,
    focus: byNode
      .filter((x) =>
        a.mode === 'coverage'
          ? x.unseenSkills.length
          : a.mode === 'transfer'
            ? x.flags.some((f) => /陌生|重复/.test(f))
            : a.mode === 'adaptive'
              ? x.errors
              : true,
      )
      .slice(0, a.limit ?? 25),
    note: '仅为相关性与出题建议。首次独立作答是新题表现的近似指标，不能证明迁移或提分。',
  };
}
function diagnosis(input) {
  const audit = auditPack(input);
  const issues = [...audit.issues, ...audit.rows.flatMap((x) => x.issues)];
  const seen = new Map();
  for (const q of input.questions ?? []) {
    const key = String(q?.prompt ?? '')
      .normalize('NFKC')
      .replace(/\s/g, '')
      .toLowerCase();
    if (!key) continue;
    if (seen.has(key))
      issues.push({
        path: q.id,
        message: '同题干，请比较 ' + seen.get(key),
        severity: 'notice',
      } as any);
    seen.set(key, q.id);
    if (q.options?.filter?.((o) => o === q.answer).length > 1)
      issues.push({
        path: q.id,
        message: '多个选项与答案相同',
        severity: 'block',
      } as any);
  }
  return {
    usable: audit.usable,
    blocking: issues.filter((i) => i.severity === 'block').length,
    count: issues.length,
    issues: issues.slice(0, 80),
  };
}
export function installed(rows, id) {
  const manifest = active(rows, 'pack').find((p) => p.id === id);
  check(
    manifest?.questionIds && manifest?.nodeIds,
    '缺少学习包或稳定清单，请先同步原包',
  );
  const lookup = new Map(
    rows.filter((r) => !r.deleted).map((r) => [r.id, r.payload]),
  );
  const get = (id) => {
    check(lookup.has(id), '缺少内容 ' + id);
    return lookup.get(id);
  };
  return {
    schemaVersion: 1,
    manifest,
    questions: manifest.questionIds.map(get),
    knowledge: manifest.nodeIds.map(get),
  };
}
export async function doctor(rows, a) {
  if (a.paperId) {
    const p = active(rows, 'job').find(
      (x) => x.kind === 'exam-paper' && x.id === a.paperId,
    );
    check(p, '找不到试卷');
    const byId = new Map(
      rows.filter((r) => !r.deleted).map((r) => [r.id, r.payload]),
    );
    const seen = new Map();
    return {
      items: Object.values(p.questions).map((id) => {
        const q: any = byId.get(id),
          task = q?.examTask,
          asset: any = byId.get(task?.audio);
        const duplicateOf = seen.get(q?.prompt);
        seen.set(q?.prompt, id);
        const missing =
          task?.audio &&
          (!asset || !asset.parts?.every((pid) => byId.get(pid)?.data));
        return {
          id,
          missingQuestion: !q,
          duplicateOf,
          missingExplanation: !q?.explanation,
          audio: missing
            ? '缺少音频分片'
            : asset
              ? '分片齐全，待试听'
              : task?.audioText
                ? '仅有朗读文本'
                : undefined,
        };
      }),
    };
  }
  const repair = a.text ? await repairJsonCore(a.text) : null;
  if (repair?.error) return { error: repair.error };
  const input = a.packId
    ? installed(rows, a.packId)
    : (repair?.value ?? a.document);
  check(input, '请提供学习包、试卷或原始 JSON');
  if (input.exam || input.manifest?.exam) {
    const result = await parseExamPackage(input, media(a.files));
    return {
      exam: result.paper.exam,
      count: result.questions.length,
      warnings: result.warnings,
    };
  }
  const proposed = {
    ...input,
    questions: input.questions?.map(normalizeRepeatedIssues),
  };
  return {
    original: diagnosis(input),
    normalized: diagnosis(proposed),
    syntax: repair?.changes,
    repairs: proposed.questions?.flatMap((q, i) =>
      stable(q) !== stable(input.questions[i])
        ? [{ index: i, question: q }]
        : [],
    ),
    repairedText: repair?.repaired ? repair.text : undefined,
  };
}
function media(files = {}) {
  return Object.fromEntries(
    Object.entries(files).map(([path, value]) => {
      check(
        !path.includes('..') &&
          !/^[\/\\]|:/.test(path) &&
          typeof value === 'string',
        '无效的媒体路径或编码',
      );
      const bytes = Uint8Array.from(atob(value as string), (c) =>
        c.charCodeAt(0),
      );
      if (/\.(wav|ogg|mp3|webm|m4a)$/i.test(path)) {
        const h = String.fromCharCode(...bytes.slice(0, 12));
        check(
          bytes.length >= 64 &&
            (/\.wav$/i.test(path)
              ? h.startsWith('RIFF') && h.endsWith('WAVE')
              : /\.mp3$/i.test(path)
                ? h.startsWith('ID3') ||
                  (bytes[0] === 255 && (bytes[1] & 224) === 224)
                : /\.ogg$/i.test(path)
                  ? h.startsWith('OggS')
                  : /\.m4a$/i.test(path)
                    ? h.includes('ftyp')
                    : bytes[0] === 26 && bytes[1] === 69),
          '音频文件头异常 ' + path,
        );
      }
      return [path, bytes];
    }),
  );
}

export function base(rows) {
  return Object.fromEntries(
    rows
      .filter(
        (r) =>
          ['node', 'question', 'pack'].includes(r.kind) ||
          (r.kind === 'job' &&
            [
              'pack-version',
              'pack-version-part',
              'pack-removal',
              'exam-paper',
              'exam-asset',
              'exam-asset-chunk',
              'exam-run',
            ].includes(r.payload.kind)),
      )
      .map((r) => [r.id, r.updated_at]),
  );
}
export async function propose(rows, a, prior?) {
  const now = new Date().toISOString();
  const current = new Map<string, any>(rows.map((r) => [r.id, r]));
  const jobs = active(rows, 'job'),
    packs = active(rows, 'pack');
  let writes = [],
    title = '',
    warnings = [],
    removed = false;
  if (a.action === 'rollback') {
    check(prior?.applied, '仅可撤销已应用的操作');
    title = '撤销 · ' + prior.title;
    writes = prior.changes.map(({ id, before, after }) => {
      const row = current.get(id);
      check(
        row &&
          Date.parse(row.updated_at) === Date.parse(prior.applied) &&
          stable(row.payload) === stable(after.payload) &&
          row.deleted === after.deleted,
        '已发生后续变更，请先核对 ' + id,
      );
      return before ?? { ...after, deleted: true };
    });
  } else if (a.action === 'ce_revision') {
    const source = jobs.find(
      (j) =>
        j.kind === 'exam-paper' && j.id === a.paperId && j.status === 'ready',
    );
    check(source && a.edits?.length, '请指定完整的原卷和题目修改');
    const paper = {
      ...structuredClone(source),
      id: 'import-exam:' + crypto.randomUUID(),
      createdAt: now,
      title: a.note || source.title + ' · 修订',
    };
    const add = (kind, payload) =>
      writes.push({
        id: payload.id,
        kind,
        payload,
        deleted: false,
        updated_at: now,
      });
    const assets = media(a.files);
    for (const { id, fields } of a.edits) {
      const slots = Object.keys(paper.questions).filter(
        (k) => paper.questions[k] === id,
      );
      const row = current.get(id);
      check(
        slots.length &&
          row?.kind === 'question' &&
          !row.deleted &&
          row.payload.examTask,
        '原卷题目不存在或重复',
      );
      check(
        Object.keys(fields).every((k) =>
          [
            'explanation',
            'rubric',
            'audioText',
            'audioFile',
            'solution',
            'diagram',
            'media',
          ].includes(k),
        ),
        '只能修订解析、评分、图形或音频',
      );
      const { audioFile, audioText, ...update } = fields;
      const task = { ...row.payload.examTask };
      if (audioText !== undefined) {
        check(
          typeof audioText === 'string' &&
            !!audioText.trim() &&
            audioText.length <= 20000,
          '请核对朗读文本',
        );
        task.audioText = audioText;
        delete task.audio;
      }
      if (audioFile) {
        check(
          typeof audioFile === 'string' &&
            /\.(wav|ogg|mp3|webm|m4a)$/i.test(audioFile) &&
            Object.hasOwn(assets, audioFile),
          '找不到音频',
        );
        const aid = paper.id + ':audio:' + writes.length,
          parts = [];
        const encoded = a.files[audioFile];
        for (let i = 0; i < encoded.length; i += 700000) {
          const part = aid + ':' + parts.length;
          parts.push(part);
          add('job', {
            id: part,
            kind: 'exam-asset-chunk',
            data: encoded.slice(i, i + 700000),
          });
        }
        const ext = audioFile.split('.').pop().toLowerCase();
        add('job', {
          id: aid,
          kind: 'exam-asset',
          parts,
          mime:
            'audio/' + (ext === 'mp3' ? 'mpeg' : ext === 'm4a' ? 'mp4' : ext),
        });
        task.audio = aid;
      }
      const q = questionSchema.parse({
        ...row.payload,
        ...update,
        id: paper.id + ':q:' + writes.length,
        examTask: task,
        verified: false,
        verification: undefined,
      });
      check(q.type !== 'subjective' || q.rubric?.length, '主观题需要评分规则');
      add('question', q);
      slots.forEach((k) => (paper.questions[k] = q.id));
    }
    title = paper.exam + ' · ' + paper.title;
    warnings.push('另存为修订卷，原卷及成绩不变。');
    add('job', paper);
  } else if (a.action === 'ce') {
    const ce = await parseExamPackage(a.document, media(a.files));
    title = ce.paper.exam + ' · ' + ce.paper.title;
    warnings = ce.warnings;
    check(!current.has(ce.paper.id), '试卷已存在，请修改版本或内容后另存');
    for (const payload of [
      ...ce.nodes,
      ...ce.questions,
      ...ce.assets,
      ce.paper,
    ]) {
      const kind = payload.kind
        ? 'job'
        : payload.prompt !== undefined
          ? 'question'
          : 'node';
      const old = current.get(payload.id);
      if (old) {
        check(
          kind === 'node' &&
            old.kind === kind &&
            !old.deleted &&
            old.payload.subject === payload.subject &&
            payload.skills.every((s) =>
              old.payload.skills.some((t) => s.id === t.id),
            ),
          '试卷 ID 冲突 ' + payload.id,
        );
        continue;
      }
      writes.push({
        kind,
        id: payload.id,
        payload,
        deleted: false,
        updated_at: now,
      });
    }
  } else {
    let input = a.document;
    if (a.action === 'patch' || a.action === 'remove_pack') {
      const source = installed(rows, a.packId);
      check(
        source.manifest.version === a.baseVersion,
        '基础版本已变化，请重新读取',
      );
      if (a.action === 'remove_pack') {
        const manifest = rows.find(
          (r) => r.kind === 'pack' && !r.deleted && r.payload.id === a.packId,
        );
        title = '移除学习包 · ' + source.manifest.title;
        writes = [
          manifest,
          ...source.questions
            .filter(
              (q) =>
                !packs.some(
                  (p) => p.id !== a.packId && p.questionIds?.includes(q.id),
                ),
            )
            .map((q) => current.get(q.id)),
        ].map((row) => ({ ...row, deleted: true }));
        warnings.push('保留共享题目、知识点及历史作答。');
      } else {
        const edits = new Map<string, any>(
          (a.edits ?? []).map((e) => [e.id, e.fields]),
        );
        const remove = new Set(a.remove ?? []);
        check(
          edits.size === (a.edits ?? []).length &&
            [...edits.keys(), ...remove].every((id) =>
              source.manifest.questionIds.includes(id),
            ) &&
            [...edits.keys()].every((id) => !remove.has(id)),
          '题号重复、冲突或不属于此包',
        );
        check(
          (a.append ?? []).every(
            (q) => !source.manifest.questionIds.includes(q.id),
          ),
          '已有题目请使用 edits',
        );
        input = {
          ...source,
          manifest: {
            ...source.manifest,
            version: a.version,
            changelog: a.note ?? 'Reviewbox Studio',
          },
          knowledge: [...source.knowledge, ...(a.nodes ?? [])],
          questions: [
            ...source.questions
              .filter((q) => !remove.has(q.id))
              .map((q) => {
                if (!edits.has(q.id)) return q;
                const fields = edits.get(q.id);
                check(
                  Object.keys(fields).every(
                    (k) =>
                      ![
                        'id',
                        'verified',
                        'verification',
                        'reviewStatus',
                        'examTask',
                        '_packRestore',
                      ].includes(k),
                  ),
                  '不能修改内部状态',
                );
                return { ...q, ...fields, id: q.id, version: a.version };
              }),
            ...(a.append ?? []),
          ],
        };
      }
    }
    if (!writes.length) {
      const audit = diagnosis(input);
      check(
        !audit.blocking,
        '校验未通过，请运行 studio_doctor。' +
          JSON.stringify(audit.issues.slice(0, 3)),
      );
      const pack = validatePack(input);
      check(
        pack.questions.length && pack.questions.every((q) => !q.examTask),
        '空包或包含考试专用题，请检查导入类型',
      );
      const preview = await previewPack(pack, rows);
      check(
        !preview.manifest ||
          (preview.manifest.version === a.baseVersion &&
            a.baseVersion !== pack.manifest.version),
        '更新需匹配 baseVersion 并指定新版本',
      );
      check(
        !jobs.some(
          (j) =>
            j.kind === 'pack-removal' &&
            j.packId === pack.manifest.id &&
            j.status === 'removed',
        ),
        '请先在 Reviewbox 恢复已移除的学习包',
      );
      const conflicts = preview.changes.filter((c) => c.conflict);
      check(
        !conflicts.length,
        '本地或共享内容冲突，已停止。' + conflicts.map((c) => c.id).join(', '),
      );
      removed = preview.changes.some((c) => c.action === 'remove');
      title = pack.manifest.title + ' · v' + pack.manifest.version;
      writes = planPack(preview, rows, Object.create(null), now).writes;
      warnings = audit.issues.map((i) => i.message);
    }
  }
  check(
    writes.length > 0 &&
      new Set(writes.map((w) => w.id)).size === writes.length,
    '没有变更或 ID 重复',
  );
  const changes = writes.map((w) => {
    const before = current.get(w.id) ?? null;
    check(!before || before.kind === w.kind, '记录类型冲突');
    check(
      w.id.length <= 160 &&
        new TextEncoder().encode(JSON.stringify(w.payload)).length < 1950000,
      '单条记录过大或 ID 过长',
    );
    if (w.kind === 'question') {
      if (
        before &&
        !before.deleted &&
        !w.deleted &&
        before.payload.reviewStatus === 'paused'
      )
        w.payload.reviewStatus = 'paused';
      check(
        !jobs.some(
          (j) =>
            j.kind === 'exam-paper' &&
            Object.values(j.questions ?? {}).includes(w.id) &&
            (!w.deleted || !writes.some((x) => x.id === j.id && x.deleted)),
        ),
        '试卷引用的题目不可覆盖，请另存新版试卷',
      );
    }
    if (w.deleted && w.payload.kind === 'exam-asset')
      check(
        !active(rows, 'question').some(
          (q) =>
            q.examTask?.audio === w.id &&
            !writes.some((x) => x.id === q.id && x.deleted),
        ),
        '其他试卷仍在使用这段音频',
      );
    if (w.deleted && w.payload.kind === 'exam-paper')
      check(
        !jobs.some((j) => j.kind === 'exam-run' && j.paperId === w.id),
        '试卷已有考试记录，不能移除',
      );
    if (w.deleted && ['question', 'node'].includes(w.kind)) {
      check(
        !packs.some(
          (p) =>
            p[w.kind === 'node' ? 'nodeIds' : 'questionIds']?.includes(w.id) &&
            !writes.some((x) => x.kind === 'pack' && x.payload.id === p.id),
        ),
        '其他包仍在引用 ' + w.id,
      );
      if (w.kind === 'node')
        check(
          !active(rows, 'question').some(
            (q) =>
              q.nodeId === w.id &&
              !writes.some((x) => x.id === q.id && x.deleted),
          ),
          '仍有题目引用 ' + w.id,
        );
    }
    return { id: w.id, kind: w.kind, before, after: w };
  });
  const visible = changes.filter(
    (x) => x.kind !== 'job' || x.after.payload.kind === 'exam-paper',
  );
  const diff = visible.map(({ id, kind, before, after }) => ({
    id,
    kind,
    op: after.deleted ? 'remove' : !before || before.deleted ? 'add' : 'update',
    fields: Object.keys({ ...before?.payload, ...after.payload }).filter(
      (k) => stable(before?.payload[k]) !== stable(after.payload[k]),
    ),
  }));
  return {
    changes,
    title,
    warnings,
    requires_delete: removed || writes.some((w) => w.deleted),
    base: base(rows),
    diff,
  };
}
