import { createLearningEligibility, eligibleExamNodes } from './learning-eligibility';
import {safeDiagnostic,naviDiagnostic,type NaviDiagnostic} from './navi-diagnostics';
import { naviUnderstandingCheck } from './navi-understanding';
import { naviQuoteMatches } from './navi-model-response';
import { naviConfigurationAction } from './navi-configuration';
import { z } from 'zod';
import type { StudyData } from './model';
import { naviUIAction } from './navi-ui';
import { retrieveMaterial, selectRelated } from './navi-retrieval';

export const NAVI_BRAND = {
  name: 'Navi',
  icon: 'compass',
  version: 1,
} as const;
export const naviContextSchema = z
  .object({
    context_type: z.enum([
      'question',
      'course',
      'pack',
      'material',
      'plan',
      'subject',
      'web',
    ]),
    source_id: z.string().min(1).max(200),
    source_version: z.string().max(120),
    title: z.string().max(300),
    relevant_content: z.string().max(16000),
    selected_text: z.string().max(1800).default(''),
    related_question_ids: z.array(z.string().max(200)).max(6),
    knowledge_refs: z.array(z.string().max(200)).max(12),
    source_location: z
      .object({
        page: z.number().int().positive().optional(),
        external_url: z.string().url().max(1000).optional(),
        section_id: z.string().max(200).optional(),
        section_title: z.string().max(300).optional(),
        package_id: z.string().max(200).optional(),
        package_version: z.string().max(120).optional(),
      })
      .strict(),
    provenance: z.enum([
      'learning-pack',
      'original-material',
      'course',
      'question',
      'learning-evidence',
      'learning-plan',
      'web-reference',
    ]),
  })
  .strict();
export type NaviContext = z.infer<typeof naviContextSchema>;
export type NaviTarget = {
  type: Exclude<NaviContext['context_type'], 'web'>;
  id: string;
  sectionId?: string;
  selectedText?: string;
  questionId?: string;
  page?: number;
};
export function naviContentVersion(value: unknown) {
  let hash = 2166136261;
  for (const ch of JSON.stringify(value)) {
    hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  }
  return 'content-' + (hash >>> 0).toString(16);
}
export class NaviError extends Error {
  diagnostic?:NaviDiagnostic;
  constructor(
    public code:
      | 'context'
      | 'timeout'
      | 'format'
      | 'citation'
      | 'save'
      | 'membership_upgrade' | 'membership_credits' | 'auth' | 'ai_unconfigured'
      | 'request',
    cause?: unknown,
  ) {
    super(code);
    this.name = 'NaviError';
    this.cause = cause;
    this.diagnostic=safeDiagnostic((cause as any)?.diagnostic);
  }
}
const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.slice(0, max) : '';
const bounded = (value: unknown, max = 16000) =>
  JSON.stringify(value).slice(0, max);
