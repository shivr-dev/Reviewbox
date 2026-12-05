import type { Node, Pack, Question } from './model';
import { nodeSchema, questionSchema, validatePack } from './importer';
import { assertQuestionFormat, QUESTION_TYPES } from './question-tools';
import { inspectAdvancedContent } from './advanced-question-validation';
import { inspectDiagram } from './diagram-spec';
import { inspectScientificDiagram } from './scientific-inspector';
import { rubricProblems } from './grading-rules';

type Dictionary = Record<string, unknown>;
export type ImportCategory = 'schema'|'type'|'mapping'|'dependency'|'answer'|'scoring'|'diagram'|'resource'|'duplicate'|'review';
export type ImportIssue = {path:string; category:ImportCategory; value:string; message:string; repair:string; severity:'block'|'notice'};
export type ImportRow = {index:number;id:string;title:string;question?:Question;issues:ImportIssue[]};
export type ImportAudit = {manifest?:Pack['manifest'];nodes:Node[];rows:ImportRow[];issues:ImportIssue[];usable:number};
export type PackInput = {schemaVersion?:unknown;manifest?:unknown;knowledge:unknown[];questions:unknown[];rubrics?:unknown;keyterms?:unknown};

export function isPackInput(value:unknown):value is PackInput {
  return !!value&&typeof value==='object'&&Array.isArray((value as PackInput).questions)&&Array.isArray((value as PackInput).knowledge);
}
const dict=(raw:unknown):Dictionary=>raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Dictionary:{};
const brief=(raw:unknown)=> {
  if(raw===undefined)return '缺失';
  if(typeof raw==='string')return raw.slice(0,240)+(raw.length>240?'…':'');
  try{return JSON.stringify(raw)?.slice(0,240)??'缺失';}catch{return '不可显示';}
};
const repairs:Record<ImportCategory,string>={
  schema:'按 Import Skill 中的 Schema 补齐或修正字段。',
  type:'使用注册题型 ID，并提供对应的 advanced 对象。',
  mapping:'选择同学科的知识点，并使用该知识点已有的能力 ID。',
  dependency:'补齐被引用的节点、共享材料或前序子题，再重新校验。',
  answer:'检查答案格式、可接受答案与题目条件。',
  scoring:'统一评分点、技能引用及分值。',
  diagram:'修正图形语义参数，或在审核中保留原图。',
  resource:'补回对应图片，检查文件名、格式和资源路径。',
  duplicate:'保留一条内容并为独立题目使用稳定且唯一的 ID。',
  review:'在真实作答预览中检查题意和资源后确认。',
};
const issue=(category:ImportCategory,path:string,raw:unknown,message:string,severity:ImportIssue['severity']='block'):ImportIssue=>
  ({category,path,value:brief(raw),message,repair:repairs[category],severity});
function at(raw:unknown,path:(string|number|symbol)[]) {
  return path.reduce<unknown>((root,key)=>root&&typeof root==='object'?(root as Record<PropertyKey,unknown>)[key]:undefined,raw);
}
const normal=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'');
const categories:Record<string,ImportCategory>={type:'type',answer:'answer',options:'answer',acceptedAnswers:'answer',
  matching:'answer',nodeId:'mapping',skillId:'mapping',rubric:'scoring',gradingRule:'scoring',media:'resource',
  diagram:'diagram',advanced:'schema'};

