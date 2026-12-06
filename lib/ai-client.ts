import { apiFetch } from './runtime';
import { put, currentNamespace, loadData } from './store';
import { createLearningEligibility } from './learning-eligibility';
import { type Node, type Skill, type Question, type Grade } from './model';
import { VARIANT_FAILURE } from './generation-format';
import {
  attributesFor,
  conceptsFor,
  memoryFamily,
} from './learning-intelligence';
export type GenerationJob = {
  id: string;
  kind: 'generation';
  node: Node;
  skill: Skill;
  difficulty: number;
  style: string;
  previousErrors: string[];
  status: string;
  createdAt: string;
  question?: Question;
  solvers: any[];
  attempt: number;
  error?: string;
  questionType?: string;
  transferFrom?: Question;
  transferConcept?: string;
  rejectedQuestions?: { prompt: string; reason: string }[];
  /** Tutor previews run the same checks but do not install a question. */
  previewOnly?: boolean;
};
async function call(body: any, cancellation?: AbortSignal): Promise<any> {
  const timeout = AbortSignal.timeout(65000);
  const r = await apiFetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // Workers AI consumes validated semantic diagrams and textual rules, never base64 image payloads.
    body: JSON.stringify(body, (key, value) =>
      key === 'media' ? undefined : value,
    ),
    signal: cancellation ? AbortSignal.any([cancellation, timeout]) : timeout,
  });
  const v: any = await r.json();
  if (!r.ok)
    throw Object.assign(new Error(v.error ?? '题目生成暂时不可用'), {
      code: v.code,
      retryFeedback: v.retryFeedback,
    });
  return v;
}
export async function gradeAnswer(
  question: Question,
  answer: string,
): Promise<Grade> {
  return (await call({ action: 'grade', question, answer })).grade;
}
export async function proposeGradingRule(
  question: Question,
  policy?: import('./grading-rules').ScoringPolicy,
) {
  return (await call({ action: 'grading-rule', question, policy }))
    .rule as import('./grading-rules').GradingRule;
}
export async function resumeVerifiedJob(
  original: GenerationJob,
  progress: (s: string) => void,
  execution: { signal?: AbortSignal; transient?: boolean } = {},
): Promise<Question> {
  const job = { ...original, solvers: [...(original.solvers ?? [])] };
  if (job.status === 'failed' && job.attempt >= 2) job.attempt = 0;
  const originNamespace = currentNamespace();
  async function assertEligible() {
    execution.signal?.throwIfAborted();
    const data = await loadData(originNamespace);
    const eligibility = createLearningEligibility(data,{mode:'variant'});
    if (currentNamespace()!==originNamespace || !eligibility.node(job.node).allowed ||
      (job.transferFrom && !eligibility.question(job.transferFrom).allowed))
      throw new Error('当前知识不在出题范围内');
  }
  const persist = async (kind: 'job' | 'question', payload: any) => {
    if (!execution.transient) await put(kind, payload, payload.id, false, originNamespace);
  };
  const request = (body: any) => {
    execution.signal?.throwIfAborted();
    if (currentNamespace() !== originNamespace) throw new Error('学习账户已切换');
    return call(body, execution.signal);
  };
  try {
    await assertEligible();
    while (job.attempt < 2) {
      if (!job.question) {
        progress('正在准备练习');
        job.status = 'generating';
        await persist('job', job);
        let result;
        try {
          result = await request({
            action: 'generate',
            node: job.node,
            skill: job.skill,
            difficulty: job.difficulty,
            style: job.style,
            previousErrors: job.previousErrors,
            rejectedQuestions: job.rejectedQuestions,
            questionType: job.questionType ?? job.transferFrom?.type,
            transferFrom: job.transferFrom,
            transferConcept: job.transferConcept,
          });
        } catch (e) {
          const message = e instanceof Error ? e.message : '';
          if (
            (e as any)?.code === 'generation-format' ||
            /已丢弃|结构检查|评分点|内容不完整/.test(message)
          ) {
            progress(message);
            job.attempt++;
            job.rejectedQuestions = [
              ...(job.rejectedQuestions ?? []),
              { prompt: '', reason: (e as any)?.retryFeedback ?? message },
            ].slice(-4);
            await persist('job', job);
            continue;
          }
          throw e;
        }
        job.question = result.question;
        job.solvers = [];
        job.status = 'validating';
        await persist('job', job);
      }
      const q = job.question!;
      progress('正在核验题目');
      const count = job.node.subject === 'math' ? 3 : 1;
      const missing = Array.from({ length: count }, (_, i) => i).filter(
        (i) => !job.solvers[i],
      );
      const results = await Promise.allSettled(
        missing.map((i) =>
          request({ action: 'solve', question: q, slot: i + 1 }).then((v) => ({
            slot: i,
            solver: v.solver,
          })),
        ),
      );
      for (const result of results) {
        if (result.status === 'fulfilled')
          job.solvers[result.value.slot] = result.value.solver;
      }
      await persist('job', job);
      if (results.some((x) => x.status === 'rejected'))
        throw new Error('部分核验暂未完成，可以继续准备');
      const verdict = await request({
        action: 'judge',
        question: q,
        solvers: job.solvers,
        transferSource: job.transferFrom,
        transferConcept: job.transferConcept,
      });
      if (!verdict.pass) {
        job.attempt++;
        job.rejectedQuestions = [
          ...(job.rejectedQuestions ?? []),
          { prompt: q.prompt, reason: verdict.reason },
        ];
        job.status = 'rejected';
        job.question = undefined;
        job.solvers = [];
        await persist('job', job);
        continue;
      }
      execution.signal?.throwIfAborted();
      const ready: Question = {
        ...q,
        cognitiveAttributes: attributesFor(q, job.node),
        memoryFamily: memoryFamily(q, job.node),
        conceptIds: job.transferConcept
          ? [job.transferConcept]
          : conceptsFor(q, job.node),
        contextId: q.contextId ?? job.node.subject + ':' + q.variant,
        ...(job.transferFrom
          ? { transferFrom: job.transferFrom.id, tags: [...q.tags, '迁移挑战'] }
          : {}),
        verified: true,
        verification: {
          method:
            job.node.subject === 'math'
              ? '3 isolated solvers + judge'
              : 'independent review + judge',
          solverCount: count,
          at: new Date().toISOString(),
        },
      };
      await assertEligible();
      if(!job.previewOnly)await persist('question', ready);
      job.status = job.previewOnly?'preview':'ready';
      job.question = ready;
      await persist('job', job);
      return ready;
    }
    throw new Error(VARIANT_FAILURE);
  } catch (e) {
    job.status = 'failed';
    job.error = e instanceof Error ? e.message : '未完成';
    await persist('job', job);
    throw e;
  }
}
export async function generateVerified(
  node: Node,
  skill: Skill,
  difficulty: number,
  style: string,
  previousErrors: string[],
  progress: (s: string) => void,
  options: {
    questionType?: string;
    transferFrom?: Question;
    transferConcept?: string;
    previewOnly?: boolean;
    signal?: AbortSignal;
    transient?: boolean;
  } = {},
) {
  const { signal, transient, ...jobOptions } = options;
  const job: GenerationJob = {
    id: 'job:' + crypto.randomUUID(),
    kind: 'generation',
    ...jobOptions,
    node,
    skill,
    difficulty,
    style,
    previousErrors,
    status: 'generating',
    createdAt: new Date().toISOString(),
    solvers: [],
    attempt: 0,
  };
  return resumeVerifiedJob(job, progress, { signal, transient });
}
