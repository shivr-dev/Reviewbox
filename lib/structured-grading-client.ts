import type { Question } from './model';
import { scoreAdvanced, summarizeStructured, type StructuredGrade } from './advanced-grading';
import { gradeAnswer } from './ai-client';
import { objectiveScore } from './question-tools';

export async function gradeStructuredAnswer(question:Question,answer:string):Promise<StructuredGrade|undefined>{
  const local=scoreAdvanced(question,answer,objectiveScore);
  if(!local?.pending)return local;
  const pending=local.criteria.filter(row=>row.review);
  const resolved=new Map<string,number>();
  const models=new Set<string>();
  for(let offset=0;offset<pending.length;offset+=8){
    const group=pending.slice(offset,offset+8);
    const rubric=group.map((row,i)=>({id:'review-'+i,title:row.label.slice(0,180),description:row.review!.slice(0,3000),
      max:10,skillId:question.skillId}));
    const evidence=group.map((row,i)=>rubric[i].id+' '+row.label.slice(0,180)+'\n'+
      (row.evidence??'').slice(0,1700)).join('\n\n').slice(0,16000);
    const grade=await gradeAnswer({...question,type:'subjective',advanced:undefined,gradingRule:undefined,
      options:undefined,matching:undefined,examTask:undefined,rubric},evidence);
    models.add(grade.model);
    group.forEach((row,i)=>{
      const criterion=grade.criteria.find(c=>c.id===rubric[i].id);
      if(!criterion||!Number.isFinite(criterion.score)||criterion.score<0||criterion.score>10)
        throw Error('评分复核尚不完整，已保留作答草稿。');
      resolved.set(row.id,criterion.score*row.max/10);
    });
  }
  return {...summarizeStructured(question,local.task,local.criteria.map(row=>{
    const score=resolved.get(row.id);
    return score===undefined?row:{...row,earned:score,review:undefined,detail:'依据固定评分规则完成复核'};
  })),reviewModel:[...models].join(' · ')};
}
