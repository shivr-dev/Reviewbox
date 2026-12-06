import { reusable } from './learning-intelligence';
import type { Exam, Node, Question, StudyData } from './model';
import { eligibleQuestions } from './learning-eligibility';

export const examSourceKinds = ['outline', 'paper', 'rubric'] as const;
export type ExamSourceKind = typeof examSourceKinds[number];
export type ExamSources = Record<ExamSourceKind, { materialId: string; text: string }>;
export const examSourcesId = (examId: string) => 'exam-alignment:' + examId;
export const emptyExamSources = (): ExamSources => ({
  outline:{materialId:'',text:''}, paper:{materialId:'',text:''}, rubric:{materialId:'',text:''},
});
export function availableAlignmentPapers(data: StudyData, subject: Exam['subject']) {
  const bank = new Map(data.questions.filter(q => q.subject === subject).map(q => [q.id, q]));
  return (data.jobs ?? []).filter(j => j.kind === 'exam-paper' && j.origin === 'imported' && j.status === 'ready' &&
    j.questions && Object.values(j.questions).some(id => typeof id === 'string' && bank.has(id)))
    .map(j => ({id:String(j.id), title:String(j.title ?? j.exam), questions:Object.values(j.questions)
      .flatMap(id => typeof id === 'string' && bank.has(id) ? [bank.get(id)!] : [])}));
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim();
const terms = (text: string) => text.normalize('NFKC').split(/[\n；;。]+/).map(part => part.trim()).filter(Boolean);
const contains = (text: string, phrase: string) => {
  const key = normalize(phrase);
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(key))
    return key.length >= 2 && text.includes(key);
  if (key.length < 4) return false;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?:^|[^\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'u').test(text);
};

const methods = {
  proof: /证明|推导|論証|증명|\bproof\b|\bprove\b|demonstrat/iu,
  experiment: /实验设计|实验探究|探究实验|实驗設計|実験|실험|\bexperiment\b|experimental design/iu,
  evidence: /文本证据|文本證據|引用原文|结合原文|引用資料|\btextual evidence\b|\bcite\b/iu,
  calculation: /计算|計算|계산|\bcalculate\b|calculation/iu,
  synthesis: /综合应用|綜合應用|分类讨论|分類討論|複合|\bsynthesi[sz]e\b|case split/iu,
  explanation: /解释原因|解釋原因|说明理由|說明理由|理由を|이유|\bexplain\b|\bjustify\b/iu,
};
type Method = keyof typeof methods;
function matchingMethods(text: string) {
  return (Object.keys(methods) as Method[]).filter(method => methods[method].test(text));
}

function questionMethods(question: Question) {
  return matchingMethods([question.prompt, ...question.tags, ...(question.rubric ?? [])
    .map(row => row.title + ' ' + row.description)].join(' '));
}

export function analyseExamAlignment(data: StudyData, exam: Exam, sources: ExamSources, packId = '', now = Date.now()) {
  const nodes = data.nodes.filter(n => n.subject === exam.subject);
  const pack = data.packs.find(p => p.id === packId);
  const packIds = new Set(pack?.questionIds ?? []);
  const bank = eligibleQuestions(data,data.questions,{mode:'sprint',exam,now}).filter(q => q.subject === exam.subject && !q.examTask && reusable(q, now) &&
    (!packId || packIds.has(q.id)));
  const rows = new Map<string, {node: Node; skill?: string; method?: Method; sources:Set<ExamSourceKind>; example:string}>();
  const unmatched: {kind: ExamSourceKind; text: string}[] = [];
  const papers = availableAlignmentPapers(data, exam.subject);
  for (const kind of examSourceKinds) {
    const source = sources[kind] ?? {materialId:'',text:''};
    const material = data.materials.find(m => m.id === source.materialId && m.subject === exam.subject);
    const paper = kind === 'paper' && papers.find(p => p.id === source.materialId);
    const paperText = paper ? paper.questions.map(q => q.prompt).join('\n') : '';
    const input = [material?.text ?? '', paperText, source.text].filter(Boolean).join('\n').slice(0, 30_000);
    for (const example of terms(input)) {
      const qualifiers = matchingMethods(example);
      const normalized = normalize(example);
      const exactNodes = nodes.filter(n => contains(normalized, n.title));
      const matches = exactNodes.length ? exactNodes : nodes.filter(n =>
        n.skills.some(s => contains(normalized, s.title))).filter((_, index, all) => all.length === 1 && index === 0);
      if (!matches.length) {
        if (unmatched.length < 30) unmatched.push({kind, text:example.slice(0, 180)});
        continue;
      }
      for (const node of matches) {
        const matched = node.skills.filter(s => contains(normalized, s.title));
        for (const skill of matched.length ? matched : [undefined]) {
          for (const method of qualifiers.length ? qualifiers : [undefined]) {
            const id = JSON.stringify([node.id, skill?.id, method]);
            const row = rows.get(id) ?? {node, skill:skill?.id, method, sources:new Set<ExamSourceKind>(), example:example.slice(0,180)};
            row.sources.add(kind);
            rows.set(id, row);
          }
        }
      }
    }
  }
  const indexed = new Map(bank.map(q => [q.id, questionMethods(q)]));
  return {unmatched, rows:[...rows.entries()].map(([id,row]) => {
    const matching = bank.filter(q => q.nodeId === row.node.id && (!row.skill || q.skillId === row.skill) &&
      (!row.method || indexed.get(q.id)?.includes(row.method)));
    return {id, ...row, sources:[...row.sources], count:matching.length, questionIds:matching.map(q => q.id)};
  }).sort((a,b) => a.count - b.count)};
}
