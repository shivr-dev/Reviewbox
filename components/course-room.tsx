'use client';
import {tr} from '@/lib/i18n';
import { courseErrorMessage } from '@/lib/course-errors';
import { CourseSources, CourseStudyTools } from './course-tools';
import HtmlCourse from './html-course';
import { verifyCourseQuestions } from '@/lib/course-verification';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, MoreHorizontal, RotateCcw } from 'lucide-react';
import { useReview } from './review-context';
import { currentNamespace, put } from '@/lib/store';
import { prepareCourseLearningSession } from '@/lib/course-lifecycle';
import {
  courseCall,
  saveCourse,
  prepareCourse,
  recordCourseCheck,
} from '@/lib/course-client';
import {
  courseQuestions,
  replaceCourseSection,
  validateCourseContent,
  type Course,
  type CourseContent,
  type CourseSection,
} from '@/lib/course-model';
import { type Question } from '@/lib/model';
import MathText from './math-text';
import {NaviButton,openNavi,openNaviEditor} from './navi-workspace';
import {createPortal} from 'react-dom';
import NaviSourceWorkspace from './navi-source-workspace';
import GuidedFocusHeader from './guided-focus-header';
import { CourseCheckpoint, courseLessonSteps } from './course-lesson-steps';

export default function CourseRoom({ courseId }: { courseId: string }) {
  const { data, refresh, navigate, notify, aiReady, section: routeSection } = useReview();
  const initial = data.jobs?.find(
    (j) => j.id === courseId && j.kind === 'course',
  ) as Course | undefined;
  const [course, setCourse] = useState(initial),
    [step, setStep] = useState(0),
    [footerHost, setFooterHost] = useState<HTMLDivElement | null>(null),
    [recording, setRecording] = useState(false),
    [finishing, setFinishing] = useState(false),
    [feedback, setFeedback] = useState<'correct' | 'review'>(),
    [leavingFeedback, setLeavingFeedback] = useState(false),
    [bookmarksOnly, setBookmarksOnly] = useState(false),
    [chatOpen, setChatOpen] = useState(false),
    [editorHost,setEditorHost]=useState<HTMLElement|null>(null),
    [message, setMessage] = useState(''),
    [selection, setSelection] = useState(''),
    [working, setWorking] = useState(''),
    [proposal, setProposal] = useState<{
      content: CourseContent;
      sectionId: string;
      revision: number;
      verification?: Question['verification'];
    } | null>(null),
    [error, setError] = useState(''),
    [practiceRequested, setPracticeRequested] = useState(false),
    [needsPracticeImport, setNeedsPracticeImport] = useState(false);
  const ref = useRef(course),
    ns = useRef(currentNamespace()),
    queue = useRef(Promise.resolve()),
    stop = useRef(false),
    lock = useRef(false),
    checkLock = useRef(false),
    stageRef = useRef<HTMLElement>(null),
    toolsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (initial && ref.current?.id !== initial.id) {
      ref.current = initial;
      setCourse(initial);
      setPracticeRequested(false);
      setNeedsPracticeImport(false);
    }
  }, [initial]);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );
  const section = course?.sections[course.current],
    content = section?.content;
  useEffect(()=>{const open=(event:Event)=>{const detail=(event as CustomEvent).detail;if(detail?.courseId!==courseId||detail.sectionId!==ref.current?.sections[ref.current.current]?.id)return;const host=document.getElementById('navi-course-editor-host');if(host){setEditorHost(host);setChatOpen(true);}};const close=()=>setChatOpen(false);window.addEventListener('review:navi-course-editor',open);window.addEventListener('review:navi-close',close);return()=>{window.removeEventListener('review:navi-course-editor',open);window.removeEventListener('review:navi-close',close);};},[courseId]);

  function update(next: Course) {
    if (currentNamespace() !== ns.current)
      return Promise.reject(new Error('账户已切换，请重新打开课程'));
    ref.current = next;
    setCourse(next);
    const nextValue = structuredClone(next);
    queue.current = queue.current
      .catch(() => {})
      .then(() => saveCourse(nextValue, ns.current));
    queue.current.catch(() =>
      setError(tr("study:课程进度未能保存，请检查设备存储后重试。")),
    );
    return queue.current;
  }
  async function flush() {
    await queue.current.catch(() => {});
    const c = ref.current;
    if (c) await saveCourse(c, ns.current);
  }
  async function leave() {
    try {
      await flush();
      await refresh();
      navigate('subjects', course?.subject, 'courses');
    } catch {
      setError(tr("study:请先完成本地保存后再退出。"));
    }
  }
  function moveToStep(index: number) {
    setStep(index);
    setFeedback(undefined);
    setLeavingFeedback(false);
  }
  function select(index: number) {
    if (working || checkLock.current || !ref.current || !ref.current.sections[index]) return;
    if (toolsRef.current) toolsRef.current.open = false;
    void update({ ...ref.current, current: index }).catch(() => {});
    moveToStep(0);
    setPracticeRequested(false);
    setNeedsPracticeImport(false);
    setProposal(null);
    setSelection('');
  }
  useEffect(()=>{if(!routeSection||!ref.current)return;const index=ref.current.sections.findIndex(s=>s.id===routeSection);if(index>=0&&index!==ref.current.current)select(index);},[routeSection,initial?.id]);
  useEffect(() => {
    moveToStep(0);
  }, [section?.id, section?.revision]);
  useEffect(() => {
    if (!feedback) return;
    const fade = window.setTimeout(() => setLeavingFeedback(true), 1800);
    const clear = window.setTimeout(() => setFeedback(undefined), 2150);
    return () => { window.clearTimeout(fade); window.clearTimeout(clear); };
  }, [feedback]);
  async function result(q: Question, answer: string, at: number) {
    const current = ref.current;
    if (!current || !section || working || lock.current || checkLock.current ||
        current.sections[current.current]?.id !== section.id)
      throw new Error(tr('study:保存未完成，请保留页面并重试。'));
    checkLock.current = true;
    setRecording(true);
    try {
      await recordCourseCheck(current, q, answer, at, ns.current);
      if (answer === q.answer) {
        const latest = ref.current!;
        await update({
          ...latest,
          sections: latest.sections.map((item) => item.id === section.id
            ? { ...item, passed: [...new Set([...item.passed, q.id])] } : item),
        });
      }
      await refresh();
      setLeavingFeedback(false);
      setFeedback(answer === q.answer ? 'correct' : 'review');
    } finally {
      checkLock.current = false;
      setRecording(false);
    }
  }
  async function resume() {
    if (!ref.current || lock.current || checkLock.current) return;
    lock.current = true;
    stop.current = false;
    setWorking('正在继续编制课程');
    try {
      await flush();
      const next = await prepareCourse(
        ref.current,
        (c, s) => {
          ref.current = c;
          setCourse(c);
          setWorking(s);
        },
        stop,
        ns.current,
      );
      ref.current = next;
      setCourse(next);
      await refresh();
    } catch (e) {
      setError(courseErrorMessage(e));
      await refresh();
    } finally {
      setWorking('');
      lock.current = false;
    }
  }
  async function complete() {
    const c = ref.current;
    const currentSection = c?.sections[c.current];
    if (!c || !currentSection?.content || working || lock.current || checkLock.current) return;
    if (currentNamespace() !== ns.current) {
      setError(tr("study:账户已切换，请重新打开课程"));
      return;
    }
    const checks = courseQuestions(c, currentSection, 'checks');
    if (checks.some((q) => !currentSection.passed.includes(q.id))) {
      notify(tr("study:请先完成本节的全部理解检验"));
      return;
    }
    const next = {
      ...c,
      sections: c.sections.map((s) =>
        s.id === currentSection.id
          ? { ...s, completedAt: new Date().toISOString() }
          : s,
      ),
    };
    lock.current = true;
    setFinishing(true);
    try {
      await update(next);
      await refresh();
      const nextIndex = next.sections.findIndex((s) => !s.completedAt);
      if (nextIndex >= 0) {
        select(nextIndex);
      } else {
        if (currentNamespace() !== ns.current)
          throw new Error('账户已切换，请重新打开课程');
        const result = await prepareCourseLearningSession(
          c.id,
          'practice',
          ns.current,
        );
        await refresh();
        if (currentNamespace() !== ns.current) return;
        if (result.session) navigate('study');
        else if (result.alreadyComplete) navigate('plan');
        else {
          setNeedsPracticeImport(true);
          notify(
            tr("study:教学进度已保存。请导入本课程的巩固题，系统不会自动消耗 AI 额度。"),
          );
        }
      }
    } catch (e) {
      setError(courseErrorMessage(e));
    } finally {
      lock.current = false;
      setFinishing(false);
      setWorking('');
    }
  }
  async function send(mode: 'revise', overrideMessage?: string) {
    const c=ref.current,currentSection=c?.sections[c.current],requestMessage=(overrideMessage??message).trim();
    if(!c||!currentSection?.content||!requestMessage||lock.current)return;
    lock.current=true;setWorking(tr('study:正在准备修改预览'));setError('');
    try {
      await flush();
      const response=await courseCall({action:'revise',subject:c.subject,title:c.title,source:currentSection.source,content:currentSection.content,message:requestMessage,selection,history:[]});
      if(currentNamespace()!==ns.current||ref.current?.id!==c.id)return;
      const revised=validateCourseContent(response.content,currentSection.source);
      const verification=await verifyCourseQuestions(ref.current,{...currentSection,content:revised,revision:currentSection.revision+1},setWorking,ns.current);
      if(currentNamespace()!==ns.current)return;
      setProposal({content:revised,sectionId:currentSection.id,revision:currentSection.revision,verification});
    }catch(e){setError(courseErrorMessage(e));}finally{lock.current=false;setWorking('');}
  }
  async function apply() {
    if (!ref.current || !proposal) return;
    const s = ref.current.sections.find((s) => s.id === proposal.sectionId);
    if (!s || s.revision !== proposal.revision) {
      setError(tr("study:课件版本已经变化，请重新生成修改预览"));
      return;
    }
    try {
      const next = replaceCourseSection(ref.current, s.id, proposal.content);
      next.sections = next.sections.map((section) =>
        section.id === s.id
          ? { ...section, verification: proposal.verification }
          : section,
      );
      await update(next);
      await refresh();
      setProposal(null);
      setMessage('');
      notify(tr("study:修改已应用，原版本已保留"));
    } catch {
      setError(tr("study:修改未保存，请重试。"));
    }
  }
  async function undo() {
    if (!ref.current || !section?.history.length) return;
    const old = section.history.at(-1)!;
    try {
      await update({
        ...ref.current,
        sections: ref.current.sections.map((s) =>
          s.id === section.id
            ? {
                ...s,
                content: old.content,
                title: old.content.title,
                revision: s.revision + 1,
                history: s.history.slice(0, -1),
                passed: [],
                interactiveState: undefined,
                completedAt: undefined,
              }
            : s,
        ),
      });
      await refresh();
      notify(tr("study:已恢复上一版本；理解检验将重新记录。"));
    } catch {
      setError(tr("study:恢复未完成，请重试。"));
    }
  }
  async function saveSectionTools(changes: Pick<CourseSection, 'bookmarked' | 'studyMemo'>) {
    const current = ref.current;
    if (!current || !section || currentNamespace() !== ns.current)
      throw new Error(tr('study:账户已切换，请重新打开课程'));
    await update({
      ...current,
      sections: current.sections.map((item) => item.id === section.id ? { ...item, ...changes } : item),
    });
  }

  const checks = course && section ? courseQuestions(course, section, 'checks') : [];
  const steps = content && !content.html ? courseLessonSteps(content, checks) : [];
  const activeIndex = Math.min(step, Math.max(0, steps.length - 1));
  const activeStep = steps[activeIndex];
  const count = Math.max(1, steps.length);
  const activeKey = [section?.id, section?.revision, activeStep?.id ?? (content ? 'interactive' : 'waiting')].join(':');
  const previousKey = useRef(activeKey);
  useEffect(() => {
    if (previousKey.current === activeKey) return;
    previousKey.current = activeKey;
    if (stageRef.current) {
      stageRef.current.scrollTop = 0;
      stageRef.current.querySelector('h1')?.focus({ preventScroll: true });
    }
  }, [activeKey]);

  if (!course)
    return (
      <section className="panel">
        <h2>{tr("study:正在读取课程")}</h2>
        <button onClick={() => navigate('subjects')}>{tr("study:返回学科")}</button>
      </section>
    );

  const completed = course.sections.filter((item) => item.completedAt).length;
  const busy = !!working || recording || finishing;
  const lastStep = activeIndex + 1 >= count;
  const lastSection = course.sections.every((item, index) => index === course.current || item.completedAt);
  const checkPending = checks.some((q) => !section?.passed.includes(q.id));
  const advanceLabel = tr(lastStep
    ? (lastSection ? 'study:完成课程并练习' : 'study:完成本节并继续')
    : 'study:下一步');
  const stepLabel = activeStep?.label;
  const target = { type: 'course' as const, id: course.id, sectionId: section?.id };
  const position = (activeIndex + 1) + ' / ' + count;
  function advance() {
    if (busy) return;
    if (lastStep) void complete();
    else moveToStep(activeIndex + 1);
  }

  return (
    <div className="course-room guided-course guided-practice" data-ui-mode="guided-focus"
      data-feedback={feedback} data-feedback-phase={feedback && leavingFeedback ? 'leaving' : undefined}>
      <GuidedFocusHeader onExit={() => void leave()} exitLabel={tr('study:保存并退出')} busy={busy}
        onBack={activeIndex > 0 ? () => moveToStep(activeIndex - 1) : undefined}
        progress={content ? ((activeIndex + Number(!activeStep?.question || section!.passed.includes(activeStep.question.id))) / count) * 100 : 0}
        progressLabel={course.title + ' · ' + tr('study:步骤') + ' ' + position} position={position}>
        <details className="guided-tools guided-course-tools" ref={toolsRef} onKeyDown={(event) => {
          if (event.key !== 'Escape' || !event.currentTarget.open) return;
          event.stopPropagation();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }}>
          <summary aria-label={tr('common:更多选项')} title={tr('common:更多选项')}><MoreHorizontal size={21}/></summary>
          <div className="guided-tools-popover">
            <div className="guided-course-outline-heading">
              <strong>{course.title}</strong>
              <span>{completed} / {course.sections.length} {tr('study:节已完成')}</span>
            </div>
            <details className="guided-course-tool-group" open>
              <summary>{tr('study:课程目录')}</summary>
              <label className="course-bookmark-filter">
                <input type="checkbox" checked={bookmarksOnly} onChange={(event) => setBookmarksOnly(event.target.checked)} />
                {tr('study:只看书签')}
              </label>
              {bookmarksOnly && !course.sections.some((item) => item.bookmarked) &&
                <p className="muted">{tr('study:尚未添加书签，可在小节顶部添加。')}</p>}
              <nav className="guided-course-outline" aria-label={tr('study:课程目录')}>
                {course.sections.map((item, index) => (!bookmarksOnly || item.bookmarked) &&
                  <button type="button" key={item.id} disabled={busy} title={item.title}
                    aria-current={index === course.current ? 'step' : undefined} onClick={() => select(index)}>
                    <span>{item.completedAt ? <Check size={15} /> : index + 1}</span>
                    <span>{item.title}<small>{tr(item.completedAt ? 'study:已完成'
                      : item.content ? 'common:可以学习' : 'common:等待编制')}
                      {item.bookmarked && <> · {tr('study:已加入书签')}</>}</small></span>
                  </button>)}
              </nav>
            </details>
            {section && <CourseStudyTools key={section.id} section={section} onSave={saveSectionTools} />}
            {content && content.format !== 'free-html'
              ? <CourseSources content={content} source={section!.source} />
              : <details className="guided-course-tool-group">
                  <summary>{tr('study:教材与笔记依据')}</summary>
                  <pre>{section?.source}</pre>
                </details>}
            {content && <details className="guided-course-tool-group">
              <summary>{tr('study:本节教材依据与版本')}</summary>
              {content.sourceQuotes.map((quote, index) => <blockquote key={index}><MathText>{quote}</MathText></blockquote>)}
              <p>{tr('study:第')}{section!.revision}{tr('study:版 · 原始资料与历史作答均保留。')}</p>
              {section!.history.length > 0 && <button type="button" className="quiet" disabled={busy} onClick={() => void undo()}>
                <RotateCcw size={15} />{tr('study:恢复上一版本')}
              </button>}
            </details>}
            {content && !content.html && <button type="button" className="quiet" disabled={busy || !aiReady}
              onClick={() => {
                if (toolsRef.current) toolsRef.current.open = false;
                openNaviEditor(target);
                void send('revise', '将此课件升级为自由布局的互动 HTML 教件。根据知识特点设计可操作的演示和解释动画，保留全部教材内容与练习衔接。');
              }}>{tr('study:升级为互动课件')}</button>}
            {course.status !== 'ready' && <button type="button" className="quiet" disabled={busy || !aiReady}
              onClick={() => void resume()}>{tr('study:继续编制剩余课程')}</button>}
          </div>
        </details>
      </GuidedFocusHeader>

      <div className="guided-canvas">
        <main className="guided-stage" ref={stageRef}>
          <NaviSourceWorkspace key={section?.id} target={target} subject={course.subject} priority={30}>
            <article className="guided-course-step" key={activeKey} data-interactive={!!content?.html || undefined}>
              {!!error && <div className="guided-course-error" role="alert"><p>{error}</p>
                <button type="button" className="quiet" disabled={busy}
                  onClick={() => void flush().then(() => setError('')).catch(() => {})}>{tr('study:重试保存')}</button>
              </div>}
              {stepLabel && <p className="guided-course-kicker"><MathText>{stepLabel}</MathText></p>}
              <h1 tabIndex={-1}>
                {content ? <MathText>{activeStep?.title ?? content.title}</MathText> : tr('study:本节课件尚未编制')}
              </h1>
              {!content && <div className="guided-course-prose">
                <p>{tr('study:已经完成的课件已保存在本地。继续编制时只处理缺少的章节。')}</p>
                {section?.error && <p role="alert">{courseErrorMessage(section.error)}</p>}
              </div>}
              {content?.html && <HtmlCourse html={content.html} freeForm={content.format === 'free-html'}
                title={content.title} checks={checks} passed={section!.passed} state={section!.interactiveState}
                locked={busy} onCheck={result}
                onState={async (state) => {
                  const current = ref.current;
                  if (current) await update({ ...current, sections: current.sections.map((item) =>
                    item.id === section!.id ? { ...item, interactiveState: state } : item) });
                }}
                onPractice={async () => {
                  // The embedded document may request practice during startup. Only the host button advances.
                  setPracticeRequested(true);
                }}
                onAsk={(text) => {
                  setSelection(text);
                  openNavi({ ...target, selectedText: text });
                }}
              />}
              {activeStep?.body}
              {activeStep?.question && <CourseCheckpoint question={activeStep.question}
                passed={!!section?.passed.includes(activeStep.question.id)} locked={busy} footer={footerHost}
                onCheck={result} onContinue={advance} continueLabel={advanceLabel} />}
            </article>
          </NaviSourceWorkspace>
        </main>

        <footer className="guided-footer lesson-footer">
          {feedback && <div key={feedback} className="guided-outcome" role="status">
            <strong>{feedback === 'correct' && <Check size={16} />}{tr(feedback === 'correct' ? 'study:答对' : 'study:答错')}</strong>
          </div>}
          <div className="guided-mentor"><NaviButton iconOnly target={target}
            motion={leavingFeedback ? 'idle' : feedback === 'correct' ? 'success' : feedback === 'review' ? 'error' : 'idle'} /></div>
          <div className="guided-actions">
            {working && <p role="status">{working}</p>}
            {practiceRequested && !needsPracticeImport && <p role="status">{tr('study:课件已就绪，请确认后继续。')}</p>}
            {needsPracticeImport && <p role="status">{tr('study:该课程暂无已核验巩固题。可先导入课程题目，稍后从学习计划继续。')}</p>}
            <div ref={setFooterHost}>
              {needsPracticeImport ? <button type="button" className="primary" onClick={() => navigate('library')}>
                {tr('study:导入课程巩固题')}<ArrowRight size={16} />
              </button> : !content ? <button type="button" className="primary" disabled={busy || !aiReady} onClick={() => void resume()}>
                {tr('common:继续编制')}<ArrowRight size={16} />
              </button> : !activeStep?.question ? <button type="button" className="primary"
                disabled={busy || (lastStep && checkPending)} onClick={advance}>
                {finishing ? tr('study:正在保存') : advanceLabel}<ArrowRight size={16} />
              </button> : null}
            </div>
          </div>
        </footer>
      </div>
      {chatOpen&&editorHost&&createPortal(<section className="navi-course-editor" aria-label={tr('study:navi.editor.title')}>
        <header><h3>{tr('study:navi.editor.title')}</h3><button type="button" onClick={()=>{setChatOpen(false);window.dispatchEvent(new Event('review:navi-tool-close'));}} aria-label={tr('study:navi.close')}>×</button></header>
        <p>{tr('study:navi.editor.description')}</p>
        {selection&&<blockquote><MathText>{selection}</MathText><button type="button" onClick={()=>setSelection('')}>{tr('study:取消引用')}</button></blockquote>}
            {proposal && (
              <section className="course-edit-preview">
                <b>{tr("study:课件修改预览")}</b>
                <h3>{proposal.content.title}</h3>
                <ul>
                  {proposal.content.objectives.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
                {proposal.content.html && (
                  <HtmlCourse
                    html={proposal.content.html}
                    freeForm={proposal.content.format === 'free-html'}
                    title={tr("study:修改预览")}
                    checks={courseQuestions(
                      course,
                      {
                        ...section!,
                        content: proposal.content,
                        revision: proposal.revision + 1,
                      },
                      'checks',
                    )}
                    passed={[]}
                    preview
                    onCheck={async () => {}}
                    onState={async () => {}}
                    onPractice={async () => {}}
                    onAsk={(text) => setSelection(text)}
                  />
                )}
                {proposal.content.concepts.map((c, i) => (
                  <details key={i}>
                    <summary>{c.title}</summary>
                    <p>
                      <MathText>{c.explanation}</MathText>
                    </p>
                  </details>
                ))}
                <p className="muted">{tr("study:应用后保留上一版本，并重新开放本节理解检验。此前的学习记录不变。")}</p>
                <div className="button-row">
                  <button className="primary" onClick={() => void apply()}>{tr("study:应用修改")}</button>
                  <button
                    className="secondary"
                    onClick={() => setProposal(null)}
                  >{tr("study:取消")}</button>
                </div>
              </section>
            )}

        {working&&<p role="status">{working}</p>}{error&&<p role="alert">{error}</p>}
        <form onSubmit={e=>{e.preventDefault();void send('revise');}}><textarea aria-label={tr('study:navi.editor.request')} value={message} onChange={e=>setMessage(e.target.value)} maxLength={2500} rows={3}/><button className="primary" disabled={!message.trim()||!!working||!content||!aiReady}>{tr('study:navi.editor.preview')}</button></form>
        {!!section?.history.length&&<button type="button" disabled={!!working} onClick={()=>void undo()}>{tr('study:恢复上一版本')}</button>}
      </section>,editorHost)}
    </div>
  );
}