/** Resolve only a selected source in the active account snapshot. Never accept arbitrary content from an event. */
export function resolveNaviContext(
  data: StudyData,
  target: NaviTarget,
  message = '',
): NaviContext {
  const base = {
    context_type: target.type,
    source_id: target.id,
    source_version: '',
    title: '',
    relevant_content: '',
    related_question_ids: [] as string[],
    knowledge_refs: [] as string[],
    source_location: {} as NaviContext['source_location'],
    selected_text: text(target.selectedText, 1800),
    provenance: 'question' as NaviContext['provenance'],
  };
  if (target.type === 'question') {
    const q = data.questions.find((q) => q.id === target.id) ??
      data.practiceVariants?.find(q => q.id === target.id);
    if (!q) throw new NaviError('context');
    base.title = text(q.prompt, 120);
    base.source_version = naviContentVersion(q);
    base.related_question_ids = [q.id];
    base.knowledge_refs = [...new Set([q.nodeId,...(q.advanced?.kind==='multipart'?
      q.advanced.parts.map(part=>part.question.nodeId):[])])];
    const structured = q.advanced && data.events.filter(e=>e.questionId===q.id&&!e.voidedBy&&
      e.structuredGrade?.questionVersion===q.version).sort((a,b)=>b.occurredAt.localeCompare(a.occurredAt))[0]?.structuredGrade;
    const pack = data.packs.find((p) => p.questionIds?.includes(q.id));
    if (pack)
      base.source_location = {
        package_id: pack.id,
        package_version: pack.version,
      };
    base.relevant_content = bounded({
      id: q.id,
      prompt: q.prompt,
      type: q.type,
      structuredEvidence:structured?.criteria.filter(c=>c.earned<c.max).slice(0,15).map(c=>({
        id:c.id,part:c.partId,label:c.label,earned:c.earned,max:c.max,detail:c.detail,
      })),
      options: q.options,
      matching: q.matching,
      answer: q.answer,
      explanation: q.explanation,
      solution: q.solution,
      passage: q.passage?.slice(0, 6000),
      rubric: (q as any).rubric,
      gradingRules: (q as any).gradingRules,
      diagram: q.diagram,
      images: (q as any).images,
      source: q.source,
    });
    base.provenance = 'question';
  } else if (target.type === 'course') {
    const course = data.jobs?.find(
      (c) => c.kind === 'course' && c.id === target.id,
    );
    const section = course?.sections?.find(
      (s: any) =>
        s.id === (target.sectionId ?? course.sections[course.current]?.id),
    );
    if (!course || !section) throw new NaviError('context');
    base.title = text(section.title ?? course.title, 300);
    base.source_version = String(section.revision ?? 1);
    base.provenance = 'course';
    base.source_location = {
      section_id: section.id,
      section_title: base.title,
    };
    base.relevant_content = bounded(
      { source: text(section.source, 6000), content: section.content },
      16000,
    );
    base.knowledge_refs = ['lesson-node:' + section.id];
  } else if (target.type === 'material') {
    const m = data.materials.find((m) => m.id === target.id);
    if (!m) throw new NaviError('context');
    base.title = m.name;
    base.source_version = m.date;
    base.knowledge_refs = m.nodeIds.slice(0, 12);
    base.provenance = 'original-material';
    // Do not invent page numbers: extracted material currently stores no page map.
    const retrieved = retrieveMaterial(
      m.text,
      [message, target.selectedText].filter(Boolean).join(' '),
    );
    base.relevant_content = bounded(
      {
        fileName: m.name,
        originalType: m.type,
        retrieval: {
          method: retrieved.method,
          totalSegments: retrieved.totalSegments,
          matched: retrieved.matched,
        },
        excerpts: retrieved.items,
      },
      16000,
    );
  } else if (target.type === 'subject') {
    const eligibility = createLearningEligibility(data, { mode: 'today' });
    const nodes = data.nodes.filter(n => (target.id === 'all' || n.subject === target.id) && eligibility.node(n).allowed);
    base.title = target.id;
    base.source_version = naviContentVersion(
      nodes.map((n) => ({ id: n.id, title: n.title })),
    );
    base.provenance = 'learning-pack';
    const selected = selectRelated(
      nodes,
      message,
      (n) => n.title + ' ' + n.skills.map((s) => s.title).join(' '),
      12,
    ).items;
    base.knowledge_refs = selected.map((n) => n.id);
    base.relevant_content = bounded({
      subject: target.id,
      inactiveTopics:selectRelated(data.nodes.filter(n=>(target.id==='all'||n.subject===target.id)&&!eligibility.node(n).allowed),
        message,n=>n.title+' '+n.chapter,5).items.map(n=>({id:n.id,title:n.title,status:eligibility.state(n).lifecycle})),
      curriculum: (data.jobs ?? []).filter(j => j.kind === 'curriculum' && (target.id === 'all' || j.subject === target.id))
        .map(j => ({subject:j.subject,current:j.phases.find((p: {id:string}) => p.id === j.current), paused:j.phases.filter((p: {ended:boolean}) => p.ended).length})),
      upcomingExams: data.exams.filter(e => !e.result && e.scheduleStatus !== 'cancelled' && (target.id === 'all' || e.subject === target.id))
        .slice(0, 5).map(e => ({title:e.title, date:e.date, known:e.scopeRule !== undefined || e.scope.length > 0, topics:eligibleExamNodes(data,e).map(n=>n.title)})),
      knowledge: selected.map((n) => ({
        id: n.id,
        title: n.title,
        chapter: n.chapter,
        skills: n.skills,
      })),
      notice: 'Subject directory only. No mastery or score inferred.',
    });
  } else if (target.type === 'plan') {
    // An already-computed recommendation is supplied by the caller, not recalculated by AI.
    base.title = 'Study Director';
    base.provenance = 'learning-plan';
    base.source_version = naviContentVersion(data.settings.assistant ?? {});
    const latest = (data.jobs ?? [])
      .filter((j) => j.kind === 'study-recommendation')
      .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))[0];
    base.relevant_content = bounded({
      dailyMinutes:
        data.settings.assistant?.dailyMinutes ?? data.settings.dailyMinutes,
      studyMode: data.settings.studyMode,
      recommendation: latest
        ? {
            at: latest.at,
            selectedId: latest.selectedId,
            candidates: latest.candidates?.slice(0, 3).map((c: any) => ({
              id: c.id,
              kind: c.kind,
              reasons: c.reasons,
              estimatedMinutes: c.estimatedMinutes,
              rejection: c.rejection,
            })),
          }
        : null,
      notice:
        'Read-only planning evidence. No replacement scheduling or mastery calculation.',
    });
  } else {
    const pack = data.packs.find(
      (p) => p.id === target.id || (p as any).publicId === target.id,
    );
    if (!pack) throw new NaviError('context');
    base.title = pack.title;
    base.source_version = pack.version;
    base.provenance = 'learning-pack';
    const ids = new Set(pack.questionIds ?? []);
    const questions = data.questions.filter((q) => ids.has(q.id));
    const nodes = data.nodes.filter(
        (n) =>
          pack.nodeIds?.includes(n.id) ||
          questions.some((q) => q.nodeId === n.id),
      ),
      directory = nodes.map((n) => ({
        id: n.id,
        title: n.title,
        chapter: n.chapter,
        skills: n.skills.map((s) => s.title),
      }));
    const retrieved = selectRelated(
      questions,
      message,
      (q) =>
        [
          q.id,
          q.prompt,
          q.explanation,
          q.tags?.join(' '),
          directory.find((n) => n.id === q.nodeId)?.title,
        ].join(' '),
      4,
      (q) => q.nodeId,
    );
    const selected = target.questionId
      ? questions.filter((q) => q.id === target.questionId)
      : message
        ? retrieved.items
        : [];
    if (target.questionId && !selected.length) throw new NaviError('context');
    base.related_question_ids = selected.map((q) => q.id);
    base.knowledge_refs = [...new Set(selected.map((q) => q.nodeId))].slice(
      0,
      12,
    );
    base.source_location = {
      package_id: pack.id,
      package_version: pack.version,
    };
    const excerpts = selected.map((q) => ({
      package_id: pack.id,
      package_version: pack.version,
      question_id: q.id,
      question_version: q.version,
      nodeId: q.nodeId,
      prompt: q.prompt.slice(0, 1600),
      options: q.options,
      answer: q.answer.slice(0, 1200),
      explanation: q.explanation.slice(0, 1800),
      solution: q.solution?.slice(0, 8),
      diagram:
        q.diagram && JSON.stringify(q.diagram).length < 2500
          ? q.diagram
          : undefined,
      diagramOmitted: !!q.diagram && JSON.stringify(q.diagram).length >= 2500,
      source: q.source,
    }));
    const result = {
      manifest: {
        id: pack.id,
        title: pack.title,
        version: pack.version,
        description: pack.description,
        subject: pack.subject,
      },
      directory: selectRelated(directory, message, (n) => JSON.stringify(n), 16)
        .items,
      retrieval: {
        totalQuestions: questions.length,
        matched: retrieved.matched,
        method: retrieved.method,
        selectedQuestionIds: selected.map((q) => q.id),
        coverage:
          'Only the directory and selected excerpts were retrieved; this is not a full-pack review.',
      },
      questions: excerpts,
    };
    while (JSON.stringify(result).length > 16000 && result.questions.length)
      result.questions.pop();
    base.related_question_ids = result.questions.map((q) => q.question_id);
    base.relevant_content = bounded(result);
  }
  return naviContextSchema.parse(base);
}
export const naviTutorAction = z
  .object({
    type: z.enum([
      'openCourse',
      'openQuestion',
      'openKnowledgeNode',
      'openLearningPack',
      'locateMaterialSource',
    ]),
    id: z.string().min(1).max(200),
  })
  .strict();
