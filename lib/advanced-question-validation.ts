import { advancedContentSchema, decodeAdvancedResponse, type AdvancedTask, type ConstructionObject, type ResponseField } from './question-registry';
import { evaluateExpression } from './diagram-expression';
import { matchingAnswer } from './matching';
import type { Question } from './model';

export type AdvancedIssue = { path: (string|number)[]; message:string };
export const structuredTask = (q: Pick<Question,'type'|'advanced'>) =>
  q.advanced?.kind === q.type && q.advanced.version === 1 ? q.advanced : undefined;

function hasEnteredValue(value: unknown): boolean {
  if (typeof value === 'string') return !!value.trim();
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasEnteredValue);
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).some(hasEnteredValue);
}

export function hasPartResponse(question: Question, answer: string):boolean {
  const task = structuredTask(question);
  if (!task) {
    if (question.type === 'matching') return Object.keys(matchingAnswer(question, answer) ?? {}).length > 0;
    return !!answer.trim();
  }
  if (task.kind === 'parameter_exploration') {
    return hasEnteredValue(decodeAdvancedResponse(task.kind, answer)?.fields);
  }
  if (task.kind === 'proof_chain') {
    return !!decodeAdvancedResponse(task.kind, answer)?.steps.some(proofStepHasContent);
  }
  if (task.kind === 'multipart') {
    return multipartProgress(task,answer).answered.some(Boolean);
  }
  return hasEnteredValue(decodeAdvancedResponse(task.kind, answer));
}

export function proofStepHasContent(step:NonNullable<ReturnType<typeof decodeAdvancedResponse<'proof_chain'>>>['steps'][number]) {
  return !!(step.statement||step.rule||step.conclusion.trim()||step.formula.trim()||step.reason.trim()||step.premises.length);
}

export function multipartProgress(task: Extract<AdvancedTask, {kind:'multipart'}>, value: string) {
  const response = decodeAdvancedResponse(task.kind, value);
  const answered = task.parts.map(part => hasPartResponse(part.question, response?.parts[part.id] ?? ''));
  return {response, answered, complete:answered.every(Boolean)};
}

export function validConstructionObject(o: ConstructionObject) {
  const count = {point:1,segment:2,line:2,ray:2,circle:2,angle:3,vector:2,function:0,label:1}[o.kind];
  return o.points.length === count &&
    new Set(o.points.map(p=>p.join(','))).size === count &&
    (o.kind !== 'function' || !!o.expression && [-2,-1,0,1,2].some(x => Number.isFinite(evaluateExpression(o.expression!,x))));
}

