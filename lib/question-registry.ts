import { z } from 'zod';
import { diagramSchema } from './diagram-spec';
import type { Question, Subject } from './model';

const id = z.string().regex(/^(?!__proto__$|constructor$|prototype$)[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,79}$/);
const text = z.string().trim().min(1).max(8000);
const input = z.string().max(12000);
const number = z.number().finite().min(-1e9).max(1e9);
const points = z.number().positive().max(1000);
const version = z.literal(1);
const ids = z.array(id).max(80);
const idsRequired = ids.min(1);
const xy = z.tuple([number, number]);
const choices = z.array(z.object({id, text})).min(2).max(40);
const fieldRule = z.discriminatedUnion('kind', [
  z.object({kind:z.literal('exact'), accepted:z.array(text).min(1).max(30)}),
  z.object({kind:z.literal('numeric'), value:number, absolute:z.number().min(0).max(1e9).default(0),
    relative:z.number().min(0).max(1).default(0), units:z.array(text).max(20).optional(),
    significantFigures:z.number().int().min(1).max(12).optional()}),
  z.object({kind:z.literal('selection'), sets:z.array(ids).min(1).max(30)}),
  z.object({kind:z.literal('review'), criteria:text}),
]);
const field = z.object({id,label:text,kind:z.enum(['text','formula','number','single','multiple','long']),
  options:choices.optional(),points,rule:fieldRule,skillId:id.optional()});
const fields = z.array(field).max(44);
const diagram = diagramSchema.optional();
const weight = z.number().positive().max(1);
const shape = z.object({id,kind:z.enum(['point','segment','line','ray','circle','angle','vector','function','label']),
  points:z.array(xy).max(3).default([]),label:z.string().max(80).optional(),body:z.string().max(100).optional(),
  magnitude:z.number().finite().min(0).max(1e9).optional(),expression:z.string().max(180).optional(),auxiliary:z.boolean().optional()});
const shapeCheck = z.object({id,label:text,points,
  expected:shape,checks:z.array(z.enum(['position','direction','length','label','body','magnitude','function'])).min(1).max(7),
  tolerance:z.number().positive().max(100).default(0.15),angleTolerance:z.number().positive().max(45).default(5)});
const relation = z.object({id,label:text,points,left:id,right:id,
  kind:z.enum(['parallel','perpendicular','equalLength','reflection','refraction','equalMagnitude']),
  tolerance:z.number().positive().max(45).default(5), tangentAngle:number.optional(), index1:z.number().positive().max(20).optional(),
  index2:z.number().positive().max(20).optional()});
const graph = z.object({
  xRange:z.tuple([number,number]).default([-5,5]),yRange:z.tuple([number,number]).default([-5,5]),
  snap:z.number().positive().max(10).default(.25),given:z.array(shape).max(70).default([]),
});
const proofItem = z.object({id,text});
const proofStep = z.object({id,statement:id.optional(),conclusion:input.default(''),formula:input.default(''),
  formulaFormat:z.enum(['text','latex','mixed']).optional(),reason:input.default(''),rule:id.optional(),premises:ids.default([])});
const correction = z.object({fix:input.default(''),reason:input.default(''),start:z.number().int().min(0).optional(),
  end:z.number().int().min(1).optional()});