export function auditPack(value:unknown,knownNodeIds:string[]=[]):ImportAudit {
  const empty:ImportAudit={nodes:[],rows:[],issues:[],usable:0};
  if(!isPackInput(value)||value.knowledge.length>5000||value.questions.length>15000){
    empty.issues=[issue('schema','$',value,'需要 knowledge、questions 列表，且不能超过导入上限')];return empty;
  }
  let manifest:Pack['manifest']|undefined;
  const issues:ImportIssue[]=[];
  try{manifest=validatePack({...value,knowledge:[],questions:[]}).manifest;}
  catch(error){issues.push(issue('schema','manifest',value.manifest,error instanceof Error?error.message:'学习包清单无效'));}
  const nodeCounts=new Map<string,number>();
  const contentIds=new Map<string,number>();
  for(const n of value.knowledge){
    const key=dict(n).id;if(typeof key!=='string')continue;
    nodeCounts.set(key,(nodeCounts.get(key)??0)+1);
    contentIds.set(key,(contentIds.get(key)??0)+1);
  }
  for(const q of value.questions){
    const key=dict(q).id;if(typeof key==='string')contentIds.set(key,(contentIds.get(key)??0)+1);
  }
  const invalidNodes=new Set<string>();
  const nodeMap=new Map<string,Node>();
  const known=new Set(knownNodeIds);
  value.knowledge.forEach((entry,i)=>{
    const checked=nodeSchema.safeParse(entry),path='knowledge.'+i;
    if(!checked.success){
      for(const e of checked.error.issues)issues.push(issue('schema',path+'.'+e.path.join('.'),at(entry,e.path),e.message));
      const key=dict(entry).id;if(typeof key==='string')invalidNodes.add(key);
      return;
    }
    const n=checked.data;
    if((nodeCounts.get(n.id)??0)>1||new Set(n.skills.map(s=>s.id)).size!==n.skills.length){
      issues.push(issue('duplicate',path+'.id',n.id,'知识点或能力 ID 重复'));invalidNodes.add(n.id);return;
    }
    nodeMap.set(n.id,n);
  });
  const deps=new Map([...nodeMap].map(([key,n])=>[key,[...n.prerequisites,
    ...(n.dependencies??[]).filter(d=>d.kind==='requires').map(d=>d.nodeId)]]));
  const unresolved=new Map<string,string[]>();
  let changed=true;
  while(changed){
    changed=false;
    for(const [key,list] of deps){
      if(invalidNodes.has(key))continue;
      const missing=list.filter(d=>invalidNodes.has(d)||!nodeMap.has(d)&&!known.has(d));
      if(missing.length){invalidNodes.add(key);unresolved.set(key,missing);changed=true;}
    }
  }
  for(const [key,missing] of unresolved) issues.push(issue('dependency','knowledge.'+key+'.prerequisites',missing,'必要前置知识点缺失或无效'));
  const outputRows:ImportRow[]=[], byPrompt=new Map<string,ImportRow[]>();
  const linked=new Map((Array.isArray(value.rubrics)?value.rubrics:[]).map(raw=>[dict(raw).questionId,dict(raw)]));
  function inspect(input:unknown,path:string,out:ImportIssue[],parent?:Question):Question|undefined {
    const raw=dict(input);
    const item={...raw};
    const companion=linked.get(raw.id);
    item.rubric??=companion?.rubric;
    item.gradingRule??=companion?.gradingRule;
    if(!QUESTION_TYPES.some(q=>q.id===item.type))out.push(issue('type',path+'.type',item.type,'未知题型'));
    const parsed=questionSchema.safeParse(item);
    if(!parsed.success){
      for(const e of parsed.error.issues)out.push(issue(categories[String(e.path[0])]??'schema',
        path+'.'+e.path.join('.'),at(input,e.path),e.message));
      return;
    }
    const q=parsed.data, n=nodeMap.get(q.nodeId);
    if(!n||invalidNodes.has(q.nodeId)||n.subject!==q.subject||!n.skills.some(s=>s.id===q.skillId)||parent&&q.subject!==parent.subject)
      out.push(issue('mapping',path+'.nodeId',{nodeId:q.nodeId,skillId:q.skillId,subject:q.subject},'知识点、学科或能力不对应'));
    if(!parent&&((contentIds.get(q.id)??0)>1||q.id==='pack:'+manifest?.id))
      out.push(issue('duplicate',path+'.id',q.id,'题目 ID 与本包另一内容冲突'));
    const relevant=q.gradingRule?.criteria??q.rubric;
    if(relevant){
      const scored={...q,rubric:relevant};
      for(const message of rubricProblems(scored,n?.skills.map(s=>s.id)))
        out.push(issue('scoring',path+'.rubric',q.rubric??q.gradingRule,message));
    }else if(q.type==='subjective')out.push(issue('scoring',path+'.rubric',undefined,'主观题缺少评分标准'));
    if(q.gradingRule&&q.rubric){
      const summary=(rows:NonNullable<Question['rubric']>)=>rows.map(r=>[r.id,r.title,r.max,r.description,r.skillId]);
      if(JSON.stringify(summary(q.gradingRule.criteria))!==JSON.stringify(summary(q.rubric)))
        out.push(issue('scoring',path+'.gradingRule',q.gradingRule,'两套评分点冲突'));
    }
    if(q.gradingRule)q.rubric=q.gradingRule.criteria;
    if(q.advanced){
      if(q.advanced.kind!==q.type||q.examTask)out.push(issue('type',path+'.advanced.kind',q.advanced.kind,'高级题型与内容标识不匹配'));
      for(const e of inspectAdvancedContent(q.advanced))
        out.push(issue('schema',path+'.advanced.'+e.path.join('.'),at(q.advanced,e.path),e.message));
      if(q.advanced.kind==='multipart'&&!parent)q.advanced.parts=q.advanced.parts.map((part,i)=>{
        const validated=inspect(part.question,path+'.advanced.parts.'+i+'.question',out,q);
        return {...part,question:validated??part.question};
      });
      if(q.advanced.kind==='multipart'&&parent)out.push(issue('dependency',path+'.advanced.parts',undefined,'综合题内不可嵌套另一道综合题'));
    }else if(q.type!=='subjective'||q.rubric?.length){
      try{assertQuestionFormat(q);}
      catch(error){out.push(issue('answer',path+'.answer',q.answer,error instanceof Error?error.message:'题目格式不合规'));}
    }
    if(q.diagram){
      const checked=inspectDiagram(q.diagram);
      if(!checked.ok)out.push(issue('diagram',path+'.diagram',q.diagram,'图形描述包含无效几何或科学参数'));
      if(q.diagram.type==='semantic'){
        const science=inspectScientificDiagram(q.diagram,q);
        if(!q.diagramChoice&&(science.questionConsistent==='inconsistent'||science.reviewRequired))
          out.push(issue('diagram',path+'.diagramChoice',undefined,'需确认语义图与题设一致，或明确使用原图'));
      }
      if(!q.diagramChoice&&q.media?.some(m=>(m.purpose??'question')==='question'))
        out.push(issue('diagram',path+'.diagramChoice',undefined,'请确认显示原图还是语义重绘'));
    }
    q.media?.forEach((m,i)=>{
      if(!m.src.startsWith('data:image/')||m.src.includes('..'))
        out.push(issue('resource',path+'.media.'+i+'.src',m.src,'缺少可读取的插图文件，或资源格式无效'));
    });
    if((q.media??[]).reduce((sum,m)=>sum+m.src.length,0)>1500000)
      out.push(issue('resource',path+'.media',q.media,'单题插图超出同步体积上限'));
    return {...q,verified:false,verification:undefined};
  }
  value.questions.forEach((raw,index)=>{
    const path='questions.'+index,problems:ImportIssue[]=[];
    const q=inspect(raw,path,problems);
    const item=dict(raw);
    const row={index,id:typeof item.id==='string'?item.id:'#'+(index+1),
      title:brief(item.prompt),question:q,issues:problems};
    outputRows.push(row);
    if(q){
      const key=q.subject+'\0'+q.nodeId+'\0'+q.type+'\0'+normal(q.prompt)+'\0'+normal(q.passage??'');
      const matches=byPrompt.get(key)??[];matches.push(row);byPrompt.set(key,matches);
    }
  });
  for(const group of byPrompt.values())if(group.length>1)for(const row of group)
    row.issues.push(issue('duplicate','questions.'+row.index+'.prompt',row.title,'同学科、同考点已包含相同题干','notice'));
  const blockedGroups=new Set(outputRows.filter(row=>row.issues.some(e=>e.severity==='block'))
    .map(row=>dict(value.questions[row.index]).dependencyGroup).filter(Boolean));
  for(const row of outputRows){
    const group=dict(value.questions[row.index]).dependencyGroup;
    if(group&&blockedGroups.has(group)&&!row.issues.some(e=>e.severity==='block'))
      row.issues.push(issue('dependency','questions.'+row.index+'.dependencyGroup',group,'共用材料或联动子题尚有问题，整个依赖组暂缓安装'));
  }
  return {manifest,nodes:[...nodeMap.values()].filter(n=>!invalidNodes.has(n.id)),rows:outputRows,issues,
    usable:outputRows.filter(row=>row.question&&!row.issues.some(e=>e.severity==='block')).length};
}