export function advancedIssues(task: AdvancedTask): AdvancedIssue[] {
  const issues: AdvancedIssue[] = [];
  const add = (path: AdvancedIssue['path'], message:string) => issues.push({path,message});
  const unique = (values: readonly string[], path:string[]) => {
    if (new Set(values).size !== values.length) add(path,'标识不能重复');
  };
  const checkFields = (fields: ResponseField[]|undefined, path:string[]) => {
    if (!fields) return;
    unique(fields.map(f=>f.id),path);
    fields.forEach((f,i)=>{
      const options=f.options?.map(o=>o.id)??[];
      unique(options,[...path,String(i),'options']);
      if (['single','multiple'].includes(f.kind) !== !!f.options ||
          (f.kind==='multiple' && !['selection','review'].includes(f.rule.kind)) ||
          (f.kind==='single' && !['selection','exact','review'].includes(f.rule.kind)) ||
          (!f.options && f.rule.kind==='selection') ||
          (f.rule.kind==='selection' && f.rule.sets.some(s=>s.some(x=>!options.includes(x)) || f.kind==='single' && s.length!==1)))
        add([...path,i,'rule'],'作答控件、选项和评分规则需匹配');
    });
  };
  if ('fields' in task) checkFields(task.fields,['fields']);
  switch(task.kind) {
    case 'multipart': {
      const previous=new Set<string>();
      for (const [i,p] of task.parts.entries()) {
        if(previous.has(p.id))add(['parts',i,'id'],'子题 ID 重复');
        if(p.dependsOn.some(x=>!previous.has(x)))add(['parts',i,'dependsOn'],'依赖必须指向本题中前面的子题');
        if(p.question.type==='multipart'||p.question.examTask)add(['parts',i,'question','type'],'子题不能包含另一个综合题或正式模拟专用题');
        if(p.carryForward && (!p.dependsOn.includes(p.carryForward.from)||
          !['blank','recall'].includes(p.question.type)))add(['parts',i,'carryForward'],'错误延续需要已声明的前问依赖及数值型填答');
        previous.add(p.id);
      }
      break;
    }
    case 'error_detection':
      unique(task.steps.map(s=>s.id),['steps']);unique(task.errors.map(e=>e.step),['errors']);
      if(task.firstOnly&&task.errors.length!==1)add(['errors'],'只要求找首次错误时只能指定首个错误');
      task.errors.forEach((row,i)=>{
        const step=task.steps.find(s=>s.id===row.step);
        if(!step)add(['errors',i,'step'],'错误位置必须指向已有步骤');
        if((row.start===undefined)!==(row.end===undefined)||row.start!==undefined&&row.end!==undefined&&
          (!step||row.end>step.text.length||row.end<=row.start))
          add(['errors',i,'start'],'标记范围必须位于步骤文字内');
      });
      break;
    case 'interactive_construction': {
      const objects=[...task.board.given,...task.objects.map(o=>o.expected)];
      unique(objects.map(o=>o.id),['objects']);unique(task.objects.map(o=>o.id),['objects']);
      if(task.board.xRange[0]>=task.board.xRange[1]||task.board.yRange[0]>=task.board.yRange[1])
        add(['board'],'坐标范围须从小到大');
      if(!task.objects.length&&!task.relations.length)add(['objects'],'必须提供作图评分要求');
      if(objects.some(o=>!validConstructionObject(o)))add(['objects'],'有语义对象缺少坐标、表达式或参数点重合');
      if(task.objects.some(o=>!task.tools.includes(o.expected.kind)))add(['tools'],'工具须涵盖要求学生作出的对象');
      task.relations.forEach((row,i)=>{
        if(row.left===row.right||[row.left,row.right].some(key=>!objects.some(o=>o.id===key&&o.points.length>=2)))
          add(['relations',i],'关系须引用两个不同且有方向或长度的对象');
      });
      break;
    }
    case 'proof_chain': {
      const known=[...task.givens,...task.statements].map(s=>s.id);
      unique(known,['statements']);unique(task.rules.map(rule=>rule.id),['rules']);
      task.rules.forEach((row,i)=>{
        if(row.requires.includes(row.concludes)||!task.statements.some(s=>s.id===row.concludes)||
          row.requires.some(p=>!known.includes(p)))add(['rules',i],'规则只能使用有效条件与不同结论');
      });
      const reachable=new Set(task.givens.map(g=>g.id));
      for(let turn=0;turn<task.statements.length;turn++){
        for(const row of task.rules) if(row.requires.every(p=>reachable.has(p)))reachable.add(row.concludes);
      }
      task.milestones.forEach((row,i)=>{
        if(!task.statements.some(s=>s.id===row.statement)||!reachable.has(row.statement))
          add(['milestones',i],'评分结论须有从已知条件可达到的证明路径');
      });
      break;
    }
    case 'experiment_design':
      for(const [i,alternative] of (task.alternatives??[]).entries())
        for(const key of Object.keys(alternative.rules))
          if(!task.fields.some(f=>f.id===key))add(['alternatives',i,'rules',key],'方案引用了不存在的实验字段');
      break;
    case 'data_analysis': {
      const row=task.rows.map(r=>r.id),col=task.columns.map(c=>c.id);
      unique(row,['rows']);unique(col,['columns']);unique(task.cells.map(c=>c.field.id),['cells']);
      checkFields(task.cells.map(c=>c.field),['cells']);
      checkFields(task.plot?.metadata,['plot','metadata']);
      unique([...task.fields,...(task.plot?.metadata??[])].map(f=>f.id),['fields']);
      if(task.cells.some(c=>!row.includes(c.row)||!col.includes(c.column)))add(['cells'],'待填写单元格不在数据表中');
      if(task.rows.some(r=>Object.keys(r.cells).some(key=>!col.includes(key))))add(['rows'],'数据表包含未声明的列');
      if(task.anomalies?.sets.some(s=>s.some(key=>!row.includes(key))))add(['anomalies'],'异常值规则引用未知行');
      if(task.plot&&(!col.includes(task.plot.x)||!col.includes(task.plot.y)||task.plot.x===task.plot.y||
        task.plot.board.xRange[0]>=task.plot.board.xRange[1]||task.plot.board.yRange[0]>=task.plot.board.yRange[1]))
        add(['plot'],'选择不同的数据列及有效坐标范围');
      if(!task.fields.length&&!task.cells.length&&!task.anomalies&&!task.plot?.addPoints&&!task.plot?.fit&&!task.plot?.metadata?.length)
        add(['fields'],'需要至少一项评分要求');
      break;
    }
    case 'parameter_exploration':
      unique(task.parameters.map(p=>p.id),['parameters']);
      task.parameters.forEach((p,i)=>{
        const d=task.simulation;
        const valid=d.type==='semantic'&&(p.binding==='functionCoefficient'?d.kind==='function'&&
          Number.isInteger(Number(p.target??0))&&Number(p.target??0)>=0&&Number(p.target??0)<d.functions.length:
          p.binding==='geometryX'||p.binding==='geometryY'?d.kind==='geometry'&&d.points.some(x=>x.id===p.target):
            d.kind==='optics');
        if(!valid||p.min>=p.max||p.initial<p.min||p.initial>p.max||p.step>p.max-p.min)
          add(['parameters',i],'参数与图形绑定不匹配，或参数范围无效');
      });
      break;
    case 'condition_analysis': {
      const options=task.options.map(o=>o.id);unique(options,['options']);
      for(const key of ['sufficient','redundant'] as const)
        if(task[key]?.sets.some(s=>s.some(x=>!options.includes(x))))add([key],'规则引用未知条件');
      break;
    }
    case 'strategy_selection':
      unique(task.strategies.map(s=>s.id),['strategies']);
      if(!task.allowOther&&!task.strategies.some(s=>s.valid))add(['strategies'],'至少需要一种合法策略');
      break;
    case 'causal_chain': {
      const nodes=task.nodes.map(n=>n.id);unique(nodes,['nodes']);
      for(const [i,diagram] of task.graphs.entries()){
        if(diagram.some(e=>e.from===e.to||!nodes.includes(e.from)||!nodes.includes(e.to)))
          add(['graphs',i],'关系须连接两个有效节点');
        const forward=diagram.filter(e=>e.relation==='cause');
        const reaches=(from:string,to:string,seen:Set<string>):boolean=>{
          if(from===to)return true;
          if(seen.has(from))return false;
          seen.add(from);
          return forward.some(e=>e.from===from&&reaches(e.to,to,seen));
        };
        if(forward.some(e=>reaches(e.to,e.from,new Set())))add(['graphs',i],'因果关系不能形成循环');
      }
      break;
    }
  }
  return issues;
}

export function inspectAdvancedContent(raw: unknown) {
  const parsed=advancedContentSchema.safeParse(raw);
  return parsed.success ? advancedIssues(parsed.data) :
    parsed.error.issues.map(issue=>({path:issue.path.map(key=>typeof key==='number'?key:String(key)),message:issue.message}));
}
