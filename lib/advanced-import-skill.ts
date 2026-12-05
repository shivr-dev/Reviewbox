import { z } from 'zod';
import { advancedExamples } from './advanced-question-examples';
import { nodeSchema, questionSchema } from './importer';
import { ADVANCED_QUESTION_TYPES, LEGACY_QUESTION_TYPES } from './question-registry';

function packDefinition(schema:z.ZodType,name:'knowledge'|'question'):z.core.JSONSchema.JSONSchema {
  const {$schema:_dialect,...definition}=z.toJSONSchema(schema,{io:'input',unrepresentable:'any'});
  const prefix='#/$defs/'+name;
  return JSON.parse(JSON.stringify(definition,(key,value:unknown)=>{
    if(key!=='$ref'||typeof value!=='string')return value;
    if(value==='#')return prefix;
    return value.startsWith('#/')?prefix+value.slice(1):value;
  }));
}

export function advancedImportSchema() {
  const question=packDefinition(questionSchema,'question');
  const knowledge=packDefinition(nodeSchema,'knowledge');
  const properties=question.properties!;
  properties.type={enum:[...LEGACY_QUESTION_TYPES,...ADVANCED_QUESTION_TYPES].map(type=>type.id)};
  const advanced=properties.advanced as z.core.JSONSchema.JSONSchema;
  const variants=advanced.anyOf??advanced.oneOf??[];
  const multipart=variants.find(schema=>(schema.properties?.kind as {const?:unknown})?.const==='multipart');
  const parts=multipart?.properties?.parts;
  const items=typeof parts==='object'?parts.items:undefined;
  if(items&&typeof items==='object'&&!Array.isArray(items)&&items.properties){
    items.properties.question={allOf:[{$ref:'#/$defs/question'},
      {not:{properties:{type:{const:'multipart'}},required:['type']}}]};
  }
  const typed=ADVANCED_QUESTION_TYPES.map(({id})=>({
    if:{properties:{type:{const:id}},required:['type']},
    then:{required:['advanced'],properties:{advanced:{properties:{kind:{const:id}}}}},
  }));
  return {
    $schema:'https://json-schema.org/draft/2020-12/schema',
    title:'Reviewbox Learning Pack v1',
    type:'object',
    required:['schemaVersion','manifest','knowledge','questions'],
    properties:{
      schemaVersion:{const:1},
      manifest:{type:'object',required:['id','version'],properties:{
        id:{type:'string',minLength:1,maxLength:160},
        title:{type:'string',minLength:1,maxLength:300},
        version:{type:'string',minLength:1,maxLength:50,pattern:'^\\d+(?:\\.\\d+){0,3}(?:[-+][\\w.-]+)?$'},
        subject:{enum:['all','chinese','math','english','ce','physics','chemistry','history','biology']},
        description:{type:'string'},changelog:{type:'string'},compatibility:{type:'string',maxLength:200},
        catalog:{type:'object'},scoringPolicy:{type:'object'},
      }},
      knowledge:{type:'array',maxItems:5000,items:{$ref:'#/$defs/knowledge'}},
      questions:{type:'array',maxItems:15000,items:{$ref:'#/$defs/question'}},
      rubrics:{type:'array'},keyterms:{type:'array'},
    },
    $defs:{knowledge,question:{...question,allOf:typed}},
  };
}

export function advancedImportSkill() {
  const example=advancedExamples();
  return [
    '## 高级题型与评分（Reviewbox 2.x，advanced.version 1）',
    '学习包仍使用 schemaVersion 1，旧版六种题型可以混用。高级题将 type 与 advanced.kind 设为相同 ID，并填写 advanced.version。每道题仍要提供独立的参考答案、解析、知识点和能力映射。',
    ...ADVANCED_QUESTION_TYPES.map(type=>'- `'+type.id+'` '+type.label),
    '### 各题型结构',
    '- multipart：公共材料放在父题 passage、media 或 diagram。advanced.parts 每项含 id、points、完整 question。dependsOn 只引用更早的子题 ID。数值错误延续用 carryForward 声明前问 ID、乘加变换、容差和可得分比例。子题不能再嵌套 multipart。',
    '- error_detection：steps 提供带 ID 的原步骤。errors 用 step 指向错误步骤，分别填写定位、修正和原因分。start、end 可选，按原步骤字符串的 UTF-16 偏移标注，end 不含在范围内。',
    '- interactive_construction：board.given 描述题目给定的对象，tools 声明可用工具。objects 为待评分的语义对象及 position、direction 等检查项，relations 声明对象间几何或物理关系并指定容差。无需提供学生图形或截图。',
    '- proof_chain：givens 和 statements 定义可引用的已知与结论，rules 指明 requires 和 concludes，milestones 对可以到达的结论给分。允许多条合法路径，也可用 alternativeReview 定义额外的开放复核评分点。',
    '- experiment_design：fields 按实验要求选用必要作答字段，alternatives 可分别给出其它合理实验方案的规则。题目已知的变量和数据要来自材料，学生要填写的内容保持为空。model 只描述支持的科学模型。',
    '- data_analysis：columns、rows 共享带 ID 的数据表，用 cells 指定待填写的单元格及评分字段。plot 可指定坐标系、要补的点、拟合和图表要素，anomalies 可指定可接受的异常行集合。数值评分说明单位、容差和有效数字。',
    '- parameter_exploration：simulation 提供现有的函数、几何或光学模板。parameters 指定范围、步长和绑定目标。fields 对规律、临界值或证明评分，调整参数本身不计掌握分。',
    '- condition_analysis：options 声明条件，judgment 选择 sufficient、necessary、both 或 insufficient。sufficient 和 redundant 可声明多个合法的 ID 集合，fields 用于理由或反例。',
    '- strategy_selection：strategies 分别声明 valid 和 efficiency，fields 对理由、执行步骤或结果评分。有多种合法策略时都应明确列出，允许自选方法可用 allowOther。',
    '- causal_chain：nodes 定义节点，graphs 提供所有已知可接受的关系图。关系使用 cause、before 或 correlation。fields 检查材料证据或中间推理，关系评分依据语义 ID，与屏幕位置无关。',
    '高级题中的作答字段必须提供 id、label、kind、points、rule。rule.kind 可取 exact、numeric、selection、review。开放评分项使用 review，并写清可观察的评分标准和可接受的替代方案。确定性评分只覆盖能明确判定的条件。',
    '不要从不完整资料补造答案、实验数据或评分标准。保留原始资料并要求作者补齐。所有技能、依赖和资源引用均须可解析。PNG、JPG、WebP 等资源使用 ZIP 内的相对路径，保持与包内引用一致。',
    '常见修复：type 与 advanced.kind 不同则校对实际交互，修正两者。子题依赖缺失则补完整依赖组。单位字段缺失时按原始实验资料确认，不能把测量值猜测成近似值。',
    '完整字段定义可在 Reviewbox 的同一页面下载 `reviewbox-learning-pack.schema.json`。JSON Schema 校验字段结构，知识映射、依赖、评分和资源还要通过导入审核。',
    '### 完整示例学习包（十种题型）',
    '```json\n'+JSON.stringify(example,null,2)+'\n```',
  ].join('\n\n');
}