export const naviAnswerSchema = z
  .object({
    reply: z.string().min(1).max(12000),
    citations: z
      .array(
        z
          .object({
            source_id: z.string(),
            source_version: z.string(),
            quote: z.string().min(1).max(600),
          })
          .strict(),
      )
      .max(8),
    supplementary: z.boolean(),
    understanding_check: naviUnderstandingCheck.optional(),
    ui_actions: z.array(naviUIAction).max(12).optional(),
    tutor_actions: z.array(naviTutorAction).max(5).optional(),
    configuration_actions: z.array(naviConfigurationAction).max(1).optional(),
  })
  .strict();
export function verifyNaviAnswer(input: unknown, contexts: NaviContext[]) {
  const parsed = naviAnswerSchema.safeParse(input);
  if (!parsed.success)throw new NaviError('format',{diagnostic:naviDiagnostic('RB-RESPONSE-SCHEMA','response-validation',{detail:parsed.error.issues.slice(0,5).map(i=>i.path.map(String).filter(p=>/^[a-zA-Z0-9_-]+$/.test(p)).join('.')+':'+i.code).join('; '),retryable:true})});
  for (const citation of parsed.data.citations) {
    const source = contexts.find(
      (c) =>
        c.source_id === citation.source_id &&
        c.source_version === citation.source_version,
    );
    if (!source || !naviQuoteMatches(source.relevant_content, citation.quote))
      throw new NaviError('citation');
  }
  if (!parsed.data.citations.length) parsed.data.supplementary = true;
  return parsed.data;
}

