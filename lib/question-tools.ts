import { eligibleQuestions } from './learning-eligibility';
import type { Question, StudyData } from './model';
import { mapScore } from './map-model';
import {matchingAnswer} from './matching';
import { ADVANCED_QUESTION_TYPES, LEGACY_QUESTION_TYPES, advancedDefinition } from './question-registry';
import { inspectAdvancedContent, structuredTask } from './advanced-question-validation';
import { scoreAdvanced } from './advanced-grading';
export const QUESTION_TYPES = [...LEGACY_QUESTION_TYPES, ...ADVANCED_QUESTION_TYPES];
export const isPinyin = (q: Question) =>
  !q.advanced && (q.type === 'pinyin' ||
  q.variant === 'pinyin-to-hanzi' ||
  /根据拼音|看拼音/.test(q.prompt));
export function wrongQuestions(data: StudyData) {
  const latest = new Map<string, StudyData['events'][number]>();
  for (const e of data.events)
    if (
      !e.voidedBy &&
      (!latest.has(e.questionId) ||
        latest.get(e.questionId)!.occurredAt < e.occurredAt)
    )
      latest.set(e.questionId, e);
  return eligibleQuestions(data, data.questions, { mode: 'mistakes' }).filter((q) => {
    const e = latest.get(q.id);
    return q.reviewStatus !== 'paused' && e && e.score < 0.85;
  });
}
export function blindSpots(data: StudyData) {
  const wrong = new Set(wrongQuestions(data).map((q) => q.id));
  return eligibleQuestions(data, data.questions, { mode: 'today' }).filter(
    (q) =>
      wrong.has(q.id) &&
      data.events
        .filter((e) => !e.voidedBy && e.questionId === q.id)
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0]
        ?.predictedConfidence === 'sure',
  );
}
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/−/g, '-')
    .replace(/\s+/g, '');
function numberValue(s: string): number | null {
  const t = normalize(s)
    .replace(/^\$\$?|\$\$?$/g, '')
    .replace(/^\\\(|\\\)$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/\\(?:d|t)?frac\{([+-]?\d+)\}\{(\d+)\}/g, '$1/$2')
    .replace(/⁄/g, '/')
    .replace(/^[a-z]=/i, '')
    .replace(/,/g, '');
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(t)) return Number(t);
  const m = t.match(/^([+-]?\d+)\/(\d+)$/);
  return m && Number(m[2]) !== 0 ? Number(m[1]) / Number(m[2]) : null;
}
export function objectiveScore(q: Question, answer: string): number {
  if (q.examTask?.map) return mapScore(q, answer);
  if (structuredTask(q)) {
    const grade = scoreAdvanced(q, answer, objectiveScore);
    return grade && !grade.pending && grade.max ? grade.earned / grade.max : 0;
  }
  if (!answer.trim()) return 0;
  if (
    [
      'det_read_complete',
      'det_reading_sentences',
      'det_listening_complete',
    ].includes(q.examTask?.type ?? '')
  ) {
    try {
      const a = JSON.parse(answer),
        b = JSON.parse(q.answer);
      return Array.isArray(b) && b.length
        ? b.filter(
            (v: string, i: number) =>
              normalize(String(a[i] ?? '')) === normalize(v),
          ).length / b.length
        : 0;
    } catch {
      return 0;
    }
  }
  if (q.examTask?.parts) {
    try {
      const a = JSON.parse(answer),
        b = JSON.parse(q.answer);
      return b.length
        ? b.filter(
            (v: string, i: number) =>
              normalize(v) === normalize(String(a[i] ?? '')),
          ).length / b.length
        : 0;
    } catch {
      return 0;
    }
  }
  if (q.type === 'matching') {
    const a=matchingAnswer(q,answer),b=matchingAnswer(q,q.answer,true);
    if(!a||!b)return 0;
    return q.matching!.left.filter(l=>a[l.id]===b[l.id]).length/q.matching!.left.length;
  }
  const choices = [q.answer, ...(q.acceptedAnswers ?? [])];
  return choices.some((b) => {
    if (normalize(answer) === normalize(b)) return true;
    if (q.subject === 'math' && !q.options?.length) {
      const aN = numberValue(answer),
        bN = numberValue(b);
      return aN !== null && bN !== null && Math.abs(aN - bN) < 1e-8;
    }
    return false;
  })
    ? 1
    : 0;
}
export function assertQuestionFormat(q: Question) {
  if (!QUESTION_TYPES.some((t) => t.id === q.type))
    throw new Error('不支持的题型：' + q.type);
  if (advancedDefinition(q.type)) {
    if(!structuredTask(q)||q.examTask)throw new Error('高级题型缺少匹配的 advanced 内容或使用了考试专用标记');
    const errors=inspectAdvancedContent(q.advanced);
    if(errors.length)throw new Error(errors.map(issue=>issue.path.join('.')+' '+issue.message).join('；'));
    return;
  }
  if(q.advanced)throw new Error('题型和 advanced 内容不匹配');
  if (
    q.type === 'choice' &&
    (!q.options ||
      q.options.length < 2 ||
      new Set(q.options).size !== q.options.length ||
      !q.options.includes(q.answer))
  )
    throw new Error('选择题必须有唯一选项，答案须为完整选项文字');
  if (q.type === 'matching') {
    const m = q.matching;
    let a: Record<string, string>;
    try {
      a = JSON.parse(q.answer);
    } catch {
      throw new Error('连线题答案必须为左右 ID 对应的 JSON 字符串');
    }
    if (
      !m ||
      m.left.length < 2 ||
      m.left.length !== m.right.length ||
      new Set([...m.left, ...m.right].map((x) => x.id)).size !==
        m.left.length + m.right.length ||
      Object.keys(a).length !== m.left.length ||
      !m.left.every((l) => m.right.some((r) => r.id === a[l.id])) ||
      new Set(Object.values(a)).size !== m.right.length
    )
      throw new Error('连线题需要两组独立 ID 和一一对应的完整答案');
  }
  if (q.type === 'subjective' && !q.rubric?.length)
    throw new Error('主观题必须有评分标准');
}