const edge = z.object({from:id,to:id,relation:z.enum(['cause','before','correlation']),reason:input.default('')});
const answers = z.record(id,z.union([input,ids]));
const emptyFields = {fields:answers.default({})};
const advanced = {
  multipart: {
    label:'多问递进综合题', view:'multipart',
    content:z.object({kind:z.literal('multipart'),version, parts:z.array(z.object({
      id,points, question:z.custom<Question>(value=>!!value && typeof value==='object' && !Array.isArray(value)),
      dependsOn:ids.default([]),
      carryForward:z.object({from:id,multiply:number.default(1),add:number.default(0),
        tolerance:z.number().positive().max(100),credit:weight}).optional(),
    })).min(2).max(18)}),
    response:z.object({
      parts:z.record(id,input),
      checkedParts:ids.default([]),
      activePart:id.optional(),
      formats:z.record(id,z.enum(['text','latex','mixed'])).optional(),
    }),
  },
  error_detection: {
    label:'错误定位与修正题',view:'errors',
    content:z.object({kind:z.literal('error_detection'),version, steps:z.array(proofItem).min(2).max(40),
      firstOnly:z.boolean().default(false), errors:z.array(z.object({step:id,errorType:text,
        start:z.number().int().min(0).optional(),end:z.number().int().min(1).optional(),
        fix:fieldRule,reason:fieldRule,locatePoints:points,fixPoints:points,reasonPoints:points})).min(1).max(20)}),
    response:z.object({selected:ids, corrections:z.record(id,correction)}),
  },
  interactive_construction: {
    label:'交互式作图题',view:'construction',
    content:z.object({kind:z.literal('interactive_construction'),version,board:graph,
      tools:z.array(shape.shape.kind).min(1).max(9), objects:z.array(shapeCheck).max(35),
      relations:z.array(relation).max(35).default([])}),
    response:z.object({objects:z.array(shape).max(60)}),
  },
  proof_chain: {
    label:'证明链构建题',view:'proof',
    content:z.object({kind:z.literal('proof_chain'),version,givens:z.array(proofItem).min(1).max(35),
      statements:z.array(proofItem).min(1).max(50),
      rules:z.array(z.object({id,label:text,requires:idsRequired,concludes:id})).min(1).max(90),
      milestones:z.array(z.object({statement:id,label:text,points})).min(1).max(30),
      alternativeReview:z.object({label:text,criteria:text,points}).optional()}),
    response:z.object({steps:z.array(proofStep).max(40)}),
  },
  experiment_design: {
    label:'实验探究设计题',view:'lab',
    content:z.object({kind:z.literal('experiment_design'),version, fields:fields.min(1),
      alternatives:z.array(z.object({label:text,rules:z.record(id,fieldRule)})).max(15).optional(),model:diagram}),
    response:z.object(emptyFields),
  },
  data_analysis: {
    label:'数据分析与图表作答题',view:'data',
    content:z.object({kind:z.literal('data_analysis'),version,
      columns:z.array(z.object({id,label:text,unit:z.string().max(50).optional()})).min(1).max(12),
      rows:z.array(z.object({id,cells:z.record(id,z.union([text,number,z.null()]))})).min(1).max(160),
      cells:z.array(z.object({row:id,column:id,field})).max(50).default([]),
      anomalies:z.object({label:text, sets:z.array(ids).min(1),points}).optional(),
      plot:z.object({type:z.enum(['scatter','line','bar']),board:graph,x:id,y:id,
        addPoints:z.object({expected:z.array(xy).min(1).max(60),tolerance:z.number().positive(),points}).optional(),
        fit:z.object({slope:number,intercept:number,tolerance:z.number().positive(),points}).optional(),
        metadata:fields.optional()}).optional(), fields:fields.default([])}),
    response:z.object({...emptyFields,cells:answers.default({}),anomalies:ids.default([]),points:z.array(xy).max(80).default([]),
      fit:z.object({slope:input,intercept:input}).optional()}),
  },
  parameter_exploration: {
    label:'动态参数探究题',view:'parameters',
    content:z.object({kind:z.literal('parameter_exploration'),version,
      parameters:z.array(z.object({id,label:text,min:number,max:number,initial:number,step:z.number().positive(),
        binding:z.enum(['functionCoefficient','geometryX','geometryY','incidenceAngle','refractiveIndex2']),
        target:id.optional()})).min(1).max(6), simulation:diagramSchema,
      fields:fields.min(1),allowDuringTest:z.boolean().default(true)}),
    response:z.object({...emptyFields,values:z.record(id,number).default({}),observations:z.array(z.record(id,number)).max(24).default([])}),
  },
  condition_analysis: {
    label:'条件充分性判断题',view:'conditions',
    content:z.object({kind:z.literal('condition_analysis'),version, options:choices,
      judgment:z.enum(['sufficient','necessary','both','insufficient']),judgmentPoints:points,
      sufficient:z.object({sets:z.array(ids).min(1),points}).optional(),
      redundant:z.object({sets:z.array(ids).min(1),points}).optional(),fields:fields.min(1)}),
    response:z.object({...emptyFields,judgment:z.enum(['sufficient','necessary','both','insufficient']).optional(),
      sufficient:ids.default([]),redundant:ids.default([])}),
  },
  strategy_selection: {
    label:'解题策略选择题',view:'strategies',
    content:z.object({kind:z.literal('strategy_selection'),version,
      strategies:z.array(z.object({id,label:text,valid:z.boolean(),efficiency:z.number().min(0).max(1)})).min(1).max(20),
      validityPoints:points,efficiencyPoints:points.optional(),allowOther:z.boolean().default(true),fields:fields.min(1)}),
    response:z.object({...emptyFields,strategy:id.optional(),other:input.default('')}),
  },
  causal_chain: {
    label:'因果关系构建题',view:'causal',
    content:z.object({kind:z.literal('causal_chain'),version,nodes:z.array(proofItem).min(2).max(35),
      graphs:z.array(z.array(edge.omit({reason:true})).min(1).max(35)).min(1).max(15),
      relationPoints:points,fields:fields.default([]),allowNewNodes:z.boolean().default(false)}),
    response:z.object({...emptyFields,edges:z.array(edge).max(48),nodes:z.array(proofItem).max(28).default([])}),
  },
} as const;

