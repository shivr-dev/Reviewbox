'use client';

import { createLearningEligibility, getLearningEligibility } from '@/lib/learning-eligibility';
import {useTranslation} from 'react-i18next';
import {ProductLocale} from '@/components/product-locale';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Home,
  Layers3,
  Library,
  UserRound,
  BarChart3,
  Search,
  X,
  Check,
  RefreshCw,
  ShoppingBag,
  Armchair,
} from 'lucide-react';
import { ReviewContext } from '@/components/review-context';
import WebsiteView from '@/components/website-view';
import WorkspaceLoading from '@/components/workspace-loading';
import NaviWorkspace from '@/components/navi-workspace';
import NaviPageSurface from '@/components/navi-page-surface';
import { hasLearningWorkspace } from '@/lib/visitor-entry';
import ProductInsights from '@/components/product-insights';
import { trackProductEvent } from '@/lib/product-insights';
import ProductShell, { ProductHome } from '@/components/product-shell';
import { assetPath } from '@/lib/runtime';
import { isRetiredWorkspaceRoute, parseWorkspaceRoute, workspaceHash } from '@/lib/workspace-route';
import { sessionForView } from '@/lib/session-view';
import { SUBJECTS, uid, type StudyData, type QueueItem } from '@/lib/model';

import { generateVerified } from '@/lib/ai-client';
import { nextVariantTarget, weaveAutomaticVariants } from '@/lib/automatic-variants';
import { flowDifficulty } from '@/lib/learning-intelligence';
import { computeMastery, buildQueue, priority, initial } from '@/lib/engine';
import {
  restoreNamespace,
  loadData,
  account,
  syncCloud,
  pendingCount,
  switchAccount,
  put,
  currentNamespace,
} from '@/lib/store';
const MembershipView = lazy(() => import('@/components/membership-view'));
const AssessmentRoom = lazy(() => import('@/components/assessment-room'));
const ExamRoom = lazy(() => import('@/components/exam-room'));
const CourseRoom = lazy(() => import('@/components/course-room'));
const RemediationCourse = lazy(() => import('@/components/remediation-course'));
const StudyView = lazy(() => import('@/components/study-view'));
const YouView = lazy(() => import('@/components/you-view'));
const WatchDevices = lazy(() => import('@/components/watch-devices'));
const OnboardingView = lazy(() => import('@/components/onboarding-view'));
const ExamSprintView = lazy(() => import('@/components/exam-sprint-view'));
const ProductSubjects = lazy(() => import('@/components/product-workspaces').then((module) => ({ default: module.ProductSubjects })));
const ProductResults = lazy(() => import('@/components/product-workspaces').then((module) => ({ default: module.ProductResults })));
const base: StudyData = {
  nodes: [],
  questions: [],
  events: [],
  exams: [],
  notes: [],
  materials: [],
  tests: [],
  packs: [],
  settings: { dailyMinutes: 20, name: '我的学习空间', surprise: true },
};
export default function Workspace() {
  useTranslation();
  useEffect(() => {
    if (!localStorage.getItem('review-playful-intro-v1')) {
      localStorage.setItem('review-visual-theme', 'playful');
      localStorage.setItem('review-playful-intro-v1', '1');
    }
    document.documentElement.dataset.reviewTheme =
      localStorage.getItem('review-visual-theme') || 'playful';
  }, []);
  const [data, setData] = useState<StudyData>(base),
    [page, setPage] = useState('home'),
    [subject, setSubject] = useState('all'),
    [section, setSection] = useState(''),
    [cloudUser, setCloudUser] = useState<any>(null),
    [aiReady, setAiReady] = useState(false),
    [pending, setPending] = useState(0),
    [syncing, setSyncing] = useState(false),
    [message, setMessage] = useState(''),
    [ready, setReady] = useState(false),
    [identityReady, setIdentityReady] = useState(false),
    [online, setOnline] = useState(true),
    [session, setSession] = useState<{
      id: string;
      items: QueueItem[];
      mode: 'review' | 'test';
      title: string;
    } | null>(null);
  const [preparing, setPreparing] = useState('');
  const sessionNamespace = useRef(currentNamespace());
  const prepareLock = useRef(false);
  const prepare = useCallback(async () => {
    if (prepareLock.current) return;
    prepareLock.current = true;
    try {
      const snapshot = await loadData();
      const sm = computeMastery(snapshot.nodes, snapshot.events);
      const namespaceAtStart = currentNamespace();
      const now = Date.now();
      const admission = createLearningEligibility(snapshot,{mode:'variant',now});
      const ranked = snapshot.nodes.filter(n=>admission.node(n).allowed)
        .flatMap((n) =>
          n.skills.map((sk) => {
            const state = sm[n.id + '::' + sk.id] ?? initial(n.id, sk.id);
            return {
              n,
              sk,
              state,
              rank: priority(n, state, snapshot.events, snapshot.exams, now),
            };
          }),
        )
        .filter(
          (t) =>
            !(
              t.state.mastery >= 0.9 &&
              t.state.nextReview &&
              Date.parse(t.state.nextReview) > now
            ),
        )
        .sort((a, b) => b.rank - a.rank);
      const candidates = SUBJECTS.map((s) =>
        ranked.find((t) => t.n.subject === s.id),
      ).filter(Boolean);
      let cursor = 0,
        completed = 0,
        failed = 0;
      const worker = async () => {
        while (cursor < candidates.length) {
          if (currentNamespace() !== namespaceAtStart)
            throw new Error('账户已切换，已暂停准备新题');
          const t = candidates[cursor++]!;
          setPreparing(
            '正在准备今日练习 · ' + completed + '/' + candidates.length,
          );
          try {
            const current = await loadData(namespaceAtStart);
            if (!getLearningEligibility(current,t.n,{mode:'variant'}).allowed) continue;
            await generateVerified(
              t.n,
              t.sk,
              flowDifficulty(snapshot, t.n.id, t.sk.id, t.state.mastery)
                .difficulty,
              t.n.subject === 'ce' ? 'SAT' : '自适应复习',
              snapshot.events
                .filter(
                  (e) =>
                    e.nodeId === t.n.id &&
                    e.skillId === t.sk.id &&
                    e.score < 0.6,
                )
                .slice(-4)
                .map(
                  (e) =>
                    snapshot.questions.find((q) => q.id === e.questionId)
                      ?.prompt ?? '',
                ),
              () => {},
            );
          } catch {
            failed++;
          }
          completed++;
          if (currentNamespace() === namespaceAtStart)
            setData(await loadData());
        }
      };
      await Promise.all([worker(), worker()]);
      if (failed)
        setMessage(
          '已完成 ' +
            (completed - failed) +
            ' 道练习，其余题目可在学科中心继续准备',
        );
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : '题目准备暂未完成，可在学科练习中继续',
      );
    } finally {
      setPreparing('');
      prepareLock.current = false;
    }
  }, []);
  function safename(id: string) {
    return SUBJECTS.find((s) => s.id === id)?.name ?? id;
  }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((msg: string) => {
    setMessage(msg);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(''), 8000);
  }, []);
  const refresh = useCallback(async () => {
    setData(await loadData());
    setPending(await pendingCount());
  }, []);
  const [syncStatus,setSyncStatus]=useState<{account:string|null;lastSyncAt?:string;error?:string}>({account:null});
  useEffect(()=>{setSyncStatus({account:cloudUser?.id??null});},[cloudUser?.id]);
  const sync = useCallback(async () => {
    const syncNamespace=currentNamespace();
    setSyncing(true);
    try {
      if(syncNamespace==='local')throw new Error('请先登录学习账户');
      if(!navigator.onLine)throw new Error('当前离线，联网后可同步');
      await syncCloud();
      if(syncNamespace!==currentNamespace())return false;
      await refresh();
      if(syncNamespace!==currentNamespace())return false;
      setSyncStatus({account:syncNamespace,lastSyncAt:new Date().toISOString()});
      return true;
    } catch (e) {
      if(syncNamespace===currentNamespace())setSyncStatus({account:syncNamespace,error:e instanceof Error?e.message:'同步未完成'});
      notify(e instanceof Error ? e.message : '云端暂时不可用，本地学习正常');
      return false;
    } finally {
      setSyncing(false);
    }
  }, [notify, refresh]);
  const navigate = useCallback((p: string, s = 'all', view = '', target?: string) => {
    setPage(p);
    setSubject(s);
    setSection(view);
    const next = workspaceHash({ page: p, subject: s, section: view, target });
    if (location.hash !== next)
      history.pushState({ ...history.state, reviewRoute: next }, '', next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);
  // Resolve the active account before choosing a visitor or returning-learner entry.
  // Deep links (courses, pairing, settings, ongoing work) never pass through marketing.
  const website = page === 'website' || (page === 'home' && !hasLearningWorkspace(data));
  const sprint = page === 'sprint' && data.jobs?.find(j => j.kind === 'exam-sprint' && j.status !== 'complete');
  const protectedStudy = page === 'exam' || page === 'assessment' ||
    (page === 'study' && session?.mode === 'test') ||
    (sprint && ['baseline', 'check'].includes(sprint.phases?.[sprint.phase]?.kind));
  const variantAccount = ready && identityReady && aiReady && online && !website &&
    !protectedStudy && data.settings.assistantAi !== false ? currentNamespace() : null;
  const variantWorker = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!variantAccount) return;
    const controller = new AbortController();
    variantWorker.current = controller;
    return () => {
      controller.abort();
      variantWorker.current = null;
    };
  }, [variantAccount]);
  useEffect(() => {
    if (!variantAccount || !nextVariantTarget(data)) return;
    const signal = variantWorker.current?.signal;
    if (!signal) return;
    const timer = setTimeout(() => {
      void import('@/lib/automatic-variant-client')
        .then(({ prepareAutomaticVariant }) => prepareAutomaticVariant(variantAccount, signal))
        .then(saved => {
          if (saved && !signal.aborted && currentNamespace() === variantAccount) return refresh();
        }).catch(() => {});
    }, 800);
    return () => clearTimeout(timer);
  }, [variantAccount, data, refresh]);
  const start = useCallback(
    (
      items: QueueItem[],
      mode: 'review' | 'test' = 'review',
      title = '模拟测试',
      recommendation?: {
        trace: import('@/lib/study-utility').DecisionTrace;
        actionId: string;
      },
      scopeMode?: 'history',
    ) => {
      const eligibility=createLearningEligibility(stateRef.current.data,{mode:scopeMode ?? (mode==='test'?'assessment':'practice')});
      items = items.filter(({question}) => eligibility.question(question).allowed);
      if (!items.length) {
        notify('当前没有可用题目，请选择其他范围或导入内容');
        return;
      }
      if (mode === 'review' && !scopeMode) items = weaveAutomaticVariants(stateRef.current.data, items);
      const next = {
        id: uid(),
        items,
        mode,
        title,
        scopeMode,
        ...(recommendation
          ? {
              recommendationId: recommendation.trace.id,
              recommendationActionId: recommendation.actionId,
            }
          : {}),
      };
      const sessionNamespace = currentNamespace();
      void put(
        'job',
        {
          ...next,
          kind: 'session',
          status: 'active',
          createdAt: new Date().toISOString(),
        },
        'active-session',
        false,
        sessionNamespace,
      )
        .then(() => {
          if (sessionNamespace !== currentNamespace()) return;
          if (recommendation)
            void import('@/lib/study-trace-client')
              .then((m) =>
                m.recordRecommendationOutcome(
                  recommendation.trace,
                  recommendation.actionId,
                  'started',
                  next.id,
                  sessionNamespace,
                ),
              )
              .catch(() => {});
          setSession(next);
          if (mode === 'review') trackProductEvent('study_start', 'study');
          navigate('study');
        })
        .catch(() => notify('未能保存复习进度，请检查设备存储'));
    },
    [navigate, notify],
  );
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        let d = await restoreNamespace();
        if (alive) {
          setData(d);
          setReady(true);
        }
        try {
          const v = await account();
          if (alive) {
            const nextAccount = v.user?.id ?? null;
            if (currentNamespace() !== (nextAccount ?? 'local')) {
              d = await switchAccount(nextAccount);
              if (alive) setData(d);
            }
            if (alive) {
              setCloudUser(v.user);
              setAiReady(v.aiReady);
            }
          }
        } catch {
        } finally {
          if (alive) setIdentityReady(true);
        }
      } catch {
        notify('无法打开本地数据库，请检查浏览器存储权限');
      }
    })();
    const updateNetwork = () => setOnline(navigator.onLine);
    updateNetwork();
    window.addEventListener('online', updateNetwork);
    window.addEventListener('offline', updateNetwork);
    const onHash = () => {
      const route = parseWorkspaceRoute(location.hash);
      if (isRetiredWorkspaceRoute(location.hash)) {
        const next = workspaceHash(route);
        history.replaceState({ ...history.state, reviewRoute: next }, '', next);
      }
      setPage(route.page);
      setSubject(route.subject);
      setSection(route.section);
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    if ('serviceWorker' in navigator && location.hostname !== 'localhost')
      navigator.serviceWorker.register(assetPath('sw.js')).catch(() => {});
    return () => {
      alive = false;
      window.removeEventListener('online', updateNetwork);
      window.removeEventListener('offline', updateNetwork);
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, [notify]);
  useEffect(() => {
    if (!ready) return;
    const sameAccount = sessionNamespace.current === currentNamespace();
    sessionNamespace.current = currentNamespace();
    setSession((current) =>
      sessionForView(data.jobs, current, sameAccount && page === 'study'),
    );
  }, [ready, cloudUser?.id, data.jobs]);
  useEffect(() => {
    if (!ready || !cloudUser || !online) return;
    void sync();
    const id = setInterval(() => void sync(), 60000);
    return () => clearInterval(id);
  }, [ready, cloudUser?.id, online, sync]);
  const states = useMemo(
    () => computeMastery(data.nodes, data.events),
    [data.nodes, data.events],
  );
  const queue = useMemo(() => buildQueue(data), [data]);
  const stateRef = useRef({ data, start, navigate });
  stateRef.current = { data, start, navigate };
  useEffect(() => {
    const ctx = (document as any).modelContext;
    if (!ctx?.registerTool) return;
    const controller = new AbortController();
    const register = (tool: any) =>
      Promise.resolve(
        ctx.registerTool(tool, { signal: controller.signal }),
      ).catch(() => {});
    void register({
      name: 'get_review_plan',
      title: '查看今日复习计划',
      description:
        'Read the current daily review plan and weak skill targets without changing records.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute(input: any) {
        if (!input || Object.keys(input).length)
          throw new Error('No input fields expected');
        return {
          plan: buildQueue(stateRef.current.data).map((x) => ({
            questionId: x.question.id,
            nodeId: x.question.nodeId,
            skillId: x.question.skillId,
            reason: x.reason,
          })),
        };
      },
    });
    void register({
      name: 'start_review_session',
      title: '开始复习',
      description:
        'Start a visible review session from the daily plan. This does not submit answers or modify mastery.',
      inputSchema: {
        type: 'object',
        properties: {
          subject: { type: 'string', enum: SUBJECTS.map((s) => s.id) },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, untrustedContentHint: false },
      execute(input: any) {
        if (
          !input ||
          Object.keys(input).some((k) => k !== 'subject') ||
          (input.subject && !SUBJECTS.some((s) => s.id === input.subject))
        )
          throw new Error('Invalid subject');
        const items = buildQueue(stateRef.current.data, {
          subject: input.subject,
        });
        if (!items.length) throw new Error('No questions due');
        stateRef.current.start(items);
        return { started: true, questionCount: items.length };
      },
    });
    return () => controller.abort();
  }, []);
  const naviAvailable = ready && identityReady && !website &&
    !['website', 'exam', 'assessment', 'sprint', 'onboarding'].includes(page) && session?.mode !== 'test';
  return (
    <ReviewContext.Provider
      value={{
        data,
        states,
        refresh,
        navigate,
        start,
        notify,
        subject,
        section,
        cloudUser,
        setCloudUser,
        aiReady,
        sync,
        pending,
        syncing,
        syncStatus,
        prepare,
        preparing,
      }}
    >
      <ProductLocale locale={data.settings.locale} ready={ready}/>
      {ready && !website && <ProductInsights page={page} />}
      {naviAvailable && <NaviWorkspace key={currentNamespace()}/>}
      <NaviPageSurface page={page} scope={JSON.stringify([currentNamespace(), page, subject, section])} enabled={naviAvailable}>
      {page === 'website' || (ready && identityReady && website) ? <WebsiteView locale={data.settings.locale}/> : !ready || (page === 'home' && !identityReady) ? <WorkspaceLoading/> : ready &&
      [
        'home',
        'devices',
        'plan',
        'subjects',
        'library',
        'results',
        'analytics',
        'super','membership',
        'you',
        'study',
        'sprint',
      ].includes(page) ? (
        <ProductShell key={currentNamespace()} page={page}>
          <Suspense fallback={<WorkspaceLoading/>}>
          {page === 'home' || page === 'plan' ? (
            <ProductHome enterPlan={page === 'plan'} />
          ) : page === 'sprint' ? (
            <ExamSprintView key={currentNamespace()+'-'+subject}/>
          ) : page === 'study' ? (
            session?.mode === 'test' ? (
              <AssessmentRoom
                key={session.id + currentNamespace()}
                session={session}
                finish={() => {
                  if (
                    data.jobs?.some(
                      (j) =>
                        j.kind === 'session' &&
                        j.id === session.id &&
                        j.status === 'complete',
                    )
                  )
                    setSession(null);
                  navigate('plan');
                }}
              />
            ) : (
              <div className="alpha-workspace">
                <StudyView
                  session={session}
                  finish={() => {
                    if (
                      session &&
                      data.jobs?.some(
                        (j) =>
                          j.kind === 'session' &&
                          j.id === session.id &&
                          j.status === 'complete',
                      )
                    )
                      setSession(null);
                    navigate('home');
                  }}
                />
              </div>
            )
          ) : page === 'subjects' || page === 'library' ? (
            <ProductSubjects
              key={page}
              initialView={page === 'library' ? 'materials' : 'subjects'}
            />
          ) : page === 'results' || page === 'analytics' ? (
            <ProductResults
              initialView={page === 'analytics' ? 'analysis' : 'scores'}
            />
          ) : page === 'devices' ? (
            <div className="alpha-workspace"><WatchDevices key={currentNamespace()}/></div>
          ) : page === 'you' ? (
            <div className="alpha-workspace">
              <YouView />
            </div>
          ) : page === 'membership' || page === 'super' ? <MembershipView /> : null}
          </Suspense>
        </ProductShell>
      ) : <Suspense fallback={<WorkspaceLoading/>}>{page === 'course' && ready ? <CourseRoom key={subject+currentNamespace()} courseId={subject}/> : page === 'remedy' && ready ? <RemediationCourse key={subject+currentNamespace()} courseId={subject}/> : page === 'onboarding' && ready ? <OnboardingView key={currentNamespace()}/> : page === 'exam' && ready ? <ExamRoom key={subject+currentNamespace()} runId={subject}/> : page === 'assessment' && ready ? (()=>{const draft=data.jobs?.find(j=>j.id===subject&&j.kind==='assessment');return draft?.session?<AssessmentRoom key={subject+currentNamespace()} session={draft.session} finish={()=>navigate('results')}/>:<div role="status">此测试尚未同步完整<button onClick={()=>void sync()}>同步后重试</button></div>})() : <div role="status">正在读取学习记录…</div>}</Suspense>}
      </NaviPageSurface>
      {message && (
        <div className="toast" role="status">
          <span>{message}</span>
          <button aria-label="关闭通知" onClick={() => setMessage('')}>
            <X size={16} />
          </button>
        </div>
      )}
    </ReviewContext.Provider>
  );
}
