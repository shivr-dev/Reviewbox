import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { z } from 'zod';
import {catalogDeclaration} from './community-metadata';
import {
  SUBJECTS,
  uid,
  type Subject,
  type Node,
  type Question,
  type Pack,
} from './model';
import { assertQuestionFormat } from './question-tools';
import { assetPath } from './runtime';
import {
  rubricItemSchema,
  gradingRuleSchema,
  scoringPolicySchema,
} from './grading-rules';
import { diagramSchema } from './diagram-spec';
import { advancedContentSchema } from './question-registry';
import type {JsonRepairResult} from './import-json-repair';
const subjects = SUBJECTS.map((x) => x.id);
const safeText = z.string().max(100000);
const skillSchema = z.object({
  id: z.string().min(1).max(160),
  title: z.string().min(1).max(200),
  difficulty: z.number().int().min(1).max(5),
});
export const nodeSchema = z.object({
  id: z.string().min(1).max(160),
  subject: z.enum([
    'chinese',
    'math',
    'english',
    'ce',
    'physics',
    'chemistry',
    'history',
    'biology',
  ]),
  course: safeText,
  unit: safeText,
  chapter: safeText,
  title: z.string().min(1).max(300),
  description: safeText,
  prerequisites: z.array(z.string()).max(50).default([]),
  dependencies: z
    .array(
      z.object({
        nodeId: z.string().min(1).max(160),
        kind: z.enum(['requires', 'helpful', 'parallel']),
        weight: z.number().min(0).max(1).optional(),
      }),
    )
    .max(50)
    .optional(),
  relatedNodes: z.array(z.string()).max(50).default([]),
  importance: z.number().min(0).max(1),
  examWeight: z.number().min(0).max(1),
  skills: z.array(skillSchema).min(1).max(30),
  source: safeText,
  version: z.string().max(50),
  tags: z.array(z.string()).optional(),
});
export const questionSchema = z.object({
  advanced: advancedContentSchema.optional(),
  answerFormat:z.enum(['text','latex','mixed']).optional(),
  metadataConfidence: z
    .object({
      difficulty: z.number().min(0).max(1).optional(),
      skill: z.number().min(0).max(1).optional(),
      prerequisite: z.number().min(0).max(1).optional(),
      expectedSeconds: z.number().min(0).max(1).optional(),
    })
    .optional(),
  cognitiveAttributes: z
    .array(
      z.enum([
        'symbolic',
        'calculation',
        'evidence',
        'vocabulary',
        'syntax',
        'recall',
        'causal',
        'application',
      ]),
    )
    .max(8)
    .optional(),
  conceptIds: z.array(z.string().min(1).max(100)).max(8).optional(),
  contextId: z.string().min(1).max(160).optional(),
  memoryFamily: z
    .enum(['formula', 'vocabulary', 'fact', 'reasoning'])
    .optional(),
  examTask: z.any().optional(),
  schemaVersion: z.literal(1),
  id: z.string().min(1).max(160),
  nodeId: z.string().min(1).max(160),
  skillId: z.string().min(1).max(160),
  subject: z.enum([
    'chinese',
    'math',
    'english',
    'ce',
    'physics',
    'chemistry',
    'history',
    'biology',
  ]),
  type: z.string().max(60),
  prompt: z.string().min(1).max(12000),
  answer: z.string().min(1).max(12000),
  explanation: safeText,
  difficulty: z.number().int().min(1).max(5),
  expectedSeconds: z.number().min(1).max(3600),
  variant: z.string().max(200),
  options: z.array(z.string().max(3000)).max(6).optional(),
  acceptedAnswers: z.array(z.string().max(3000)).max(20).optional(),
  matching: z
    .object({
      left: z
        .array(
          z.object({
            id: z.string().min(1).max(30),
            text: z.string().min(1).max(1000),
          }),
        )
        .min(2)
        .max(8),
      right: z
        .array(
          z.object({
            id: z.string().min(1).max(30),
            text: z.string().min(1).max(1000),
          }),
        )
        .min(2)
        .max(8),
    })
    .optional(),
  transferFrom: z.string().max(160).optional(),
  referenceProvenance: z.object({kind:z.literal('generated-variant'),generatedAt:z.string().datetime(),model:z.string().max(100),trainingGoal:z.string().max(1000),changes:z.string().max(2000),sources:z.array(z.object({id:z.string().max(100),source:z.enum(['k12','eduqs','cjeval']),url:z.string().url().max(500),revision:z.string().max(80),sourceId:z.string().max(200),license:z.string().max(200),rights:z.string().max(50)})).max(60)}).optional(),
  collectionId: z.string().max(160).optional(),
  dependencyGroup:z.string().min(1).max(160).optional(),
  collectionTitle: z.string().max(200).optional(),
  passage: z.string().max(30000).optional(),
  rubric: z.array(rubricItemSchema).max(20).optional(),
  gradingRule: gradingRuleSchema.optional(),
  solution: z.array(z.string().max(4000)).max(12).optional(),
  diagram: diagramSchema.optional(),
  media: z
    .array(
      z.object({
        id: z.string().min(1).max(160),
        src: z
          .string()
          .max(900000)
          .refine(
            (s) =>
              /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(s) ||
              /^assets\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp)$/i.test(s),
            '仅支持包内 PNG、JPG、WebP 图片',
          ),
        alt: z.string().max(400),
        purpose: z.enum(['question', 'solution']).optional(),
      }),
    )
    .max(8)
    .optional(),
  diagramChoice: z.enum(['original', 'redraw', 'skip']).optional(),
  diagramHistory:z.array(z.object({diagram:diagramSchema,choice:z.enum(['original','redraw','skip']).optional(),at:z.string().datetime()})).max(8).optional(),
  source: safeText,
  tags: z.array(z.string()).max(30),
  version: z.string().max(50),
  verified: z.boolean().optional(),
  verification: z.any().optional(),
  expiresAt: z.string().optional(),
});
export function validatePack(value: any): Pack {
  if (value?.schemaVersion !== 1)
    throw new Error('学习包需要 schemaVersion: 1');
  if (
    !value.manifest?.id ||
    !value.manifest?.version ||
    !Array.isArray(value.knowledge) ||
    !Array.isArray(value.questions) ||
    value.knowledge.length > 5000 ||
    value.questions.length > 15000
  )
    throw new Error('学习包缺少清单、知识或题目，或超过导入上限');
  const manifestResult = z
    .object({
      id: z.string().min(1).max(160),
      title: z.string().min(1).max(300).default('导入学习包'),
      version: z
        .string()
        .min(1)
        .max(50)
        .regex(/^\d+(?:\.\d+){0,3}(?:[-+][\w.-]+)?$/, '版本号格式不正确'),
      subject: z
        .enum(['all', ...subjects] as [string, ...string[]])
        .default('all'),
      description: safeText.default(''),
      changelog: safeText.default(''),
      compatibility: z.string().max(200).default('Review 1.x'),
      catalog: catalogDeclaration.optional(),
      curriculumSuggestion:z.object({
        year:z.string().max(60).optional(),term:z.string().max(60).optional(),phase:z.string().max(100).optional(),
        examTitle:z.string().max(100).optional(),containsHistory:z.boolean().optional(),
      }).optional(),
      scoringPolicy: scoringPolicySchema.optional(),
    })
    .safeParse(value.manifest);
  if (!manifestResult.success)
    throw new Error('学习包清单需要有效的名称、版本号与学科。');
  const knowledge = value.knowledge.map((x: any, i: number) => {
    const result = nodeSchema.safeParse(x);
    if (!result.success) throw new Error(`第 ${i + 1} 个知识点的结构不完整。`);
    if (
      new Set(result.data.skills.map((s) => s.id)).size !==
      result.data.skills.length
    )
      throw new Error(`知识点「${result.data.title}」的能力 ID 重复。`);
    return result.data;
  });
  const ids = new Map<string, Node>(knowledge.map((n: Node) => [n.id, n]));
  if (ids.size !== knowledge.length) throw new Error('知识点 ID 重复');
  const seen = new Set();
  const questions = value.questions.map((x: any, i: number) => {
    const linked = Array.isArray(value.rubrics)
      ? value.rubrics.find((r: any) => r.questionId === x.id)
      : undefined;
    const input = {
      ...x,
      ...(!x.rubric && linked?.rubric ? { rubric: linked.rubric } : {}),
      ...(!x.gradingRule && linked?.gradingRule
        ? { gradingRule: linked.gradingRule }
        : {}),
    };
    if (input.gradingRule) {
      if(Array.isArray(input.rubric)&&Array.isArray(input.gradingRule.criteria)){
        const fields=(rows:any[])=>rows.map(({id,title,max,description,skillId})=>({id,title,max,description,skillId}));
        if(JSON.stringify(fields(input.rubric))!==JSON.stringify(fields(input.gradingRule.criteria)))throw new Error(`第 ${i+1} 题同时提供了不同的两套评分点，请统一后再导入。`);
      }
      input.rubric = input.gradingRule.criteria;
    }
    if(input.type!=='matching')delete input.matching;
    const parsed = questionSchema.safeParse(input);
    if (!parsed.success)
      throw new Error(
        `第 ${i + 1} 题「${String(x.prompt ?? '').slice(0, 25)}」需要检查：${[...new Set(parsed.error.issues.map((issue) => ({ rubric: '评分点', gradingRule: '评分规则', diagram: '图形结构', media: '插图资源', matching: '配对选项', solution: '解题步骤' })[String(issue.path[0])] ?? '题目格式'))].join('、')}。`,
      );
    const q = parsed.data;
    if((q.media??[]).reduce((sum,m)=>sum+m.src.length,0)>1500000)throw new Error(`第 ${i+1} 题的图片总量过大，请压缩后导入，以便跨设备同步。`);
    const n = ids.get(q.nodeId);
    if (
      !n ||
      n.subject !== q.subject ||
      !n.skills.some((s) => s.id === q.skillId) ||
      seen.has(q.id)
    )
      throw new Error('题目引用了不存在的知识点或能力，或 ID 重复');
    if (q.rubric?.some((r) => !n.skills.some((s) => s.id === r.skillId)))
      throw new Error(`第 ${i + 1} 题的评分点引用了未知能力。`);
    if (q.rubric && new Set(q.rubric.map((r) => r.id)).size !== q.rubric.length)
      throw new Error(`第 ${i + 1} 题的评分点 ID 重复。`);
    // Missing subjective rubrics enter the import review; they cannot be installed until confirmed.
    if (q.type !== 'subjective' || q.rubric?.length)
      assertQuestionFormat(q as Question);
    if(q.advanced?.kind==='multipart'){
      q.advanced.parts=q.advanced.parts.map((part,index)=>{
        const child=questionSchema.parse(part.question);
        const childNode=ids.get(child.nodeId);
        if(!childNode||child.subject!==q.subject||childNode.subject!==child.subject||
          !childNode.skills.some(sk=>sk.id===child.skillId)||
          child.rubric?.some(row=>!childNode.skills.some(sk=>sk.id===row.skillId)))
          throw new Error('第 '+(i+1)+' 题子题 '+(index+1)+' 缺少有效的知识点或能力引用');
        assertQuestionFormat(child);
        return {...part,question:{...child,verified:false,verification:undefined}};
      });
    }
    seen.add(q.id);
    return { ...q, verified: false, verification: undefined };
  });
  return {
    schemaVersion: 1,
    manifest: manifestResult.data,
    knowledge,
    questions,
    ...(Array.isArray(value.rubrics) ? { rubrics: value.rubrics } : {}),
    ...(Array.isArray(value.keyterms) ? { keyterms: value.keyterms } : {}),
  };
}
export function guessSubject(text: string): Subject {
  if (/SAT|ACT|punctuation|verb agreement|sentence boundar/i.test(text))
    return 'ce';
  if (/生物|细胞|光合作用|呼吸作用|生态系统|遗传|染色体|食物链/.test(text))
    return 'biology';
  if (/化学|化合价|化学式|方程式|CO₂|H₂O|原子/.test(text)) return 'chemistry';
  if (/物理|速度|浮力|光路|压强|机械|透镜/.test(text)) return 'physics';
  if (/函数|方程|三角形|勾股|几何|抛物线/.test(text)) return 'math';
  if (/革命|朝代|历史|世纪|运动的影响/.test(text)) return 'history';
  if (
    /suspense|writing|symbolism|literary|imagery/i.test(text) ||
    text.replace(/[^A-Za-z]/g, '').length > text.length * 0.5
  )
    return 'english';
  return 'chinese';
}
export function smartParse(
  text: string,
  subject?: Subject,
): { nodes: Node[]; questions: Question[] } {
  const chosen = subject ?? guessSubject(text);
  const source = '我的资料';
  const paragraphs = text
    .trim()
    .split(
      /\n\s*\n|\n(?=[^\n]{1,100}(?:[:：\t]|[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]))/,
    )
    .filter((x) => x.trim())
    .slice(0, 120);
  const chunks =
    paragraphs.length > 1
      ? paragraphs
      : text
          .split('\n')
          .filter((x) => x.trim())
          .slice(0, 120);
  const nodes: Node[] = [],
    questions: Question[] = [];
  for (const chunk of chunks) {
    const line = chunk.trim();
    if (line.length < 2) continue;
    const pinyin = line.match(
      /^([\u3400-\u9fff]{1,12})\s+([a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü\s]+)$/i,
    );
    const pair = line.match(/^(.{1,90}?)[：:\t]\s*([\s\S]+)$/);
    const title = (pinyin?.[1] ?? pair?.[1] ?? line.slice(0, 40)).trim();
    const answer = (pinyin?.[1] ?? pair?.[2] ?? line).trim();
    const n: Node = {
      id: uid(),
      subject: chosen,
      course: '我的课程',
      unit: '导入资料',
      chapter: '待整理',
      title,
      description: line.slice(0, 100000),
      prerequisites: [],
      relatedNodes: [],
      importance: 0.7,
      examWeight: 0.7,
      skills: [
        {
          id: 'recall',
          title: pinyin ? '字形记忆' : '内容回忆',
          difficulty: 1,
        },
      ],
      source,
      version: '1.0.0',
    };
    nodes.push(n);
    questions.push({
      schemaVersion: 1,
      id: uid(),
      nodeId: n.id,
      skillId: 'recall',
      subject: chosen,
      type: 'recall',
      prompt: pinyin
        ? `根据拼音回忆字形：${pinyin[2]}`
        : `根据资料，回忆「${title}」的内容。`,
      answer,
      explanation: line,
      difficulty: 1,
      expectedSeconds: 25,
      ...(pinyin ? { type: 'pinyin' } : {}),
      variant: pinyin ? 'pinyin-to-hanzi' : 'material-recall',
      source,
      tags: ['导入'],
      version: '1.0.0',
    });
  }
  return { nodes, questions };
}
export function download(
  name: string,
  data: unknown,
  mime = 'application/json',
) {
  const blob =
    data instanceof Blob
      ? data
      : new Blob(
          [typeof data === 'string' ? data : JSON.stringify(data, null, 2)],
          { type: mime },
        );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function packZip(pack: Pack) {
  const files: Record<string, Uint8Array> = {
    'manifest.json': strToU8(
      JSON.stringify({ schemaVersion: 1, ...pack.manifest }, null, 2),
    ),
    'knowledge.json': strToU8(JSON.stringify(pack.knowledge)),
    'keyterms.json': strToU8(JSON.stringify(pack.keyterms ?? [])),
    'rubrics.json': strToU8(JSON.stringify(pack.rubrics ?? [])),
    'assets/README.txt': strToU8(
      'Knowledge content is separate from personal mastery and answer history.',
    ),
  };
  const withAssets = (q:Question, pathId:string):Question => ({
    ...q, advanced:q.advanced?.kind==='multipart'?{...q.advanced,parts:q.advanced.parts.map((part,i)=>({
      ...part,question:withAssets(part.question,pathId+'-p'+i),
    }))}:q.advanced,
    media: q.media?.map((m, mi) => {
      if (!m.src.startsWith('data:'))
        throw new Error('插图尚未载入，不能导出不完整的学习包。');
      const match = m.src.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/)!;
      if (!match) throw new Error('插图格式不支持导出');
      const path = `assets/q${pathId}-${mi}.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;
      files[path] = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
      return { ...m, src: path };
    }),
  });
  const questions = pack.questions.map((q,qi)=>withAssets(q,String(qi)));
  files['questions.json'] = strToU8(JSON.stringify(questions));
  return zipSync(files);
}
export function downloadPack(pack: Pack) {
  const zipped = packZip(pack);
  download(
    `${pack.manifest.id}-${pack.manifest.version}.zip`,
    new Blob([zipped as BlobPart], { type: 'application/zip' }),
  );
}
export async function extractFile(
  file: File,
  options:{repairJson?:boolean;reviewPack?:boolean}={},
): Promise<{ text?: string; pack?: Pack; rawPack?:unknown; backup?: any; repairs?:JsonRepairResult[] }> {
  if (file.size > 15 * 1024 * 1024) throw new Error('请导入 15 MB 以内的文件');
  const ext = file.name.split('.').at(-1)?.toLowerCase();
  const repairs:JsonRepairResult[]=[];
  async function parseJSON(text:string){
    if(!options.repairJson)return JSON.parse(text);
    const {repairImportJson}=await import('./import-json-repair'),result=await repairImportJson(text);
    if(result.error)throw new Error(result.error);if(result.repaired)repairs.push(result);return result.value as any;
  }
  if (ext === 'json') {
    const v = await parseJSON(await file.text());
    if(v?.records)return {backup:v,repairs};
    return options.reviewPack?{rawPack:v,repairs}:{pack:validatePack(v),repairs};
  }
  if (['txt', 'csv', 'tsv', 'md'].includes(ext ?? ''))
    return { text: await file.text() };
  if (['zip', 'docx', 'pptx'].includes(ext ?? '')) {
    let total = 0;
    const zip = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter(entry) {
        total += entry.originalSize;
        if (total > 30 * 1024 * 1024 || entry.originalSize > 10 * 1024 * 1024)
          throw new Error('解压后文件过大');
        return !entry.name.startsWith('/') && !entry.name.includes('..');
      },
    });
    if (ext === 'zip') {
      const parse = (name: string) =>parseJSON(strFromU8(zip[name] ?? new Uint8Array()));
      const manifest = await parse('manifest.json');
      const questions = await parse('questions.json');
      if (!Array.isArray(questions)) throw new Error('题目文件需要为题目列表');
      let mediaTotal = 0;
      const visitMedia=(q:any,depth=0)=>{
        if(!q||depth>1)return;
        if(q.advanced?.kind==='multipart'&&Array.isArray(q.advanced.parts))
          q.advanced.parts.slice(0,18).forEach((p:any)=>visitMedia(p?.question,depth+1));
        if (Array.isArray(q.media))
          for (const m of q.media) {
            if (typeof m.src !== 'string' || !m.src.startsWith('assets/'))
              continue;
            if (
              m.src.includes('..') ||
              !/^assets\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp)$/i.test(m.src)
            ) {
              if(options.reviewPack)continue;
              throw new Error('插图路径不安全');
            }
            const data = zip[m.src];
            if (!data) {
              if(options.reviewPack)continue;
              throw new Error(`缺少插图文件：${m.src}`);
            }
            mediaTotal += data.length;
            if (data.length > 650000 || mediaTotal > 5000000){
              if(options.reviewPack)continue;
              throw new Error(
                '插图较大，请将每张压缩到 650 KB 以内、总计 5 MB 以内。',
              );
            }
            const png =
                data[0] === 137 &&
                data[1] === 80 &&
                data[2] === 78 &&
                data[3] === 71,
              jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255,
              webp =
                strFromU8(data.slice(0, 4)) === 'RIFF' &&
                strFromU8(data.slice(8, 12)) === 'WEBP';
            if (!png && !jpeg && !webp) {
              if(options.reviewPack)continue;
              throw new Error('插图不是有效的 PNG、JPG 或 WebP 文件');
            }
            let binary = '';
            for (let i = 0; i < data.length; i += 8192)
              binary += String.fromCharCode(...data.subarray(i, i + 8192));
            m.src = `data:image/${png ? 'png' : jpeg ? 'jpeg' : 'webp'};base64,${btoa(binary)}`;
          }
      };
      questions.forEach(q=>visitMedia(q));
      const rawPack={
          schemaVersion: manifest.schemaVersion,
          manifest,
          knowledge: await parse('knowledge.json'),
          questions,
          ...(zip['rubrics.json'] ? { rubrics: await parse('rubrics.json') } : {}),
          ...(zip['keyterms.json'] ? { keyterms: await parse('keyterms.json') } : {}),
      };
      return options.reviewPack?{rawPack,repairs}:{pack:validatePack(rawPack),repairs};
    }
    const names = Object.keys(zip)
      .filter((n) =>
        ext === 'docx'
          ? n === 'word/document.xml'
          : /^ppt\/slides\/slide\d+\.xml$/.test(n),
      )
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const text = names
      .map((n) => {
        const xml = new DOMParser().parseFromString(
          strFromU8(zip[n]),
          'text/xml',
        );
        return Array.from(xml.getElementsByTagNameNS('*', 'p'))
          .map((p) =>
            Array.from(p.getElementsByTagNameNS('*', 't'))
              .map((t) => t.textContent)
              .join(''),
          )
          .join('\n');
      })
      .join('\n\n');
    return { text };
  }
  if (ext === 'xlsx' || ext === 'xls') {
    const moduleURL =
      typeof document === 'undefined'
        ? new URL('../public/vendor/xlsx.mjs', import.meta.url).href
        : new URL('vendor/xlsx.mjs', document.baseURI).href;
    const XLSX = (await import(
      /* @vite-ignore */ moduleURL
    )) as typeof import('../public/vendor/xlsx.mjs');
    const wb = XLSX.read(await file.arrayBuffer(), {
      type: 'array',
      dense: true,
      sheetRows: 1000,
      cellFormula: false,
    });
    return {
      text: wb.SheetNames.slice(0, 10)
        .map((name) => name + '\n' + XLSX.utils.sheet_to_csv(wb.Sheets[name]))
        .join('\n\n'),
    };
  }
  if (ext === 'pdf') {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdf.worker.min.mjs',
      document.baseURI,
    ).href;
    const pdf = await pdfjs.getDocument({
      data: await file.arrayBuffer(),
      isEvalSupported: false,
    }).promise;
    let text = '';
    for (let i = 1; i <= Math.min(pdf.numPages, 80); i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map((x: any) => x.str ?? '').join(' ') + '\n\n';
    }
    await pdf.destroy();
    if (text.trim().length < 10)
      throw new Error('这是扫描版 PDF，请先做文字识别或导入页面图片');
    return { text };
  }
  if (file.type.startsWith('image/')) {
    const { createWorker } = await import('tesseract.js');
    let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
    try {
      worker = await createWorker('chi_sim+eng', 1, {
        workerPath: assetPath('ocr/worker.min.js'),
        corePath: assetPath('ocr/core'),
        langPath: assetPath('ocr/lang'),
        workerBlobURL: false,
      });
      const result = await worker.recognize(file);
      return {
        text: result.data.text.replace(
          /(?<=[\u3400-\u9fff])[^\S\r\n]+(?=[\u3400-\u9fff])/g,
          '',
        ),
      };
    } catch (cause) {
      const message = String(cause instanceof Error ? cause.message : cause);
      if (
        /404|Network error|fetch|importScripts|Worker|Failed to load/i.test(
          message,
        )
      )
        throw new Error(
          '本地文字识别文件未能加载。请刷新页面后重试；若仍失败，请检查网站是否已完成更新。',
        );
      throw new Error(
        '本地文字识别失败。请重拍清晰、正向且光线充足的照片，或换一张图片重试。',
      );
    } finally {
      await worker?.terminate();
    }
  }
  throw new Error(
    '支持 PDF、DOCX、PPTX、图片、文本、JSON、CSV、Excel。旧版 PPT 请另存为 PPTX。',
  );
}