/** Salvage the visible reply independently from optional evidence and proposals. */
export function acceptNaviAnswer(input: unknown, contexts: NaviContext[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return verifyNaviAnswer(input, contexts);
  const raw = input as Record<string, unknown>;
  const proposals = naviAnswerSchema.pick({
    ui_actions: true, tutor_actions: true, configuration_actions: true, understanding_check: true,
  }).shape;
  const citations = (Array.isArray(raw.citations) ? raw.citations : []).slice(0, 8).flatMap((item) => {
    const result = naviAnswerSchema.shape.citations.element.safeParse(item);
    if (!result.success) return [];
    const citation = result.data;
    const source = contexts.find((context) => context.source_id === citation.source_id &&
      context.source_version === citation.source_version);
    return source && naviQuoteMatches(source.relevant_content, citation.quote) ? [citation] : [];
  });
  const accepted: Record<string, unknown> = {
    reply: typeof raw.reply === 'string' ? raw.reply.trim() : raw.reply,
    citations,
    supplementary: raw.supplementary !== false || !Array.isArray(raw.citations) || citations.length !== raw.citations.length,
  };
  for (const [key, schema] of Object.entries(proposals)) {
    const result = schema.safeParse(raw[key]);
    if (result.success && result.data !== undefined) accepted[key] = result.data;
  }
  return verifyNaviAnswer(accepted, contexts);
}
export function naviSearchConditions(context: NaviContext, data: StudyData) {
  const nodes = data.nodes.filter((n) => context.knowledge_refs.includes(n.id));
  return {
    keyword: nodes
      .slice(0, 3)
      .map((n) => n.title)
      .join(' '),
    subject: nodes[0]?.subject ?? '',
  };
}