const legacy = {
  recall:'回忆卡',choice:'选择题',blank:'填空题',matching:'连线题',pinyin:'看拼音写汉字',subjective:'主观表达',
} as const;
export type AdvancedQuestionType = keyof typeof advanced;
export type LegacyQuestionType = keyof typeof legacy;
export type AdvancedTask = { [T in AdvancedQuestionType]: z.infer<(typeof advanced)[T]['content']> }[AdvancedQuestionType];
export type AdvancedResponse = { [T in AdvancedQuestionType]: z.infer<(typeof advanced)[T]['response']> }[AdvancedQuestionType];
export type AdvancedResponseByKind<T extends AdvancedQuestionType> = z.infer<(typeof advanced)[T]['response']>;
export type ResponseField = z.infer<typeof field>;
export type FieldRule = z.infer<typeof fieldRule>;
export type ConstructionObject = z.infer<typeof shape>;
export type ConstructionBoard = z.infer<typeof graph>;
export type Coordinates = z.infer<typeof xy>;
export const LEGACY_QUESTION_TYPES = (Object.keys(legacy) as LegacyQuestionType[]).map(type =>
  ({id:type,label:legacy[type]}));
export const ADVANCED_QUESTION_TYPES = (Object.keys(advanced) as AdvancedQuestionType[]).map(type =>
  ({id:type,label:advanced[type].label}));
const everySubject: readonly Subject[] = ['math','physics','chemistry','biology','chinese','english','history','ce'];
export const questionRegistry = {
  ...Object.fromEntries(LEGACY_QUESTION_TYPES.map(({id,label})=>
    [id,{id,label,version:1,subjects:everySubject,web:true,watch:true,view:id,response:input,grading:'existing'}])),
  ...Object.fromEntries(ADVANCED_QUESTION_TYPES.map(({id})=>
    [id,{...advanced[id],id,version:1,subjects:everySubject,web:true,watch:false,grading:'deterministic+rubric'}])),
};
export function advancedDefinition(type: string) {
  return Object.hasOwn(advanced,type) ? advanced[type as AdvancedQuestionType] : undefined;
}
export const watchSupportsQuestion = (q: Pick<Question,'type'>) => questionRegistry[q.type]?.watch === true;
export const advancedContentSchema = z.discriminatedUnion('kind', [
  advanced.multipart.content,advanced.error_detection.content,advanced.interactive_construction.content,
  advanced.proof_chain.content,advanced.experiment_design.content,advanced.data_analysis.content,
  advanced.parameter_exploration.content,advanced.condition_analysis.content,advanced.strategy_selection.content,
  advanced.causal_chain.content,
]);

export function decodeAdvancedResponse<T extends AdvancedQuestionType>(
  type:T,value:string,
): AdvancedResponseByKind<T> | undefined {
  try {
    const parsed = advanced[type].response.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data as AdvancedResponseByKind<T> : undefined;
  } catch {
    return undefined;
  }
}
