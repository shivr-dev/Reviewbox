'use client';
import {tr} from '@/lib/i18n';
import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import ImportTemplates from './import-templates';
import { useReview } from './review-context';
import {
  installExamImport,
  parseExamPackage,
  readExamFile,
  smartExamText,
  type ExamImport,
} from '@/lib/exam-import';
import { EXAM_IMPORT_SKILL } from '@/lib/exam-skill';
import { currentNamespace } from '@/lib/store';
import type { ExamKind, ExamPaper } from '@/lib/exam-model';
import {DET_TASKS} from '@/lib/det-model';
import {DET_TEMPLATES} from '@/lib/det-templates';
import { MAP_TYPES } from '@/lib/map-model';
export default function ExamImportPanel({
  exam,
  onImported,
  onBusyChange,
  mapSection = 'Reading',
  grade = 8,
}: {
  exam: ExamKind;
  onImported: (paper: ExamPaper) => void;
  onBusyChange?: (busy:boolean) => void;
  mapSection?: 'Reading' | 'Language Usage';
  grade?: number;
}) {
  const { refresh, notify } = useReview();
  const [mode, setMode] = useState('smart'),
    [source, setSource] = useState(''),
    [preview, setPreview] = useState<ExamImport | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [title, setTitle] = useState(''),
    [section, setSection] = useState<string>(
      exam === 'MAP' ? mapSection : 'Reading',
    ),
    [minutes, setMinutes] = useState(30),
    [passage, setPassage] = useState(''),
    [prompt, setPrompt] = useState(''),
    [options, setOptions] = useState(''),
    [answer, setAnswer] = useState(''),
    [explanation, setExplanation] = useState(''),
    [items, setItems] = useState<any[]>([]),
    [sections, setSections] = useState<any[]>([]);
  const [mapType, setMapType] = useState('mcq'),
    [mapWord,setMapWord]=useState(''),
    [tableLayout,setTableLayout]=useState(false),
    [partB, setPartB] = useState(''),
    [partBOptions, setPartBOptions] = useState(''),
    [partBAnswer, setPartBAnswer] = useState(''),
    [correction, setCorrection] = useState(''),
    [skill, setSkill] = useState('');
  const [detType,setDetType]=useState('det_read_select'),[detFields,setDetFields]=useState('{}'),[detAudio,setDetAudio]=useState(''),[detWord,setDetWord]=useState('');
  const namespace = useRef(currentNamespace());
  const pending=useRef(false);
  function setWorking(value:boolean){
    pending.current=value;
    setBusy(value);
    onBusyChange?.(value);
  }
  async function inspect(work: () => Promise<ExamImport>) {
    if(pending.current)return;
    const account=currentNamespace();
    setWorking(true);
    setError('');
    setPreview(null);
    try {
      const checked=await work();
      if(account!==currentNamespace())return;
      namespace.current=account;
      setPreview(checked);
    } catch (e) {
      setError(
        e && typeof e === 'object' && 'issues' in e
          ? '题目格式不符合要求，请检查字段长度、选项数量、难度和评分标准。'
          : e instanceof Error
            ? e.message
            : '导入内容无法识别。',
      );
    } finally {
      setWorking(false);
    }
  }
  function addQuestion() {
    const choices = options
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!prompt.trim() || !answer.trim() || !explanation.trim()) {
      setError(tr("library:请填写题干、答案和解析。"));
      return;
    }
    let native:any={};if(exam==='DET'){try{native=JSON.parse(detFields);if(!native||Array.isArray(native)||typeof native!=='object')throw Error();}catch{setError(tr("library:扩展字段需要有效的 JSON 对象。"));return;}}
    let detAnswer:any=answer;if(exam==='DET'&&/^\s*\[/.test(answer)){try{detAnswer=JSON.parse(answer);}catch{setError(tr("library:多空答案需要有效的 JSON 数组。"));return;}}
    setItems([
      ...items,
      {
        id: 'q' + items.length,
        type: choices.length
          ? 'mcq'
          : exam === 'TOEFL'
            ? 'write_email'
            : 'free_response',
        ...(exam==='DET'?{type:detType,native,word:detWord,audioText:detAudio}:{}),
        prompt,
        passage,
        choices: choices.length ? choices : undefined,
        answer:detAnswer,
        explanation,
        skill: section,
        ...(exam === 'MAP'
          ? {
              type: mapType,
              skill: skill.trim() || section,
              answer: ['multi_select', 'gap_match'].includes(mapType)
                ? answer
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean)
                : answer,
              ...(mapType === 'multi_select'
                ? {
                    selectCount: answer.split('\n').filter((s) => s.trim())
                      .length,
                  }
                : {}),
              ...(mapType==='gap_match'&&tableLayout?{layout:'word-table',word:mapWord}:{}),
              ...(mapType === 'two_part'
                ? {
                    parts: [
                      { prompt, choices, answer },
                      {
                        prompt: partB,
                        choices: partBOptions
                          .split('\n')
                          .map((s) => s.trim())
                          .filter(Boolean),
                        answer: partBAnswer,
                      },
                    ],
                    answer: [answer, partBAnswer],
                  }
                : {}),
              ...(mapType === 'hot_text'
                ? {
                    tokens: choices,
                    choices: undefined,
                    correction: correction || undefined,
                  }
                : {}),
            }
          : {}),
      },
    ]);
    setPrompt('');
    setOptions('');
    setAnswer('');
    setExplanation('');
    setError('');
  }
  function sectionValue() {
    return {
      id: 'section' + sections.length,
      label: section,
      type:
        exam === 'SAT'
          ? 'bluebook'
          : exam === 'ACT'
            ? section === 'Writing'
              ? 'act-writing'
              : 'act'
            : exam === 'DET'?'det':exam === 'MAP'
              ? 'map-' + section.toLowerCase().replace(/ /g, '-')
              : 'toefl-' + section.toLowerCase(),
      section,
      durationSeconds: exam === 'MAP' ? 0 : minutes * 60,
      count: items.length,
      questions: items,
    };
  }
  return (
    <section className="exam-import exam-import-workspace" aria-label={tr("results:simulationDesk.import")}>
      <div className="exam-import-toolbar" role="group" aria-label={tr('library:导入试卷 · 手动 / 智能识别')}>
        <button
          type="button" className="quiet" aria-pressed={mode==='smart'} disabled={busy}
          onClick={() => setMode('smart')}
        >{tr("library:智能导入")}</button>
        <button
          type="button" className="quiet" aria-pressed={mode==='manual'} disabled={busy}
          onClick={() => setMode('manual')}
        >{tr("library:手动录入")}</button>
        <button
          type="button" className="quiet exam-import-copy" disabled={busy}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(EXAM_IMPORT_SKILL);
              notify(tr("library:考试包出题 Skill 已复制"));
            } catch {
              setSource(EXAM_IMPORT_SKILL);
              setError(tr("library:剪贴板不可用，请在文本框中手动复制。"));
            }
          }}
        >{tr("library:复制考试包 Skill")}</button>
      </div>
      {mode === 'smart' ? (
        <div className="exam-import-intake exam-import-mode">
          <label className="exam-import-file">
            <input type="file" className="sr-only" accept=".json,.zip" disabled={busy}
              onChange={event=>{
                const file=event.target.files?.[0];
                if(file)void inspect(()=>readExamFile(file));
                event.target.value='';
              }}/>
            <Upload size={23} aria-hidden="true"/>
            <strong>{tr('library:试卷文件')}</strong>
            <span>JSON · ZIP</span>
          </label>
          <div className="exam-import-paste">
            <label className="field">{tr("library:粘贴完整试卷或题目")}<textarea
              rows={7}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={
                tr("library:1. Question\nA. First choice\nB. Second choice\n答案：A\n解析：Explanation")
              }
            /></label>
            <ImportTemplates
            exam
            map={exam === 'MAP'}
            det={exam === 'DET'}
            mapSection={mapSection}
            grade={grade}
            onUse={setSource}
            />
            <button
            type="button" className="primary"
            disabled={busy || !source.trim()}
            onClick={() =>
              void inspect(() => smartExamText(source, exam, mapSection, grade))
            }
            >{tr("library:识别并预览")}</button>
          </div>
        </div>
      ) : (
        <div className="exam-import-mode">
          <div className="exam-form-grid">
            <label className="field">{tr("library:试卷名称")}<input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="field">{tr("library:当前部分")}<select
                value={section}
                onChange={(e) => setSection(e.target.value)}
              >
                {(exam === 'SAT'
                  ? ['Reading and Writing']
                  : exam === 'ACT'
                    ? ['English', 'Reading', 'Writing']
                    : exam === 'MAP'
                      ? [mapSection]
                      : ['Reading', 'Listening', 'Writing', 'Speaking']
                ).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            {exam !== 'MAP' && (
              <label className="field">{tr("library:时间（分钟）")}<input
                  type="number"
                  min={1}
                  max={240}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                />
              </label>
            )}
          </div>
          {exam==='DET'&&<div className="exam-form-grid">
            <label className="field">{tr("library:Duolingo 题型")}<select value={detType} onChange={e=>{const t=e.target.value,v=DET_TEMPLATES[t];setDetType(t);setDetFields(JSON.stringify(v.native??{},null,2));setDetWord(v.word??'');setDetAudio(v.audioText??'');setPrompt(v.prompt??'Complete the task.');setPassage(v.passage??'');setOptions(v.choices?.join('\n')??'');setAnswer(Array.isArray(v.answer)?JSON.stringify(v.answer):v.answer??v.choices?.[v.correct]??'');setExplanation(v.explanation??'');}}>{Object.entries(DET_TASKS).map(([type,spec])=><option value={type} key={type}>{spec.route}</option>)}</select></label>
            <label className="field">{tr("library:单词（Read and Select）")}<input value={detWord} onChange={e=>setDetWord(e.target.value)}/></label>
            <label className="field">{tr("library:朗读文本")}<textarea value={detAudio} onChange={e=>setDetAudio(e.target.value)}/></label>
            <label className="field">{tr("library:图片（图片写作 / 口语）")}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>1300000){setError(tr("library:请选择小于 1.3 MB 的图片。"));return;}const reader=new FileReader();reader.onload=()=>{let n:any;try{n=JSON.parse(detFields);}catch{n={};}setDetFields(JSON.stringify({...n,image:reader.result,imageAlt:f.name},null,2));};reader.readAsDataURL(f);}}/></label>
            <label className="field">{tr("library:扩展字段（可从题型模板填写）")}<textarea rows={5} value={detFields} onChange={e=>setDetFields(e.target.value)}/><small>{tr("library:例如补词需要 before、prefix、missingLength、after；多空答案填 JSON 数组。可先载入格式模板后编辑。")}</small></label>
          </div>}
          {exam === 'MAP' && (
            <div className="exam-form-grid">
              <label className="field">{tr("library:题型")}<select
                  value={mapType}
                  onChange={(e) => setMapType(e.target.value)}
                >
                  {MAP_TYPES.map(([id, label]) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">{tr("library:具体能力")}<input
                  value={skill}
                  onChange={(e) => setSkill(e.target.value)}
                  placeholder={tr("library:例如：Pronoun agreement")}
                />
              </label>
            </div>
          )}
          <p className="muted">
            {exam === 'MAP'
              ? tr("library:多选答案每行一项；拖放原文用 {{1}}、{{2}} 标空，答案按空格顺序每行一项；选词纠错在原文中用 [word] 标记可选词，选项栏填写这些词。")
              : tr("library:表单适合选择题和写作。补词、组句、听力音频与口语请使用试卷文件导入，格式可从上方 Skill 复制。")}
          </p>
          {exam==='MAP'&&mapType==='gap_match'&&<>
            <label className="field"><span><input type="checkbox" checked={tableLayout} onChange={e=>setTableLayout(e.target.checked)}/>{tr("library:使用词义拖放表格")}</span></label>
            {tableLayout&&<label className="field">{tr("library:原文中的目标词")}<input value={mapWord} onChange={e=>setMapWord(e.target.value)}/><small>{tr("library:填写完整原文，不需要标空；词库填备选词义，答案填一项。")}</small></label>}
          </>}
          <label className="field">{tr("library:共享材料")}<textarea
              value={passage}
              onChange={(e) => setPassage(e.target.value)}
            />
          </label>
          <label className="field">{tr("library:题干")}<textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>
          <label className="field">
            {exam === 'MAP'
              ? tr("library:选项 / 词库 / 可选词（每行一项）")
              : tr("library:选项（每行一个；写作留空）")}
            <textarea
              value={options}
              onChange={(e) => setOptions(e.target.value)}
            />
          </label>
          {exam === 'MAP' && mapType === 'two_part' && (
            <>
              <label className="field">{tr("library:Part B 题干")}<textarea
                  value={partB}
                  onChange={(e) => setPartB(e.target.value)}
                />
              </label>
              <label className="field">{tr("library:Part B 选项（每行一项）")}<textarea
                  value={partBOptions}
                  onChange={(e) => setPartBOptions(e.target.value)}
                />
              </label>
              <label className="field">{tr("library:Part B 完整正确选项")}<input
                  value={partBAnswer}
                  onChange={(e) => setPartBAnswer(e.target.value)}
                />
              </label>
            </>
          )}
          {exam === 'MAP' && mapType === 'hot_text' && (
            <label className="field">{tr("library:正确替换词（需要学生输入修正时填写）")}<input
                value={correction}
                onChange={(e) => setCorrection(e.target.value)}
              />
            </label>
          )}
          <label className="field">{tr("library:完整正确选项 / 参考答案")}<textarea
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
            />
          </label>
          <label className="field">{tr("library:解析")}<textarea
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
            />
          </label>
          <div className="button-row">
            <button className="secondary" onClick={addQuestion}>{tr("library:加入当前部分（")}{items.length}）
            </button>
            {exam !== 'MAP' && (
              <button
                className="secondary"
                disabled={!items.length}
                onClick={() => {
                  setSections([...sections, sectionValue()]);
                  setItems([]);
                  setPassage('');
                }}
              >{tr("library:完成此部分")}</button>
            )}
            <button
              className="primary"
              disabled={busy || (!items.length && !sections.length)}
              onClick={() =>
                void inspect(() => {
                  const all = items.length
                    ? [...sections, sectionValue()]
                    : sections;
                  return parseExamPackage({
                    schemaVersion: 1,
                    exam,
                    grade,
                    title: title || exam + ' 手动试卷',
                    flow: all.map(({ questions, ...s }) => s),
                    sectionsInline: Object.fromEntries(
                      all.map((s) => [s.id, { questions: s.questions }]),
                    ),
                  });
                })
              }
            >{tr("library:预览整卷")}</button>
          </div>
          <p className="muted">{tr("library:已完成")}{sections.length}{tr("library:个部分；当前部分")}{items.length}{tr("library:题。")}</p>
        </div>
      )}
      {error && (
        <p role="alert" className="import-error">
          {error}
        </p>
      )}
      {busy && <p role="status">{tr("library:正在检查试卷…")}</p>}
      {preview && (
        <div className="paper-progress">
          <h3>{preview.paper.title}</h3>
          <p>
            {preview.paper.exam} · {preview.paper.options.stages?.length}{tr("library:个部分 ·")}{preview.questions.length}{tr("library:页题目")}</p>
          {preview.warnings.map((w) => (
            <p key={w} className="muted">
              {w}
            </p>
          ))}
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              if(pending.current)return;
              setWorking(true);
              try {
                await installExamImport(preview, namespace.current);
                await refresh();
                if(namespace.current!==currentNamespace())return;
                onImported(preview.paper);
                setPreview(null);
                notify(tr("library:私人试卷已保存，可以直接开始。"));
              } catch (e) {
                setError(e instanceof Error ? e.message : '保存失败');
              } finally {
                setWorking(false);
              }
            }}
          >{tr("library:保存试卷")}</button>
        </div>
      )}
    </section>
  );
}
