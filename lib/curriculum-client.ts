import { assertWritable, currentNamespace, database } from './store';
import { blankCurriculum, createLearningEligibility, curriculumId, type Curriculum, type CurriculumState } from './learning-eligibility';
import type { Exam, LocalRecord, Node, Pack, Subject } from './model';

export function curriculumState(value: Curriculum): CurriculumState {
  const { phases, current, regime, nodes, packs, prerequisite, defaultPhaseIds } = value;
  return { phases, current, regime, nodes, packs, prerequisite, defaultPhaseIds };
}

/** A stage change and its undo snapshot are a single offline-syncable record. */
export async function saveCurriculum(subject: Subject, expectedRevision: string | undefined,
  state: CurriculumState, ns = currentNamespace(), undo = false,
  exception?: { examId: string; nodeIds: string[] }) {
  if (ns !== currentNamespace()) throw new Error('curriculum.conflict');
  assertWritable(ns);
  const db = await database();
  if (ns !== currentNamespace()) throw new Error('curriculum.conflict');
  assertWritable(ns);
  const tx = db.transaction(['records', 'queue'], 'readwrite');
  const id = curriculumId(subject), key = ns + '/' + id;
  const records = tx.objectStore('records');
  try {
    const stored = await records.get(key);
    if (stored && (stored.kind !== 'job' || stored.payload?.kind !== 'curriculum' || stored.payload.subject !== subject))
      throw new Error('curriculum.conflict');
    const existing: Curriculum | undefined = stored?.deleted ? undefined : stored?.payload;
    if (ns !== currentNamespace() || existing?.revision !== expectedRevision)
      throw new Error('curriculum.conflict');
    const next = undo ? existing?.undo : state;
    if (!next) return await tx.done;
    const ids = new Set(next.phases.map(p => p.id));
    if (ids.size !== next.phases.length || next.phases.some(p => !p.title.trim() || !p.term.trim() || !p.year.trim()) ||
      (next.current && !next.phases.some(p => p.id === next.current && !p.ended)))
      throw new Error('curriculum.invalid');
    const before = existing && curriculumState(existing);
    if (!undo && !exception?.nodeIds.length && before && JSON.stringify(before) === JSON.stringify(next)) return await tx.done;
    let payload: Curriculum = { ...next, id, kind: 'curriculum', subject, revision: crypto.randomUUID(),
      undo: undo ? undefined : before ?? blankCurriculum() };
    const finished = new Set(next.phases.filter(p => p.ended && before?.phases.some(old=>old.id===p.id&&!old.ended)).map(p=>p.id));
    if (!undo && finished.size) {
      const rows = (await records.getAll()).filter(r=>r.namespace===ns&&!r.deleted) as LocalRecord[];
      const nodes:Node[] = rows.filter(r=>r.kind==='node'&&r.payload.subject===subject).map(r=>r.payload);
      const packs:Pack['manifest'][] = rows.filter(r=>r.kind==='pack').map(r=>r.payload);
      const jobs = rows.filter(r=>r.kind==='job'&&r.id!==id).map(r=>r.payload);
      const eligibility = createLearningEligibility({nodes,packs,jobs:[...jobs,payload],events:[],
        settings:{dailyMinutes:20,name:'',surprise:false}}, {mode:'practice'});
      const archived = nodes.flatMap(node=>{
        const nextState=eligibility.state(node);
        return nextState.phaseId && finished.has(nextState.phaseId) && nextState.lifecycle==='archived' && !next.nodes[node.id]?.lifecycle
          ? [[node.id,{...next.nodes[node.id],archivedByPhase:nextState.phaseId}]] : [];
      });
      payload = {...payload,nodes:{...next.nodes,...Object.fromEntries(archived)}};
    }
    const examId = undo ? existing?.undoExam?.id : exception?.nodeIds.length ? exception.examId : undefined;
    if (examId) {
      const row = await records.get(ns+'/'+examId);
      const exam: Exam | undefined = row?.kind === 'exam' && !row.deleted ? row.payload : undefined;
      if (!exam || exam.subject!==subject || (!undo && (exam.result || exam.scheduleStatus==='cancelled')))
        throw new Error('curriculum.conflict');
      let scopeRule = exam.scopeRule;
      if (undo) {
        if (JSON.stringify(scopeRule)!==JSON.stringify(existing!.undoExam!.after)) throw new Error('curriculum.conflict');
        scopeRule=existing!.undoExam!.before;
      } else {
        const included=await Promise.all(exception!.nodeIds.map(nodeId=>records.get(ns+'/'+nodeId)));
        if (included.some(n=>n?.kind!=='node'||n.deleted||n.payload.subject!==subject)) throw new Error('curriculum.conflict');
        scopeRule={regime:exam.scope.length?'custom':'mixed',phaseIds:[],excluded:[],...exam.scopeRule,
          included:[...new Set([...(exam.scopeRule?.included??exam.scope),...exception!.nodeIds])]};
        if (scopeRule.excluded.some(id=>exception!.nodeIds.includes(id))) throw new Error('curriculum.conflict');
        payload.undoExam={id:examId,before:exam.scopeRule,after:scopeRule};
      }
      const update={...row,payload:{...exam,scopeRule},
        updated_at:new Date(Math.max(Date.now(),(Date.parse(row.updated_at)||0)+1)).toISOString()};
      if (ns!==currentNamespace()) throw new Error('curriculum.conflict');
      await records.put(update);
      await tx.objectStore('queue').put(update);
    }
    const row = { id, key, namespace: ns, kind: 'job', payload, deleted: false,
      updated_at: new Date(Math.max(Date.now(), (Date.parse(stored?.updated_at) || 0) + 1)).toISOString() };
    if (ns !== currentNamespace()) throw new Error('curriculum.conflict');
    await records.put(row);
    await tx.objectStore('queue').put(row);
    await tx.done;
  } catch (error) {
    try { tx.abort(); } catch {}
    await tx.done.catch(() => {});
    throw error;
  }
}
