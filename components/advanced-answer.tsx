'use client';

import { lazy, Suspense, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CornerDownRight, Magnet, Plus, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { Select as Picker, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { advancedDefinition, decodeAdvancedResponse, type ConstructionObject, type Coordinates, type ResponseField } from '@/lib/question-registry';
import { scoreAdvanced, type StructuredCriterion, type StructuredGrade } from '@/lib/advanced-grading';
import { multipartProgress, structuredTask } from '@/lib/advanced-question-validation';
import { objectiveScore } from '@/lib/question-tools';
import type { Diagram as DiagramSpec, Question } from '@/lib/model';
import type { MathAnswerFormat } from '@/lib/math-input-format';
import Diagram from './diagram';
import MathText from './math-text';
import MathAnswerComposer from './math-answer-input';
import MatchingInput from './matching-input';
import QuestionVisual from './question-visual';

const Board = lazy(()=>import('./answer-coordinate-board'));
const symbols:Record<ConstructionObject['kind'],string>={
  point:'点',segment:'线段',line:'直线',ray:'射线',circle:'圆',angle:'角',vector:'力箭头',function:'函数',label:'标注',
};
const need={point:1,segment:2,line:2,ray:2,circle:2,angle:3,vector:2,function:0,label:1};
const judgment={sufficient:'充分',necessary:'必要',both:'充要',insufficient:'信息不足'};
const emptyFields:Record<string,string|string[]>={};
type Props={question:Question;value:string;onChange:(value:string)=>void;disabled?:boolean;mode?:'practice'|'test'|'preview'};
type Option = {id:string;text:string};
const toggle = (values:string[],id:string)=>values.includes(id)?values.filter(v=>v!==id):[...values,id];
const clean = (value:unknown)=>typeof value==='string'?value:'';
const id = ()=>crypto.randomUUID();
function FormulaField({value,onChange,disabled,format:initial='latex',onFormatChange,name='公式'}:{
  value:string;onChange:(v:string)=>void;disabled?:boolean;format?:MathAnswerFormat;onFormatChange?:(format:MathAnswerFormat)=>void;name?:string;
}) {
  const [format,setFormat]=useState(initial);
  return <MathAnswerComposer value={value} format={onFormatChange?initial:format} onFormatChange={onFormatChange??setFormat}
    name={name} onChange={onChange} disabled={disabled} defaultMixed={initial==='mixed'}/>;
}
function Select({label,options,value,onChange,allowBlank=true}:{label:string;options:Option[];value:string;onChange:(v:string)=>void;allowBlank?:boolean}) {
  const current=options.find(option=>option.id===value);
  return <div className="structured-field"><span>{label}</span>
    <Picker value={value} onValueChange={next=>{if(next!==null)onChange(next);}} modal={false}>
      <SelectTrigger className="structured-select-trigger" aria-label={label} data-empty={!current}>
        <SelectValue>{current?<MathText>{current.text}</MathText>:'请选择'}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} sideOffset={6}
        positionerClassName="structured-select-layer" className="structured-select-menu">
        {allowBlank&&<SelectItem value="" label="请选择" className="structured-select-empty">请选择</SelectItem>}
        {options.map(option=><SelectItem key={option.id} value={option.id} label={option.text}>
          <MathText>{option.text}</MathText>
        </SelectItem>)}
      </SelectContent>
    </Picker>
  </div>;
}
function Checks({label,options,value,onChange}:{label:string;options:Option[];value:string[];onChange:(v:string[])=>void}){
  return <fieldset className="structured-choices"><legend>{label}</legend>{options.map(o=>
    <label className="structured-choice-chip" key={o.id}><input type="checkbox" checked={value.includes(o.id)} onChange={()=>onChange(toggle(value,o.id))}/>
      <span className="structured-choice-mark" aria-hidden="true"><Check size={13}/></span>
      <span><MathText>{o.text}</MathText></span>
    </label>)}</fieldset>;
}
function TextField({label,value,onChange,multiline=false,numeric=false}:{label:string;value:string;onChange:(v:string)=>void;multiline?:boolean;numeric?:boolean}){
  return <label className="structured-field" data-long={multiline?'':undefined}><span>{label}</span>{multiline?
    <textarea rows={2} value={value} onChange={e=>onChange(e.target.value)}/>:
    <input inputMode={numeric?'decimal':undefined} value={value} onChange={e=>onChange(e.target.value)}/>}</label>;
}
function Field({field,value,onChange,disabled}:{field:ResponseField;value?:string|string[];onChange:(v:string|string[])=>void;disabled?:boolean}){
  if(field.kind==='formula')return <div className="structured-field"><span>{field.label}</span><FormulaField
    value={clean(value)} name={field.label} onChange={onChange} disabled={disabled}/></div>;
  if(field.kind==='single')return <Select label={field.label} options={field.options??[]} value={clean(value)} onChange={onChange}/>;
  if(field.kind==='multiple')return <Checks label={field.label} options={field.options??[]} value={Array.isArray(value)?value:[]} onChange={onChange}/>;
  return <TextField label={field.label} value={clean(value)} onChange={onChange} multiline={field.kind==='long'} numeric={field.kind==='number'&&field.rule.kind==='numeric'&&!field.rule.units?.length}/>;
}
function Fields({fields,values=emptyFields,update,disabled}:{fields:ResponseField[];values?:Record<string,string|string[]>;update:(v:Record<string,string|string[]>)=>void;disabled?:boolean}){
  return <div className="structured-fields">{fields.map(f=><Field key={f.id} field={f} value={values[f.id]}
    onChange={value=>update({...values,[f.id]:value})} disabled={disabled}/>)}</div>;
}
export function PlainSubanswer({question,value,onChange,disabled,format,onFormatChange}:Props&{
  format?:MathAnswerFormat;onFormatChange?:(format:MathAnswerFormat)=>void;
}) {
  if(question.type==='matching')return <MatchingInput question={question} value={value} onChange={onChange} disabled={disabled}/>;
  if(question.type==='choice'&&question.options)return <div className="structured-choices" role="group" aria-label="选项">{question.options.map(o=>
    <button type="button" className="secondary" aria-pressed={value===o} key={o} onClick={()=>onChange(o)}><MathText>{o}</MathText></button>)}</div>;
  if(question.subject==='math'||question.subject==='physics')
    return <FormulaField value={value} format={format??'mixed'} onFormatChange={onFormatChange} name="子题作答" onChange={onChange} disabled={disabled}/>;
  return <TextField label="作答" value={value} onChange={onChange} multiline={question.type==='subjective'}/>;
}
export function StructuredFeedback({grade,hidePending=false}:{grade:StructuredGrade;hidePending?:boolean}) {
  const format=(n:number)=>Number(n.toFixed(2)).toString();
  return <section className="structured-feedback" aria-label="分项评分">
    <h3>{format(grade.earned)} / {format(grade.max)}{grade.pending>0&&<small> · {format(grade.pending)} 分待复核</small>}</h3>
    <ul>{grade.criteria.filter(c=>!hidePending||!c.review).map(c=><li key={c.id} data-status={c.review?'pending':c.earned===c.max?'met':'needs-work'}>
      <div><MathText>{c.label}</MathText>{c.detail&&<small>{c.detail}</small>}{c.review&&<small>{c.review}</small>}</div>
      <strong>{c.review?'待复核':format(c.earned)+' / '+format(c.max)}</strong>
    </li>)}</ul>
  </section>;
}

export function StructuredSelfCheck({criteria,values,disabled,onChange}:{
  criteria:StructuredCriterion[];values:Record<string,number>;disabled:boolean;onChange:(id:string,value:number)=>void;
}) {
  return <section className="structured-self-check" aria-label="对照参考答案自评">
    <h3>对照参考答案自评</h3>
    {criteria.map(row=><fieldset key={row.id}>
      <legend><MathText>{row.label}</MathText></legend>
      {row.review&&<p><MathText>{row.review}</MathText></p>}
      {row.evidence&&<blockquote><MathText>{row.evidence}</MathText></blockquote>}
      <div className="structured-self-options">
        {([[0,'未达到'],[.5,'部分达到'],[1,'达到']] as const).map(([value,label])=><button key={value} type="button"
          className="quiet" aria-pressed={values[row.id]===value} disabled={disabled}
          onClick={()=>onChange(row.id,value)}>{label}</button>)}
      </div>
    </fieldset>)}
  </section>;
}
function BoardView(props:Parameters<typeof Board>[0]){
  return <Suspense fallback={<p role="status">正在加载坐标板…</p>}><Board {...props}/></Suspense>;
}
function CoordinateEntry({add}:{add:(p:Coordinates)=>void}){
  const [x,setX]=useState(''),[y,setY]=useState('');
  const valid=!!x.trim()&&!!y.trim()&&Number.isFinite(Number(x))&&Number.isFinite(Number(y));
  return <div className="structured-coordinate-entry">
    <TextField label="横坐标 x" value={x} onChange={setX} numeric/>
    <TextField label="纵坐标 y" value={y} onChange={setY} numeric/>
    <button type="button" className="secondary" disabled={!valid} onClick={()=>{add([+x,+y]);setX('');setY('');}}>加入坐标</button>
  </div>;
}
function Construction({task,value,onChange,disabled}:Props&{task:Extract<NonNullable<Question['advanced']>,{kind:'interactive_construction'}>}){
  const state=decodeAdvancedResponse(task.kind,value)??{objects:[]};
  const [tool,setTool]=useState(task.tools[0]),[picked,setPicked]=useState<Coordinates[]>([]);
  const [label,setLabel]=useState(''),[body,setBody]=useState(''),[magnitude,setMagnitude]=useState(''),[formula,setFormula]=useState('');
  const [snap,setSnap]=useState(true);
  const undo=useRef<ConstructionObject[][]>([]),redo=useRef<ConstructionObject[][]>([]);
  const write=(objects:ConstructionObject[])=>onChange(JSON.stringify({objects}));
  function edit(objects:ConstructionObject[]){
    undo.current=[...undo.current.slice(-39),state.objects];redo.current=[];write(objects);
  }
  function addObject(points:Coordinates[]) {
    if(state.objects.length>=60)return;
    edit([...state.objects,{id:id(),kind:tool,points,label:label.trim()||undefined,
      body:body.trim()||undefined,magnitude:magnitude.trim()&&Number.isFinite(+magnitude)?+magnitude:undefined,
      expression:tool==='function'?formula:undefined,auxiliary:tool==='line'&&auxiliary}]);
    setPicked([]);
  }
  const [auxiliary,setAuxiliary]=useState(false);
  function addPoint(point:Coordinates){
    if(disabled||need[tool]===0)return;
    const next=point.map((v,i)=>{
      const [min,max]=i?task.board.yRange:task.board.xRange;
      return Math.min(max,Math.max(min,snap?Math.round(v/task.board.snap)*task.board.snap:v));
    }) as Coordinates;
    if(picked.some(p=>p[0]===next[0]&&p[1]===next[1]))return;
    const list=[...picked,next];
    if(list.length===need[tool])addObject(list);else setPicked(list);
  }
  const preview= picked.map((p,i)=>({id:'draft-'+i,kind:'point' as const,points:[p]}));
  return <div className="structured-construction">
    <div className="structured-drawing">
      <div className="structured-toolbar structured-drawing-tools" role="group" aria-label="作图工具">
        {task.tools.map(kind=><button className="quiet" type="button" aria-pressed={kind===tool} key={kind} onClick={()=>{setTool(kind);setPicked([]);}}>{symbols[kind]}</button>)}
        <button className="quiet structured-snap" type="button" aria-pressed={snap} aria-label="坐标吸附" onClick={()=>setSnap(v=>!v)}><Magnet size={16}/>吸附</button>
      </div>
      <BoardView spec={task.board} objects={[...state.objects,...preview]} onPoint={disabled?undefined:addPoint}/>
      <div className="structured-toolbar structured-history" role="group" aria-label="作图历史">
      <button type="button" className="quiet" disabled={!undo.current.length} aria-label="撤销"
        onClick={()=>{const prev=undo.current.pop();if(prev){redo.current.push(state.objects);write(prev);}}}><RotateCcw size={17}/></button>
      <button type="button" className="quiet" disabled={!redo.current.length} aria-label="重做"
        onClick={()=>{const next=redo.current.pop();if(next){undo.current.push(state.objects);write(next);}}}><RotateCw size={17}/></button>
      <button type="button" className="quiet" disabled={!state.objects.length&&!picked.length} onClick={()=>{setPicked([]);if(state.objects.length)edit([]);}}>清除作图</button>
      {need[tool]>0&&<span className="structured-point-status" role="status">坐标 {picked.length} / {need[tool]}</span>}
      {tool==='line'&&<label><input type="checkbox" checked={auxiliary} onChange={e=>setAuxiliary(e.target.checked)}/>辅助线</label>}
      </div>
    </div>
    <div className="structured-fields">
      <TextField label="名称或标注" value={label} onChange={setLabel}/>
      {tool==='vector'&&<><TextField label="作用对象" value={body} onChange={setBody}/>
        <TextField label="大小" value={magnitude} onChange={setMagnitude} numeric/></>}
      {tool==='function'&&<><TextField label="函数表达式，如 x^2-1" value={formula} onChange={setFormula}/>
        <button type="button" className="secondary" disabled={!formula.trim()} onClick={()=>addObject([])}>添加函数</button></>}
    </div>
    {tool!=='function'&&<CoordinateEntry add={addPoint}/>}
    {!!state.objects.length&&<ol className="structured-records">{state.objects.map((o,i)=><li key={o.id}>
      <span>{symbols[o.kind]} {o.label} {o.points.map(p=>'('+p.map(n=>Number(n.toFixed(3))).join(', ')+')').join(' → ')}</span>
      <button type="button" className="quiet" aria-label={'删除对象 '+(i+1)} onClick={()=>edit(state.objects.filter(x=>x.id!==o.id))}><Trash2 size={16}/></button>
    </li>)}</ol>}
  </div>;
}

const parameterDiagram = (task:Extract<NonNullable<Question['advanced']>,{kind:'parameter_exploration'}>,values:Record<string,number>):DiagramSpec => {
  let spec=task.simulation;
  const coefficients=task.parameters.filter(p=>p.binding==='functionCoefficient');
  if(spec.type==='semantic'&&spec.kind==='function'&&coefficients.length){
    spec={...spec,functions:spec.functions.map((f,i)=>({...f,expression:coefficients.reduce((s,p)=>
      Number(p.target??0)===i?'('+Math.max(p.min,Math.min(p.max,values[p.id]??p.initial))+')*('+s+')':s,
      f.expression)}))};
  }
  for(const p of task.parameters){
    const v=Math.max(p.min,Math.min(p.max,values[p.id]??p.initial));
    if(spec.type!=='semantic')continue;
    if(spec.kind==='geometry'&&(p.binding==='geometryX'||p.binding==='geometryY'))
      spec={...spec,points:spec.points.map(x=>x.id===p.target?{...x,[p.binding==='geometryX'?'x':'y']:v}:x)};
    if(spec.kind==='optics'&&(p.binding==='incidenceAngle'||p.binding==='refractiveIndex2'))
      spec={...spec,[p.binding]:v};
  }
  return spec;
};

function MultipartAnswer({task,value,onChange,disabled,mode}:Omit<Props,'question'>&{
  task:Extract<NonNullable<Question['advanced']>,{kind:'multipart'}>;
}) {
  const {response,answered}=multipartProgress(task,value);
  const state=response??{parts:{},checkedParts:[],activePart:undefined,formats:{}};
  const [localPart,setLocalPart]=useState<string>();
  const [editing,setEditing]=useState<string>();
  const [stepMotion,setStepMotion]=useState<'forward'|'back'>();
  const [formats,setFormats]=useState<Record<string,MathAnswerFormat>>({});
  const view=useRef<HTMLDivElement>(null),title=useRef<HTMLHeadingElement>(null);
  const resize=useRef<Animation>(undefined),previousHeight=useRef(0),focusStep=useRef(false);
  const current=Math.max(0,task.parts.findIndex(part=>part.id===(localPart??state.activePart)));
  const part=task.parts[current],child=part.question,answer=state.parts[part.id]??'';
  const showFeedback=mode==='practice'&&state.checkedParts.includes(part.id)&&editing!==part.id;
  const last=task.parts.length-1;
  const canVisit=(i:number)=>mode!=='practice'||disabled||i<=current||answered.slice(0,i).every(Boolean);
  const write=(next:typeof state)=>onChange(JSON.stringify(next));

  useLayoutEffect(()=>{
    if(!focusStep.current)return;
    focusStep.current=false;
    title.current?.focus({preventScroll:true});
    const box=view.current,from=previousHeight.current;
    previousHeight.current=0;
    resize.current?.cancel();
    if(!box||!from||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const to=box.getBoundingClientRect().height;
    if(Math.abs(from-to)<2)return;
    const animation=box.animate([{height:`${from}px`},{height:`${to}px`}],{
      duration:300,easing:'cubic-bezier(.22,.65,.3,1)',
    });
    resize.current=animation;
    return ()=>animation.cancel();
  },[part.id]);

  function move(next:number){
    if(next===current||!canVisit(next))return;
    const id=task.parts[next].id;
    previousHeight.current=view.current?.getBoundingClientRect().height??0;
    focusStep.current=true;
    setStepMotion(next>current?'forward':'back');
    setLocalPart(id);
    if(!disabled&&answered.some(Boolean))write({...state,activePart:id});
  }
  const grade=showFeedback&&scoreAdvanced(child,answer,objectiveScore);
  const update=(v:string)=>write({...state,activePart:part.id,formats:{...state.formats,...formats},parts:{...state.parts,[part.id]:v}});
  return <div className="structured-multipart-flow">
    <nav className="structured-part-progress" aria-label="小问导航">
      {task.parts.map((step,i)=><button key={step.id} type="button" className="quiet"
        aria-label={'第 '+(i+1)+' 问'+(answered[i]?'，已作答':'')}
        aria-current={i===current?'step':undefined} data-answered={answered[i]?'':undefined}
        disabled={!canVisit(i)} onClick={()=>move(i)}>{answered[i]&&i!==current?<Check size={16} aria-hidden="true"/>:i+1}</button>)}
    </nav>
    <div ref={view} className="structured-part-viewport">
      <section key={part.id} className="structured-part-pane" data-direction={stepMotion}>
        <div className="structured-part-heading">
          <h3 ref={title} tabIndex={-1}><MathText>{child.prompt}</MathText></h3><span>{part.points} 分</span>
        </div>
        {part.dependsOn.length>0&&<p className="structured-dependency">承接第 {part.dependsOn.map(p=>task.parts.findIndex(x=>x.id===p)+1).join('、')} 问</p>}
        <div className="structured-part-content" data-with-visual={child.diagram||child.media?.length?'':undefined}>
          <div className="structured-part-input">
            {child.passage&&structuredTask(child)?.kind!=='causal_chain'&&<blockquote><MathText>{child.passage}</MathText></blockquote>}
            <fieldset disabled={disabled||showFeedback}>
              {structuredTask(child)
                ? <AdvancedAnswer question={child} value={answer} onChange={update} disabled={disabled||showFeedback} mode={mode}/>
                : <PlainSubanswer question={child} value={answer} onChange={update} disabled={disabled||showFeedback}
                  format={formats[part.id]??state.formats?.[part.id]}
                  onFormatChange={format=>setFormats(old=>({...old,[part.id]:format}))}/>}
            </fieldset>
          </div>
          <QuestionVisual question={child} stage={showFeedback?'solution':'question'}/>
        </div>
        {showFeedback&&<div className="structured-subresult">
          <MathText>{child.answer}</MathText><p><MathText>{child.explanation}</MathText></p>
          {grade&&<StructuredFeedback grade={grade}/>}
        </div>}
      </section>
    </div>
    <div className="structured-part-actions">
      <button className="quiet" type="button" disabled={current===0} onClick={()=>move(current-1)}><ArrowLeft size={17}/>上一问</button>
      {mode==='practice'&&!disabled&&(showFeedback
        ? <button className="quiet" type="button" onClick={()=>setEditing(part.id)}>修改作答</button>
        : <button className="quiet" type="button" disabled={!answered[current]} onClick={()=>{
          setEditing(undefined);
          write({...state,activePart:part.id,checkedParts:[...new Set([...state.checkedParts,part.id])]});
        }}>核对本问</button>)}
      {current<last
        ? <button className="secondary" type="button" disabled={!canVisit(current+1)} onClick={()=>move(current+1)}>下一问<ArrowRight size={17}/></button>
        : <span className="structured-part-total">第 {current+1} / {last+1} 问</span>}
    </div>
  </div>;
}

function DataWorkspace({table,chart,disabled}:{table:ReactNode;chart?:ReactNode;disabled:boolean}) {
  const [pane,setPane]=useState<'answer'|'chart'>('answer');
  return <div className="structured-data" data-chart={chart?'':undefined}>
    {chart&&<nav className="structured-data-switch" aria-label="数据分析工作区">
      <button type="button" className="quiet" aria-pressed={pane==='answer'} onClick={()=>setPane('answer')}>数据与作答</button>
      <button type="button" className="quiet" aria-pressed={pane==='chart'} onClick={()=>setPane('chart')}>图表</button>
    </nav>}
    <div className="structured-data-workspace" data-pane={pane}>
      <fieldset disabled={disabled} className="structured-data-answer">{table}</fieldset>
      {chart&&<fieldset disabled={disabled} className="structured-data-chart">{chart}</fieldset>}
    </div>
  </div>;
}

function CausalAnswer({task,question,value,onChange,disabled}:Props&{
  task:Extract<NonNullable<Question['advanced']>,{kind:'causal_chain'}>;
}) {
  const state=decodeAdvancedResponse(task.kind,value)??{fields:{},edges:[],nodes:[]};
  const nodes=[...task.nodes,...state.nodes];
  const relations=[['cause','导致'],['before','先于'],['correlation','相关']] as const;
  type Edge=(typeof state.edges)[number];
  const [origin,setOrigin]=useState('');
  const [activeEdge,setActiveEdge]=useState<number>();
  const [endpoint,setEndpoint]=useState<'from'|'to'>();
  const write=(next:typeof state)=>onChange(JSON.stringify(next));
  const updateEdge=(i:number,patch:Partial<Edge>)=>write({...state,edges:state.edges.map((edge,j)=>j===i?{...edge,...patch}:edge)});
  const selected=activeEdge===undefined?undefined:state.edges[activeEdge];
  function nodeClick(node:string) {
    if(endpoint&&selected&&activeEdge!==undefined){
      if(node!==selected[endpoint==='from'?'to':'from'])updateEdge(activeEdge,{[endpoint]:node});
      setEndpoint(undefined);
      return;
    }
    if(!origin||origin===node){setOrigin(origin===node?'':node);return;}
    if(state.edges.length>=48)return;
    const existing=state.edges.findIndex(e=>e.from===origin&&e.to===node);
    if(existing>=0)setActiveEdge(existing);
    else{
      write({...state,edges:[...state.edges,{from:origin,to:node,relation:'cause',reason:''}]});
      setActiveEdge(state.edges.length);
    }
    setOrigin('');
  }
  const label=(id:string)=>nodes.find(n=>n.id===id)?.text??'';
  const passage=question.passage&&!question.prompt.includes(question.passage)?question.passage:undefined;
  return <div className="structured-causal" data-with-material={passage?'':undefined}>
    {passage&&<section className="structured-causal-material">
      <h3>阅读材料</h3><div><MathText>{passage}</MathText></div>
    </section>}
    <section className="structured-causal-map" aria-label="关系图">
      <div className="structured-causal-header">
        <h3>连接关系</h3>
        {task.allowNewNodes&&<button type="button" className="quiet" disabled={state.nodes.length>=28}
          onClick={()=>write({...state,nodes:[...state.nodes,{id:id(),text:'待补充环节'}]})}><Plus size={16}/>添加节点</button>}
      </div>
      <span className="structured-causal-status" role="status">{endpoint?'选择新的'+(endpoint==='from'?'起点':'终点'):origin?'选择终点':'选择起点，再选择终点'}</span>
      <div className="structured-causal-nodes" role="group" aria-label="可连接的节点">
        {nodes.map(n=><button key={n.id} type="button" className="quiet" aria-pressed={n.id===origin} onClick={()=>nodeClick(n.id)}>
          <span className="structured-causal-port" aria-hidden="true"/><MathText>{n.text}</MathText>
        </button>)}
      </div>
      {state.nodes.map((node,i)=><TextField key={node.id} label={'中间节点 '+(i+1)} value={node.text}
        onChange={text=>write({...state,nodes:state.nodes.map(n=>n.id===node.id?{...n,text}:n)})}/>)}
      {!!state.edges.length&&<ol className="structured-causal-edges">
        {state.edges.map((edge,i)=><li key={i}><button type="button" className="quiet" aria-pressed={activeEdge===i}
          onClick={()=>{setActiveEdge(activeEdge===i?undefined:i);setEndpoint(undefined);setOrigin('');}}>
          <span><MathText>{label(edge.from)}</MathText></span>
          <span className="structured-causal-arrow">{relations.find(([relation])=>edge.relation===relation)?.[1]}<ArrowRight size={20}/></span>
          <span><MathText>{label(edge.to)}</MathText></span>
        </button></li>)}
      </ol>}
    {selected&&activeEdge!==undefined&&<section className="structured-causal-editor" aria-label="编辑选中的关系">
      <div className="structured-toolbar">
        <CornerDownRight size={18} aria-hidden="true"/>
        <div className="structured-segments" aria-label="关系类型" role="group">
          {relations.map(([relation,text])=><button type="button" key={relation} className="quiet" aria-pressed={selected.relation===relation}
            onClick={()=>updateEdge(activeEdge,{relation})}>{text}</button>)}
        </div>
        <button type="button" className="quiet" aria-pressed={endpoint==='from'} onClick={()=>setEndpoint(endpoint==='from'?undefined:'from')}>换起点</button>
        <button type="button" className="quiet" aria-pressed={endpoint==='to'} onClick={()=>setEndpoint(endpoint==='to'?undefined:'to')}>换终点</button>
        <button type="button" className="quiet" aria-label="删除选中的关系" onClick={()=>{
          write({...state,edges:state.edges.filter((_,i)=>i!==activeEdge)});setActiveEdge(undefined);setEndpoint(undefined);
        }}><Trash2 size={17}/></button>
      </div>
      <TextField label="这条关系的依据" value={selected.reason} onChange={reason=>updateEdge(activeEdge,{reason})}/>
    </section>}
    </section>
    {!!task.fields.length&&<section className="structured-causal-evidence">
      <Fields fields={task.fields} values={state.fields} update={fields=>write({...state,fields})} disabled={disabled}/>
    </section>}
  </div>;
}

function ProofAnswer({task,value,onChange,disabled}:Omit<Props,'question'>&{
  task:Extract<NonNullable<Question['advanced']>,{kind:'proof_chain'}>;
}) {
  const state=decodeAdvancedResponse(task.kind,value)??{steps:[]};
  const [activeId,setActiveId]=useState<string>();
  const [tools,setTools]=useState<'references'|'formula'>('references');
  const step=state.steps.find(item=>item.id===activeId)??state.steps.at(-1);
  const index=step?state.steps.indexOf(step):-1;
  const write=(steps:typeof state.steps)=>onChange(JSON.stringify({steps}));
  function patch(changes:Partial<NonNullable<typeof step>>){
    if(!step)return;
    write(state.steps.map((item,i)=>i===index?{...item,...changes}:item));
  }
  function swap(offset:number){
    const other=index+offset,steps=[...state.steps];
    if(!step||!steps[other])return;
    [steps[index],steps[other]]=[steps[other],steps[index]];
    setActiveId(step.id);
    write(steps);
  }
  function add(){
    const next={id:id(),conclusion:'',formula:'',reason:'',premises:[]};
    write([...state.steps,next]);
    setActiveId(next.id);
  }
  const prior=new Set(state.steps.slice(0,Math.max(0,index)).map(item=>item.statement));
  return <div className="structured-proof">
    <section className="structured-proof-given" aria-label="已知条件">
      <h3>已知条件</h3>
      <ul>{task.givens.map(given=><li key={given.id}><MathText>{given.text}</MathText></li>)}</ul>
    </section>
    <section className="structured-proof-work" aria-label="证明步骤">
      <div className="structured-proof-heading">
        <h3>证明步骤</h3>
        <button type="button" className="secondary" disabled={disabled||state.steps.length>=40} onClick={add}>
          <Plus size={16}/>{state.steps.length?'添加一步':'写第一步'}
        </button>
      </div>
      {step&&<div className="structured-proof-switch">
        <nav className="structured-proof-index" aria-label="切换证明步骤">
          {state.steps.map((item,i)=><button type="button" key={item.id} className="quiet"
            aria-label={'第 '+(i+1)+' 步'} aria-current={item===step?'step':undefined} onClick={()=>setActiveId(item.id)}>{i+1}</button>)}
        </nav>
        <div className="structured-toolbar structured-proof-order" role="group" aria-label="整理当前步骤">
          <button type="button" className="quiet" disabled={index===0} aria-label="上移这一步" onClick={()=>swap(-1)}><ArrowUp size={16}/></button>
          <button type="button" className="quiet" disabled={index===state.steps.length-1} aria-label="下移这一步" onClick={()=>swap(1)}><ArrowDown size={16}/></button>
          <button type="button" className="quiet" aria-label="删除这一步" onClick={()=>write(state.steps.filter(item=>item!==step))}><Trash2 size={16}/></button>
        </div>
      </div>}
      {step&&<section key={step.id} className="structured-proof-step">
        <div className="structured-proof-fields">
          <TextField label="结论" value={step.conclusion} onChange={conclusion=>patch({conclusion})}/>
          <TextField label="依据" value={step.reason} onChange={reason=>patch({reason})}/>
        </div>
        <div className="structured-segments structured-proof-tools" role="group" aria-label="证明工具">
          <button type="button" className="quiet" aria-pressed={tools==='references'} onClick={()=>setTools('references')}>引用条件</button>
          <button type="button" className="quiet" aria-pressed={tools==='formula'} onClick={()=>setTools('formula')}>公式</button>
        </div>
        <div className="structured-proof-fields" hidden={tools!=='references'}>
          <Select label="对应结论" options={task.statements} value={step.statement??''} onChange={statement=>patch({statement:statement||undefined})}/>
          <Select label="引用定理" options={task.rules.map(rule=>({id:rule.id,text:rule.label}))} value={step.rule??''}
            onChange={rule=>patch({rule:rule||undefined})}/>
          <Checks label="使用的已知条件和前序结论" options={[...task.givens,...task.statements.filter(item=>prior.has(item.id)||step.premises.includes(item.id))]}
            value={step.premises} onChange={premises=>patch({premises})}/>
        </div>
        <div className="structured-proof-formula" hidden={tools!=='formula'}>
          <FormulaField value={step.formula} format={step.formulaFormat??'latex'} name="本步公式"
            onFormatChange={formulaFormat=>patch({formulaFormat})} onChange={formula=>patch({formula})} disabled={disabled}/>
        </div>
      </section>}
    </section>
  </div>;
}

export default function AdvancedAnswer({question,value,onChange,disabled=false,mode='practice'}:Props) {
  const task=structuredTask(question);
  if(!task)return null;
  const write=(state:unknown)=>onChange(JSON.stringify(state));
  let content:ReactNode;
  switch(task.kind){
    case 'multipart':
      content=<MultipartAnswer key={question.id} task={task} value={value} onChange={onChange} disabled={disabled} mode={mode}/>;
      break;
    case 'error_detection': {
      const state=decodeAdvancedResponse(task.kind,value)??{selected:[],corrections:{}};
      content=<ol className="structured-steps">{task.steps.map(step=>{
        const selected=state.selected.includes(step.id),correction=state.corrections[step.id]??{fix:'',reason:''};
        const update=(v:Partial<typeof correction>)=>write({...state,corrections:{...state.corrections,[step.id]:{...correction,...v}}});
        return <li key={step.id}>
          <button type="button" className="secondary structured-step-select" aria-pressed={selected} onClick={()=>write({...state,selected:task.firstOnly?(selected?[]:[step.id]):toggle(state.selected,step.id)})}><MathText>{step.text}</MathText></button>
          {selected&&<div className="structured-fields">
            <label className="structured-field structured-mark"><span>在步骤内选中错误片段</span><textarea readOnly rows={2} value={step.text}
              onSelect={e=>{const {selectionStart,selectionEnd}=e.currentTarget;if(selectionEnd>selectionStart)update({start:selectionStart,end:selectionEnd});}}/>
              {correction.start!==undefined&&<small>已标记「{step.text.slice(correction.start,correction.end)}」</small>}
            </label>
            <TextField label="修正内容" multiline value={correction.fix} onChange={fix=>update({fix})}/>
            <TextField label="错误原因" multiline value={correction.reason} onChange={reason=>update({reason})}/>
          </div>}
        </li>;
      })}</ol>;
      break;
    }
    case 'interactive_construction':
      content=<Construction task={task} question={question} value={value} onChange={onChange} disabled={disabled}/>;
      break;
    case 'proof_chain':
      content=<ProofAnswer key={question.id} task={task} value={value} onChange={onChange} disabled={disabled}/>;
      break;
    case 'experiment_design':{
      const state=decodeAdvancedResponse(task.kind,value)??{fields:{}};
      content=<div className="structured-lab">{task.model&&<Diagram spec={task.model}/>}
        <Fields fields={task.fields} values={state.fields} update={fields=>write({fields})} disabled={disabled}/></div>;
      break;
    }
    case 'data_analysis':{
      const state=decodeAdvancedResponse(task.kind,value)??{fields:{},cells:{},points:[],anomalies:[],fit:undefined};
      const plot=task.plot;
      const plotted:ConstructionObject[]=plot?task.rows.flatMap(row=>{
        const x=row.cells[plot.x],y=row.cells[plot.y];
        return typeof x==='number'&&typeof y==='number'?[{id:row.id,kind:'point',points:[[x,y]]}]:[];
      }):[];
      const points:ConstructionObject[]=state.points.map((p,i)=>({id:'point-'+i,kind:'point',points:[p]}));
      if(state.fit?.slope.trim()&&state.fit.intercept.trim()&&Number.isFinite(+state.fit.slope)&&Number.isFinite(+state.fit.intercept))
        points.push({id:'fit',kind:'function',points:[],expression:'('+state.fit.slope+')*x+('+state.fit.intercept+')'});
      const add=(point:Coordinates)=>{
        if(state.points.length>=80)return;
        const next=plot?point.map((p)=>Number((Math.round(p/plot.board.snap)*plot.board.snap).toPrecision(9))) as Coordinates:point;
        write({...state,points:[...state.points,next]});
      };
      content=<DataWorkspace key={question.id} disabled={disabled} table={<>
        <div className="structured-table-wrap" tabIndex={0} role="region" aria-label="实验与分析数据"><table><caption className="sr-only">实验与分析数据</caption><thead><tr>
          {task.anomalies&&<th scope="col">标记异常</th>}
          {task.columns.map(c=><th key={c.id} scope="col">{c.label}{c.unit&&'（'+c.unit+'）'}</th>)}
        </tr></thead><tbody>{task.rows.map((row,i)=><tr key={row.id}>
          {task.anomalies&&<td><input type="checkbox" aria-label={'第 '+(i+1)+' 行为异常'} checked={state.anomalies.includes(row.id)}
            onChange={()=>write({...state,anomalies:toggle(state.anomalies,row.id)})}/></td>}
          {task.columns.map(col=>{
            const cell=task.cells.find(c=>c.row===row.id&&c.column===col.id);
            return <td key={col.id}>{cell?<div className="structured-table-cell-input"><Field field={{...cell.field,label:'第 '+(i+1)+' 行 '+col.label}} value={state.cells[cell.field.id]}
              onChange={value=>write({...state,cells:{...state.cells,[cell.field.id]:value}})} disabled={disabled}/></div>:row.cells[col.id]??'—'}</td>;
          })}
        </tr>)}</tbody></table></div>
        <Fields fields={task.fields} values={state.fields} update={fields=>write({...state,fields})} disabled={disabled}/>
      </>} chart={plot&&<section className="structured-data-plot" aria-label="图表">
          <header className="structured-plot-title">
            <h3>{task.columns.find(c=>c.id===plot.x)?.label} × {task.columns.find(c=>c.id===plot.y)?.label}</h3>
            {plot.addPoints&&<button type="button" className="quiet" aria-label="撤销最后一点" title="撤销最后一点"
              disabled={!state.points.length} onClick={()=>write({...state,points:state.points.slice(0,-1)})}><RotateCcw size={16}/></button>}
          </header>
          <BoardView spec={{...plot.board,given:[...plot.board.given,...plotted]}} objects={points}
            plot={plot.type==='scatter'?undefined:plot.type} onPoint={plot.addPoints&&!disabled?add:undefined}/>
          {plot.addPoints&&<CoordinateEntry add={add}/>}
          {plot.fit&&<div className="structured-data-fit">
            <TextField label="拟合斜率" numeric value={state.fit?.slope??''} onChange={slope=>write({...state,fit:{slope,intercept:state.fit?.intercept??''}})}/>
            <TextField label="拟合截距" numeric value={state.fit?.intercept??''} onChange={intercept=>write({...state,fit:{slope:state.fit?.slope??'',intercept}})}/>
          </div>}
          <Fields fields={plot.metadata??[]} values={state.fields} update={fields=>write({...state,fields})} disabled={disabled}/>
        </section>}
      />;
      break;
    }
    case 'parameter_exploration':{
      const state=decodeAdvancedResponse(task.kind,value)??{fields:{},values:{},observations:[]};
      const controls=mode!=='test'||task.allowDuringTest;
      const values=Object.fromEntries(task.parameters.map(p=>[p.id,state.values[p.id]??p.initial]));
      const base=task.simulation;
      const display=parameterDiagram(task,controls?values:{});
      const liveFunctions=base.type==='semantic'&&base.kind==='function'&&!base.regions?.length
        &&base.functions.every(f=>!f.label)&&display.type==='semantic'&&display.kind==='function'
        ? display.functions.map(f=>f.expression):undefined;
      content=<div className="structured-lab">
        <Diagram spec={liveFunctions?base:display} liveFunctions={liveFunctions}/>
        {controls&&<div className="structured-parameters">{task.parameters.map(p=>{
          const update=(n:number)=>{if(Number.isFinite(n))write({...state,values:{...values,[p.id]:Math.max(p.min,Math.min(p.max,n))}});};
          return <div key={p.id}><label>{p.label}<input type="range" min={p.min} max={p.max} step={p.step}
            value={values[p.id]} onChange={e=>update(+e.target.value)}/></label><input type="number" min={p.min} max={p.max}
            step={p.step} value={values[p.id]} aria-label={p.label+'数值'} onChange={e=>update(e.target.valueAsNumber)}/></div>;
        })}
          {mode!=='test'&&<><button type="button" className="quiet" disabled={state.observations.length>=24}
            onClick={()=>write({...state,observations:[...state.observations,values]})}>记录当前参数</button>
            {!!state.observations.length&&<ol className="structured-observations">{state.observations.map((observation,i)=><li key={i}>
              {task.parameters.map(p=>p.label+' '+(observation[p.id]??p.initial)).join(' · ')}
            </li>)}</ol>}
          </>}
        </div>}
        <Fields fields={task.fields} values={state.fields} update={fields=>write({...state,fields})} disabled={disabled}/>
      </div>;
      break;
    }
    case 'condition_analysis':{
      const state=decodeAdvancedResponse(task.kind,value)??{fields:{},sufficient:[],redundant:[],judgment:undefined};
      content=<div className="structured-fields">
        <fieldset className="structured-choices structured-judgment"><legend>条件与结论的关系</legend>
          {Object.entries(judgment).map(([judgment,label])=><button type="button" key={judgment} className="secondary"
            aria-pressed={state.judgment===judgment} onClick={()=>write({...state,judgment})}>{label}</button>)}
        </fieldset>
        {task.sufficient&&<Checks label="可用于充分推导的条件" options={task.options} value={state.sufficient} onChange={sufficient=>write({...state,sufficient})}/>}
        {task.redundant&&<Checks label="冗余条件" options={task.options} value={state.redundant} onChange={redundant=>write({...state,redundant})}/>}
        <Fields fields={task.fields} values={state.fields} update={fields=>write({...state,fields})} disabled={disabled}/>
      </div>;
      break;
    }
    case 'strategy_selection':{
      const state=decodeAdvancedResponse(task.kind,value)??{fields:{},strategy:undefined,other:''};
      content=<div className="structured-fields">
        <Select label="选择解法" options={task.strategies.map(s=>({id:s.id,text:s.label}))} value={state.strategy??''}
          onChange={strategy=>write({...state,strategy:strategy||undefined})}/>
        {!state.strategy&&task.allowOther&&<TextField label="自选方法" value={state.other} onChange={other=>write({...state,other})}/>}
        <Fields fields={task.fields} values={state.fields} update={fields=>write({...state,fields})} disabled={disabled}/>
      </div>;
      break;
    }
    case 'causal_chain':
      content=<CausalAnswer key={question.id} task={task} question={question} value={value} onChange={onChange} disabled={disabled}/>;
      break;
  }
  const label=advancedDefinition(task.kind)?.label;
  return <fieldset className={'structured-answer structured-'+task.kind} aria-label={label}
    disabled={disabled&&task.kind!=='multipart'&&task.kind!=='data_analysis'}>
    {content}
  </fieldset>;
}
