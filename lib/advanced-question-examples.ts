import type { Node, Pack, Question, Subject } from './model';
import { advancedContentSchema, type AdvancedTask } from './question-registry';

const topics:Record<string,{subject:Subject;title:string;skill:string}> = {
  algebra:{subject:'math',title:'一次关系',skill:'数量关系与推导'},
  geometry:{subject:'math',title:'平行与垂直',skill:'几何作图与证明'},
  lab:{subject:'physics',title:'单摆的周期',skill:'控制变量与测量'},
  data:{subject:'physics',title:'弹簧伸长',skill:'数据作图与拟合'},
  history:{subject:'history',title:'交通与城市商业',skill:'史料支持的因果推断'},
};
const exact=(...accepted:string[])=>({kind:'exact',accepted});
const numeric=(value:number,absolute=0)=>({kind:'numeric',value,absolute});
const field=(id:string,label:string,rule:object,points=2,kind='text')=>({id,label,kind,points,rule});
const limits={xRange:[-4,4],yRange:[-3,4],snap:.25};
const point=(id:string,x:number,y:number)=>({id,kind:'point',points:[[x,y]],label:id});
function core(id:string,topic:string,prompt:string,answer:string,explanation:string,type:string):Question {
  return {id,nodeId:'advanced-example-'+topic,skillId:'apply',subject:topics[topic].subject,prompt,answer,explanation,type,
    schemaVersion:1,difficulty:2,expectedSeconds:120,source:'Reviewbox · 高级题型示例',tags:['示例'],variant:id,version:'1.0.0'};
}
function advanced(id:string,topic:string,prompt:string,answer:string,explanation:string,input:unknown):Question {
  const task:AdvancedTask=advancedContentSchema.parse(input);
  return {...core(id,topic,prompt,answer,explanation,task.kind),advanced:task};
}
export function advancedExamples():Pack {
  const knowledge:Node[]=Object.entries(topics).map(([key,n])=>({
    id:'advanced-example-'+key,subject:n.subject,title:n.title,course:'高级作答示例',unit:n.title,chapter:n.title,
    description:n.title,skills:[{id:'apply',title:n.skill,difficulty:2}],importance:.75,examWeight:.65,
    prerequisites:[],relatedNodes:[],source:'Reviewbox',version:'1.0.0',
  }));
  const questions=[
    advanced('advanced-multipart','algebra','用一次关系计算两次记录',
      '（1）4。（2）9。（3）增加 2。','第二问若使用第一问自己的数值，按给定关系正确推导可获部分分。',{
        version:1,kind:'multipart',parts:[
          {id:'a',points:2,question:core('advanced-multipart-a','algebra','解方程 $2x+1=9$。','4','移项后除以 2。','blank')},
          {id:'b',points:3,dependsOn:['a'],carryForward:{from:'a',multiply:2,add:1,tolerance:.001,credit:2/3},
            question:core('advanced-multipart-b','algebra','用第一问的结果求 $y=2x+1$。','9','将 x 代入 y 的表达式。','blank')},
          {id:'c',points:1,dependsOn:['b'],question:{...core('advanced-multipart-c','algebra','每当 $x$ 增加 1，$y$ 怎样变化？',
            '增加 2','一次关系的斜率是 2。','choice'),options:['增加 1','增加 2','保持不变']}},
        ],
      }),
    advanced('advanced-error','algebra','找出方程推导中的第一处错误',
      '第 2 步错误。两边同时减 3，得到 $2x=6$。','移项不是直接改变等式的其中一边。',{
        version:1,kind:'error_detection',firstOnly:true,steps:[
          {id:'s1',text:'展开原式，得到 2x + 3 = 9。'},
          {id:'s2',text:'把左边的 3 移到右边相加，得到 2x = 12。'},
          {id:'s3',text:'等式两边同时除以 2，得到 x = 6。'},
        ], errors:[{step:'s2',errorType:'等式变形',locatePoints:1,fixPoints:2,reasonPoints:1,
          fix:exact('2x = 6','两边同时减去 3，得到 2x = 6'),reason:exact('两边同时减 3','等式两边应同时减去 3')}],
      }),
    advanced('advanced-construction','geometry','作出穿过 A 的垂线',
      '经过 A(1,1) 的竖直直线。','它经过 A，且与已知水平线的夹角为 90°。',{
        version:1,kind:'interactive_construction',tools:['point','line','segment','ray','circle','angle','label'],
        board:{...limits,given:[point('A',1,1),{id:'base',kind:'line',points:[[-3,0],[3,0]],label:'l'}]},
        objects:[{id:'through-A',label:'经过 A 的垂线',points:2,expected:{id:'perpendicular',kind:'line',points:[[1,-1],[1,2]]},
          checks:['position','direction'],tolerance:.15}],
        relations:[{id:'right-angle',label:'两直线互相垂直',points:2,left:'base',right:'perpendicular',kind:'perpendicular',tolerance:4}],
      }),
    advanced('advanced-proof','geometry','证明两条直线平行',
      '由已知角关系或同垂于第三条直线均可推出平行。','按顺序陈述已知条件、定理和结论；每一步引用已经成立的前提。',{
        version:1,kind:'proof_chain',givens:[
          {id:'perp-a',text:'直线 a 垂直于直线 c。'},{id:'perp-b',text:'直线 b 垂直于直线 c。'},
          {id:'angles',text:'a 和 b 被 c 截得的一对同位角分别为 90°。'},
        ],statements:[{id:'equal',text:'a 和 b 的这对同位角相等。'},{id:'parallel',text:'a ∥ b。'}],
        rules:[{id:'compare',label:'相同量彼此相等',requires:['angles'],concludes:'equal'},
          {id:'criterion',label:'同位角相等，两直线平行',requires:['equal'],concludes:'parallel'},
          {id:'perp',label:'同一平面内垂直于同一条直线的两直线平行',requires:['perp-a','perp-b'],concludes:'parallel'}],
        milestones:[{statement:'parallel',label:'得到有根据的平行结论',points:4}],
      }),
    advanced('advanced-experiment','lab','设计实验，研究摆长怎样影响周期',
      '改变量为摆长，测量多个周期的总时间，保持初始摆角及摆球一致。','通过多次重复测量减小计时的随机误差。',{
        version:1,kind:'experiment_design',fields:[
          field('independent','自变量',exact('摆长','绳长')),
          field('dependent','因变量',exact('周期','摆动周期','单摆周期')),
          field('controls','控制变量',exact('摆角和摆球','摆球和摆角','初始摆角和摆球')),
          field('procedure','实验步骤与误差分析',{kind:'review',criteria:'说明改变摆长并重复测量多次完整摆动的总时间，以总时间除以次数得到周期。检查误差与改进是否对应。'},4,'long'),
        ],
      }),
    advanced('advanced-data','data','补全弹簧数据并画出对应的点',
      '缺失读数为 2.0 cm。应补入 (1,2)；拟合关系近似 $y=2x$。','选取不同载荷下的测量点，注意单位和有效数字。',{
        version:1,kind:'data_analysis',columns:[{id:'force',label:'载荷',unit:'N'},{id:'stretch',label:'伸长',unit:'cm'}],
        rows:[{id:'r0',cells:{force:0,stretch:0}},{id:'r1',cells:{force:1,stretch:null}},
          {id:'r2',cells:{force:2,stretch:4}},{id:'r3',cells:{force:3,stretch:6}}],
        cells:[{row:'r1',column:'stretch',field:field('reading','缺失读数',{...numeric(2,.08),units:['cm'],significantFigures:2},3,'number')}],
        plot:{type:'scatter',board:{xRange:[-1,4],yRange:[-1,8],snap:.25},x:'force',y:'stretch',
          addPoints:{expected:[[1,2]],tolerance:.18,points:2},fit:{slope:2,intercept:0,tolerance:.15,points:2}},
        fields:[field('trend','指出载荷和伸长的关系',exact('成正比','正比','伸长与载荷成正比'))],
      }),
    advanced('advanced-parameters','algebra','探究直线经过两个象限的条件',
      '系数 a 为正时直线从左下方向右上方倾斜，临界系数为 0。','拖动滑块后，用方程解释倾斜方向及临界条件。',{
        version:1,kind:'parameter_exploration',parameters:[{id:'a',label:'斜率 a',min:-3,max:3,initial:1,step:.25,
          binding:'functionCoefficient',target:'0'}],
        simulation:{type:'semantic',mode:'quantitative',kind:'function',xRange:[-3,3],yRange:[-4,4],functions:[{expression:'x'}]},
        fields:[field('critical','从上升变为下降的临界斜率',numeric(0),2,'number'),
          field('rises','填入直线上升所需的条件',exact('a>0','a＞0','a为正'))],
      }),
    advanced('advanced-condition','algebra','判断 a²=9 对 a=3 的作用',
      '必要但不充分，反例为 a=-3。','从结论可推出条件，反向推理仍有 a=-3 的可能。',{
        version:1,kind:'condition_analysis',options:[{id:'square',text:'a²=9'},{id:'positive',text:'a>0'},{id:'real',text:'a 为实数'}],
        judgment:'necessary',judgmentPoints:1,sufficient:{sets:[['square','positive']],points:2},
        fields:[field('counterexample','写出一个反例',exact('-3','a=-3'),1,'number')],
      }),
    advanced('advanced-strategy','algebra','为 48×25 选择一种计算策略',
      '把 48 分为 12×4，先算 4×25=100。结果为 1200。','使用分配律同样正确。策略效率与结果分开评价。',{
        version:1,kind:'strategy_selection',allowOther:false,strategies:[
          {id:'group',label:'用乘法结合律先凑整',valid:true,efficiency:1},
          {id:'split',label:'将 48 拆为 40+8，分别计算',valid:true,efficiency:.75},
          {id:'truncate',label:'以 50×25 直接作为精确结果',valid:false,efficiency:0},
        ],validityPoints:1,efficiencyPoints:1,
        fields:[field('result','计算结果',numeric(1200),2,'number')],
      }),
    advanced('advanced-causal','history','用材料连接港口交通与城市商业的变化',
      '航运成本降低 → 货物流通增加 → 商业发展。','时间相邻只说明先后。材料中的到岸费用和交易量记录支持因果链中的两个环节。',{
        version:1,kind:'causal_chain',nodes:[
          {id:'cost',text:'航运成本降低'},{id:'flow',text:'货物流通增加'},{id:'trade',text:'城市商业发展'},
          {id:'festival',text:'同年举办节庆'},
        ],graphs:[[{from:'cost',to:'flow',relation:'cause'},{from:'flow',to:'trade',relation:'cause'}]],
        relationPoints:4,fields:[field('evidence','写出一条支持因果关系的材料证据',
          {kind:'review',criteria:'引用到岸费用下降和交易量变化的具体材料，并说明它支持哪一段因果关系。'},2,'long')],
      }),
  ];
  questions[9].passage='材料一记载，同期每百斤货物的到岸费用由三钱降到一钱。材料二记载，此后港口货物周转量增加，新开设了多处常设集市。同年曾举办地方节庆，尚无记录表明节庆改变了航线或运价。';
  return {schemaVersion:1,manifest:{id:'reviewbox-advanced-examples',title:'高级答题方式 · 示例',version:'1.0.0',
    subject:'all',description:'十种高级题型的可导入示例。',compatibility:'Reviewbox 2.x · advanced v1',changelog:''},knowledge,questions};
}
