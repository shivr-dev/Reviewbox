import type { Question } from './model';
import { decodeAdvancedResponse, type AdvancedTask, type FieldRule, type ConstructionObject,
  type Coordinates, type ResponseField } from './question-registry';
import { structuredTask, validConstructionObject } from './advanced-question-validation';
import { traceReflection, traceRefraction } from './ray-optics-adapter';
import { evaluateExpression } from './diagram-expression';

export type StructuredCriterion = {
  id:string; label:string; earned:number; max:number;
  detail?:string; evidence?:string; review?:string; nodeId?:string; skillId?:string; partId?:string; selfChecked?:boolean;
};
export type StructuredGrade = {
  version:1; questionVersion:string; task:AdvancedTask; earned:number; max:number; pending:number;
  reviewModel?:string;
  criteria:StructuredCriterion[];
};
type LegacyScore = (q:Question, value:string)=>number;
const text = (value:unknown) => typeof value==='string' ? value.trim() : '';
const normalize = (value:string) => value.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g,'');
const distinctSet = (list:string[]) => [...new Set(list)].sort().join('\0');
const equalSet = (a:string[],b:string[]) => distinctSet(a)===distinctSet(b);
const distance = (a:Coordinates,b:Coordinates) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const diffAngle = (a:number,b:number) => Math.abs((((a-b)%360)+540)%360-180);
const dir = (o:ConstructionObject) => Math.atan2(o.points[1][1]-o.points[0][1],o.points[1][0]-o.points[0][0])*180/Math.PI;
const metric = (o:ConstructionObject) => distance(o.points[0],o.points[1]);
const normalizedNumber=/^([+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?)(?:\s*(\S.*))?$/;
function measurement(v:string) {
  const m=normalizedNumber.exec(v.normalize('NFKC').replace(/−/g,'-').trim());
  if(!m || !Number.isFinite(Number(m[1])))return;
  const mantissa=m[1].toLowerCase().split('e')[0].replace(/^[+-]/,'');
  const precision=mantissa.replace('.','').replace(/^0+/,'');
  return {value:Number(m[1]),unit:m[2]??'',sig:Math.max(1,mantissa.includes('.')||m[1].toLowerCase().includes('e')?
    precision.length:precision.replace(/0+$/,'').length)};
}
const result=(id:string,label:string,max:number,fraction:number,detail?:string):StructuredCriterion =>
  ({id,label,max,earned:Math.max(0,Math.min(max,max*fraction)),detail});
export function deterministicallyGradable(q:Question):boolean {
  const task=structuredTask(q);
  if(!task)return false;
  if(task.kind==='multipart')return task.parts.every(p=>['choice','blank','matching','recall'].includes(p.question.type)||
    deterministicallyGradable(p.question));
  if(task.kind==='proof_chain')return !task.alternativeReview;
  if(task.kind==='error_detection')return task.errors.every(e=>e.fix.kind!=='review'&&e.reason.kind!=='review');
  if(task.kind==='interactive_construction')return true;
  if(task.kind==='strategy_selection'&&task.allowOther)return false;
  if(task.kind==='experiment_design'&&task.alternatives?.some(plan=>Object.values(plan.rules).some(r=>r.kind==='review')))return false;
  if(task.kind==='data_analysis'&&[...task.cells.map(c=>c.field),...(task.plot?.metadata??[])].some(f=>f.rule.kind==='review'))
    return false;
  return task.fields.every(f=>f.rule.kind!=='review');
}
export function summarizeStructured(q:Question,task:AdvancedTask,criteria:StructuredCriterion[]):StructuredGrade {
  return {version:1,questionVersion:q.version,task,criteria,
    earned:criteria.reduce((sum,c)=>sum+c.earned,0),max:criteria.reduce((sum,c)=>sum+c.max,0),
    pending:criteria.filter(c=>c.review).reduce((sum,c)=>sum+c.max,0)};
}
export function selfCheckStructured(question:Question,grade:StructuredGrade,fractions:Record<string,number>,all=false) {
  const criteria=grade.criteria.map(row=>{
    const fraction=fractions[row.id];
    return (row.review||all)&&[0,.5,1].includes(fraction)
      ? {...row,earned:row.max*fraction,review:undefined,detail:'对照评分标准自评',selfChecked:true}
      : row;
  });
  return summarizeStructured(question,grade.task,criteria);
}
function fieldCriteria(f:Pick<ResponseField,'id'|'label'|'points'|'skillId'|'rule'>, raw:unknown, override?:FieldRule):StructuredCriterion[] {
  const rule=override??f.rule,value=text(raw),set=Array.isArray(raw)?raw:[value].filter(Boolean);
  const out=(id:string,label:string,max:number,passed:boolean,detail?:string)=>
    ({...result(id,label,max,Number(passed),detail),skillId:f.skillId,evidence:value||set.join('、')});
  if(rule.kind==='review'){
    const row=out(f.id,f.label,f.points,false,'需要依据评分标准复核');
    return [{...row,review:set.length?rule.criteria:undefined}];
  }
  if(rule.kind==='selection')return [out(f.id,f.label,f.points,rule.sets.some(s=>equalSet(set,s)))];
  if(rule.kind==='exact')return [out(f.id,f.label,f.points,!!value&&rule.accepted.some(x=>normalize(x)===normalize(value)))];
  const m=measurement(value);
  const numeric=!!m&&Math.abs(m.value-rule.value)<=Math.max(rule.absolute,Math.abs(rule.value)*rule.relative,1e-12);
  const count=1+Number(!!rule.units?.length)+Number(rule.significantFigures!==undefined);
  const max=f.points/count;
  return [out(f.id,f.label,max,numeric,numeric?undefined:'数值超出允许范围'),
    ...(rule.units?.length?[out(f.id+':unit',f.label+' · 单位',max,!!m&&rule.units.some(unit=>normalize(unit)===normalize(m.unit)))]:[]),
    ...(rule.significantFigures!==undefined?[out(f.id+':precision',f.label+' · 有效数字',max,m?.sig===rule.significantFigures)]:[])];
}
function fieldScores(fields:ResponseField[],values:Record<string,string|string[]>={}){
  return fields.flatMap(f=>fieldCriteria(f,values[f.id]));
}

function geometryChecks(actual:ConstructionObject|undefined, expected:ConstructionObject, keys:string[], tolerance:number, angleTolerance:number) {
  if(!actual || !validConstructionObject(actual) || actual.kind!==expected.kind)return keys.map(()=>false);
  const a=actual.points,b=expected.points;
  return keys.map(key=>{
    if(key==='label')return normalize(actual.label??'')===normalize(expected.label??'');
    if(key==='body')return normalize(actual.body??'')===normalize(expected.body??'');
    if(key==='magnitude')return actual.magnitude!==undefined&&expected.magnitude!==undefined&&Math.abs(actual.magnitude-expected.magnitude)<=tolerance;
    if(key==='function'){
      if(!actual.expression||!expected.expression)return false;
      const samples=[-3.1,-2,-.7,.1,.65,1,2.25,3];
      const matches=samples.map(x=>[evaluateExpression(actual.expression!,x),evaluateExpression(expected.expression!,x)]);
      return matches.filter(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)).length>=5&&
        matches.every(([a,b])=>!Number.isFinite(a)&&!Number.isFinite(b)||Math.abs(a-b)<=tolerance);
    }
    if(key==='length')return a.length>=2&&b.length>=2&&Math.abs(metric(actual)-metric(expected))<=tolerance;
    if(key==='direction'){
      if(a.length<2||b.length<2)return false;
      const change=diffAngle(dir(actual),dir(expected));
      return change<=angleTolerance||['line','segment'].includes(expected.kind)&&180-change<=angleTolerance;
    }
    if(key==='position'){
      if(['vector','ray','circle','point','label'].includes(expected.kind))return !!a[0]&&!!b[0]&&distance(a[0],b[0])<=tolerance;
      if(expected.kind==='line'){
        const det=(p:Coordinates)=>Math.abs((b[1][0]-b[0][0])*(p[1]-b[0][1])-(b[1][1]-b[0][1])*(p[0]-b[0][0]))/metric(expected);
        return a.every(p=>det(p)<=tolerance);
      }
      return a.length>0&&(a.every((p,i)=>distance(p,b[i])<=tolerance)||
        ['segment','angle'].includes(expected.kind)&&a.every((p,i)=>distance(p,b[b.length-i-1])<=tolerance));
    }
    return false;
  });
}

