import { generateVerified } from './ai-client';
import { VARIANT_FAILURE } from './generation-format';
import { autoVariantPrefix, nextVariantTarget, variantJobId } from './automatic-variants';
import { distinctSprintQuestion } from './sprint-evidence';
import type { LocalRecord, Question } from './model';
import { assertWritable, currentNamespace, database, loadData } from './store';

const leaseId = 'navi-variant-worker';
const timeout = 150_000;
const retryDelay = 5 * 60_000;

function stored(ns: string, id: string, kind: LocalRecord['kind'], payload: unknown) {
  return { id, kind, payload, namespace: ns, key: ns + '/' + id, deleted: false, updated_at: new Date().toISOString() };
}

export async function prepareAutomaticVariant(ns: string, signal: AbortSignal) {
  if (signal.aborted || currentNamespace() !== ns) return false;
  const data = await loadData(ns);
  const target = data.settings.assistantAi !== false && nextVariantTarget(data);
  if (!target || signal.aborted || currentNamespace() !== ns) return false;
  const id = variantJobId(target.node.id);
  const db = await database();
  const recordKey = (key: string) => ns + '/' + key;
  const token = crypto.randomUUID();
  assertWritable(ns);
  const claim = db.transaction('records', 'readwrite');
  const [lease, previous] = await Promise.all([claim.store.get(recordKey(leaseId)), claim.store.get(recordKey(id))]);
  const last = previous?.payload;
  const now = Date.now();
  const attempt = last?.eventId === target.evidence.id ? last.attempt + 1 : 1;
  if (signal.aborted || currentNamespace() !== ns || lease?.payload.expiresAt > now ||
      last?.eligibleAt > now || attempt > 2) {
    await claim.done;
    return false;
  }
  await claim.store.put(stored(ns, leaseId, 'job', { id: leaseId, kind: leaseId, token, expiresAt: now + timeout + 15_000 }));
  await claim.done;

  let question: Question | undefined;
  let rejected = false;
  try {
    const generated = await generateVerified(target.node, target.skill, target.source.difficulty,
      '变式练习：保持原题考法，换用真正不同的情境或表示方式', [], () => {}, {
        transferFrom: target.source, transient: true,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      });
    const current = await loadData(ns);
    const stillNeeded = nextVariantTarget(current, Date.now(), target.node.id);
    if (current.settings.assistantAi !== false && stillNeeded?.source.id === target.source.id &&
        stillNeeded.source.version === target.source.version && !signal.aborted) {
      rejected = !generated.verified || generated.nodeId !== target.node.id ||
        generated.skillId !== target.skill.id || generated.subject !== target.source.subject ||
        generated.type !== target.source.type || !generated.prompt.trim() || !generated.answer.trim() ||
        ![...current.questions, ...(current.practiceVariants ?? [])].every(q => distinctSprintQuestion(generated, q));
      if (!rejected) question = { ...generated, id: autoVariantPrefix + crypto.randomUUID() };
    }
  } catch (error) {
    rejected = error instanceof Error && error.message === VARIANT_FAILURE;
    // Learning can continue. A later workspace refresh can retry once.
  }
  assertWritable(ns);
  const finish = db.transaction(['records', 'queue'], 'readwrite');
  const records = finish.objectStore('records');
  const currentLease = await records.get(recordKey(leaseId));
  if (currentLease?.payload.token !== token) {
    await finish.done;
    return false;
  }
  if (!signal.aborted && currentNamespace() === ns) {
    await records.put(stored(ns, id, 'job', {
      id, kind: 'navi-variant-job', eventId: target.evidence.id,
      attempt: question || rejected ? 2 : attempt,
      eligibleAt: question ? Date.now() : Date.now() + retryDelay,
    }));
    if (question) {
      const row = stored(ns, question.id, 'question', question);
      await records.put(row);
      await finish.objectStore('queue').put(row);
    }
  }
  await records.delete(recordKey(leaseId));
  await finish.done;
  return !!question && !signal.aborted && currentNamespace() === ns;
}