export function readyImportPack(input:PackInput,audit:ImportAudit):Pack|undefined {
  if(!audit.manifest||!audit.usable)return;
  return validatePack({...input,manifest:audit.manifest,knowledge:audit.nodes,
    questions:audit.rows.filter(r=>r.question&&!r.issues.some(e=>e.severity==='block')).map(r=>r.question)});
}

export function normalizeRepeatedIssues(row:unknown) {
  const entry=dict(row);
  if(!Object.keys(entry).length)return row;
  const fixed={...entry};
  // Only deterministic repairs that preserve intended content.
  if(typeof fixed.id==='string')fixed.id=fixed.id.trim();
  if(typeof fixed.type==='string')fixed.type=fixed.type.trim().toLowerCase();
  for(const key of ['nodeId','skillId','dependencyGroup','answerFormat'])if(typeof fixed[key]==='string')
    fixed[key]=(fixed[key] as string).trim();
  for(const key of ['difficulty','expectedSeconds','schemaVersion'])if(typeof fixed[key]==='string'&&/^\d+$/.test(fixed[key] as string))
    fixed[key]=Number(fixed[key]);
  if(fixed.type==='matching'&&fixed.answer&&typeof fixed.answer==='object'&&!Array.isArray(fixed.answer))
    fixed.answer=JSON.stringify(fixed.answer);
  if(fixed.type!=='matching'&&fixed.matching!=null)delete fixed.matching;
  return fixed;
}