export function scoreAdvanced(q:Question, answer:string, legacyScore:LegacyScore):StructuredGrade | undefined {
  const task=structuredTask(q);
  if(!task)return;
  let rows:StructuredCriterion[]=[];
  switch(task.kind){
    case 'multipart': {
      const response=decodeAdvancedResponse(task.kind,answer);
      const scores=new Map<string,number>();
      for(const part of task.parts){
        const value=response?.parts[part.id]??'';
        const sub=scoreAdvanced(part.question,value,legacyScore);
        if(sub&&sub.max>0){
          rows.push(...sub.criteria.map(c=>({...c,id:part.id+'/'+c.id,partId:part.id,nodeId:c.nodeId??part.question.nodeId,
            skillId:c.skillId??part.question.skillId,max:c.max*part.points/sub.max,earned:c.earned*part.points/sub.max})));
          scores.set(part.id,sub.pending?0:sub.earned/sub.max);
          continue;
        }
        let fraction=legacyScore(part.question,value);
        const ecf=part.carryForward;
        const prior=ecf&&measurement(response?.parts[ecf.from]??''),current=measurement(value);
        const reference=measurement(part.question.answer);
        const carries=ecf&&prior&&current&&reference&&fraction<1&&(scores.get(ecf.from)??1)<1&&
          normalize(current.unit)===normalize(reference.unit)&&
          Math.abs(current.value-(prior.value*ecf.multiply+ecf.add))<=ecf.tolerance;
        if(carries)fraction=Math.max(fraction,ecf.credit);
        const rubric=part.question.gradingRule?.criteria??part.question.rubric;
        if(part.question.type==='subjective'&&value.trim()&&rubric?.length){
          const max=rubric.reduce((sum,c)=>sum+c.max,0);
          rows.push(...rubric.map(c=>({...result(part.id+'/'+c.id,c.title,part.points*c.max/max,0),
            partId:part.id, nodeId:part.question.nodeId, skillId:c.skillId, review:c.description,evidence:value})));
        }else{
          rows.push({...result(part.id,part.question.prompt,part.points,fraction,carries?'按前问结果推导，计入错误延续分':undefined),
            partId:part.id,nodeId:part.question.nodeId,skillId:part.question.skillId});
        }
        scores.set(part.id,fraction);
      }
      break;
    }
    case 'error_detection':{
      const response=decodeAdvancedResponse(task.kind,answer), selected=response?.selected??[];
      const falsePositive=selected.filter(id=>!task.errors.some(e=>e.step===id)).length;
      for(const expected of task.errors){
        const value=response?.corrections[expected.step];
        const range=expected.start===undefined||value?.start===expected.start&&value?.end===expected.end;
        const located=selected.includes(expected.step)&&range;
        rows.push(result(expected.step+':location','定位 '+expected.step,expected.locatePoints,
          located?(task.firstOnly?Number(selected.length===1):Math.max(0,1-falsePositive/task.errors.length)):0,expected.errorType));
        rows.push(...fieldCriteria({id:expected.step+':fix',label:'修正 '+expected.step,points:expected.fixPoints,rule:expected.fix},selected.includes(expected.step)?value?.fix:undefined));
        rows.push(...fieldCriteria({id:expected.step+':reason',label:'原因 '+expected.step,points:expected.reasonPoints,rule:expected.reason},selected.includes(expected.step)?value?.reason:undefined));
      }
      break;
    }
    case 'interactive_construction': {
      const objects=(decodeAdvancedResponse(task.kind,answer)?.objects??[]).filter(o=>task.tools.includes(o.kind));
      const all=new Map(task.board.given.map(o=>[o.id,o]));
      const used=new Set<number>();
      const matches=task.objects.flatMap(spec=>objects.map((o,index)=>({spec,o,index,
        checks:geometryChecks(o,spec.expected,spec.checks,spec.tolerance,spec.angleTolerance)})))
        .sort((a,b)=>b.checks.filter(Boolean).length/b.checks.length-a.checks.filter(Boolean).length/a.checks.length);
      const picked=new Map<string,typeof matches[number]>();
      for(const m of matches) if(!used.has(m.index)&&!picked.has(m.spec.id)&&m.checks.some(Boolean)){
        used.add(m.index);picked.set(m.spec.id,m);all.set(m.spec.expected.id,m.o);
      }
      for(const spec of task.objects){
        const m=picked.get(spec.id);
        spec.checks.forEach((key,i)=>rows.push(result(spec.id+':'+key,spec.label+' · '+key,
          spec.points/spec.checks.length,Number(!!m?.checks[i]))));
      }
      for(const relation of task.relations){
        const a=all.get(relation.left),b=all.get(relation.right);
        let passed=false;
        if(a&&b&&a.points.length>=2&&b.points.length>=2){
          const angle=diffAngle(dir(a),dir(b)),t=relation.tolerance;
          if(relation.kind==='parallel')passed=Math.min(angle,180-angle)<=t;
          if(relation.kind==='perpendicular')passed=Math.abs(90-angle)<=t;
          if(relation.kind==='equalLength')passed=Math.abs(metric(a)-metric(b))<=t;
          if(relation.kind==='equalMagnitude')passed=a.magnitude!==undefined&&b.magnitude!==undefined&&Math.abs(a.magnitude-b.magnitude)<=t;
          if(relation.kind==='reflection'||relation.kind==='refraction'){
            try {
              const theta=dir(a),rad=theta*Math.PI/180,tangent=relation.tangentAngle??90;
              const normal=tangent-90;
              const ref=relation.kind==='reflection'?traceReflection({x:Math.cos(rad),y:Math.sin(rad)},tangent)
                :traceRefraction(((theta-normal+540)%360)-180,relation.index1,relation.index2).outgoing;
              const expected=Math.atan2(ref.y,ref.x)*180/Math.PI+(relation.kind==='refraction'?normal:0);
              passed=distance(a.points[1],b.points[0])<=.2&&diffAngle(expected,dir(b))<=t;
            } catch {}
          }
        }
        rows.push(result(relation.id,relation.label,relation.points,Number(passed)));
      }
      break;
    }
    case 'proof_chain': {
      const response=decodeAdvancedResponse(task.kind,answer),known=new Set(task.givens.map(g=>g.id));
      const reasons:string[]=[];
      for(const [index,step] of (response?.steps??[]).entries()){
        const rule=task.rules.find(r=>r.id===step.rule&&r.concludes===step.statement);
        if(!step.statement||!rule){ reasons.push('步骤 '+(index+1)+'：缺少可应用的定理或结论');continue; }
        if(step.premises.includes(step.statement)){reasons.push('步骤 '+(index+1)+'：循环论证');continue;}
        if(!rule.requires.every(p=>step.premises.includes(p))||step.premises.some(p=>!known.has(p))){
          reasons.push('步骤 '+(index+1)+'：条件缺失或使用了尚未证明的结论');continue;
        }
        known.add(step.statement);
      }
      rows=task.milestones.map(m=>result(m.statement,m.label,m.points,Number(known.has(m.statement)),reasons.join('；')||undefined));
      const review=task.alternativeReview;
      if(review)rows.push(...fieldCriteria({id:'original-proof',label:review.label,points:review.points,rule:{kind:'review',criteria:review.criteria}},
        response?.steps.map(s=>[s.conclusion,s.formula,s.reason].filter(Boolean).join(' · ')).filter(Boolean).join('\n')));
      break;
    }
    case 'experiment_design': {
      const values=decodeAdvancedResponse(task.kind,answer)?.fields??{};
      const options=[task.fields.flatMap(f=>fieldCriteria(f,values[f.id])),
        ...(task.alternatives??[]).map(plan=>task.fields.flatMap(f=>fieldCriteria(f,values[f.id],plan.rules[f.id])))];
      rows=options.sort((a,b)=>b.reduce((sum,c)=>sum+c.earned,0)-a.reduce((sum,c)=>sum+c.earned,0))[0];
      break;
    }
    case 'data_analysis': {
      const response=decodeAdvancedResponse(task.kind,answer);
      rows=[...fieldScores(task.fields,response?.fields),...fieldScores(task.plot?.metadata??[],response?.fields),
        ...task.cells.flatMap(c=>fieldCriteria(c.field,response?.cells[c.field.id]))];
      if(task.anomalies)rows.push(result('anomalies',task.anomalies.label,task.anomalies.points,
        Number(task.anomalies.sets.some(s=>equalSet(s,response?.anomalies??[])))));
      if(task.plot?.addPoints){
        const {expected,tolerance,points}=task.plot.addPoints, remaining=[...(response?.points??[])];
        let found=0;
        for(const target of expected){
          const i=remaining.findIndex(p=>distance(p,target)<=tolerance);
          if(i>=0){found++;remaining.splice(i,1);}
        }
        rows.push(result('plot','图上数据点',points,found/Math.max(expected.length,found+remaining.length)));
      }
      if(task.plot?.fit){
        const fit=task.plot.fit;
        for(const key of ['slope','intercept'] as const){
          const v=measurement(response?.fit?.[key]??'');
          rows.push(result('fit:'+key,key==='slope'?'拟合斜率':'拟合截距',fit.points/2,Number(!!v&&Math.abs(v.value-fit[key])<=fit.tolerance)));
        }
      }
      break;
    }
    case 'parameter_exploration':
      rows=fieldScores(task.fields,decodeAdvancedResponse(task.kind,answer)?.fields);
      break;
    case 'condition_analysis': {
      const answerData=decodeAdvancedResponse(task.kind,answer);
      rows=[result('judgment','条件关系',task.judgmentPoints,Number(answerData?.judgment===task.judgment)),
        ...fieldScores(task.fields,answerData?.fields)];
      for(const key of ['sufficient','redundant'] as const){
        const required=task[key];
        if(required)rows.push(result(key,key==='sufficient'?'充分条件组合':'冗余条件',required.points,
          Number(required.sets.some(s=>equalSet(s,answerData?.[key]??[])))));
      }
      break;
    }
    case 'strategy_selection': {
      const response=decodeAdvancedResponse(task.kind,answer),strategy=task.strategies.find(s=>s.id===response?.strategy);
      rows=[result('validity','方法有效性',task.validityPoints,Number(!!strategy?.valid)),...fieldScores(task.fields,response?.fields)];
      if(task.efficiencyPoints)rows.push(result('efficiency','方法效率',task.efficiencyPoints,strategy?.valid?strategy.efficiency:0));
      if(!strategy&&task.allowOther&&response?.other.trim()){
        rows[0]={...rows[0],review:'根据题目条件检查学生自选方法是否有效，允许不同的合法方法。',evidence:response.other};
        const i=rows.findIndex(r=>r.id==='efficiency');
        if(i>=0)rows[i]={...rows[i],review:'根据题目数据和实际解题步骤评价此方法的效率。',evidence:response.other};
      }
      break;
    }
    case 'causal_chain': {
      const response=decodeAdvancedResponse(task.kind,answer);
      const edgeKey=(e:{from:string;to:string;relation:string})=>[e.from,e.to,e.relation].join('\0');
      const observed=new Set(response?.edges.map(edgeKey));
      const top=Math.max(...task.graphs.map(graph=>{
        const expected=new Set(graph.map(edgeKey));
        const correct=[...observed].filter(edge=>expected.has(edge)).length;
        return correct/Math.max(expected.size,observed.size);
      }));
      rows=[result('relations','节点与关系',task.relationPoints,top),...fieldScores(task.fields,response?.fields)];
      break;
    }
  }
  return summarizeStructured(q,task,rows);
}

/** One answer event carries weighted skill evidence, including subparts on different nodes. */
export function structuredTargets(q:Question, grade:StructuredGrade) {
  const values=new Map<string,{nodeId:string;skillId:string;earned:number;max:number}>();
  for(const row of grade.criteria){
    if(row.review||row.selfChecked)continue;
    const nodeId=row.nodeId??q.nodeId,skillId=row.skillId??q.skillId,key=JSON.stringify([nodeId,skillId]);
    const sum=values.get(key)??{nodeId,skillId,earned:0,max:0};
    sum.earned+=row.earned;
    sum.max+=row.max;
    values.set(key,sum);
  }
  return [...values.values()].map(row=>({nodeId:row.nodeId,skillId:row.skillId,score:row.earned/row.max,weight:row.max/grade.max}));
}
