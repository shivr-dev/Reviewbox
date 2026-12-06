export const SUBJECTS = [
  {
    id: 'chinese',
    name: '语文',
    en: 'Chinese',
    glyph: '文',
    course: '初中语文',
    color: '#ac5a4c',
  },
  {
    id: 'math',
    name: '数学',
    en: 'Mathematics',
    glyph: '𝑥',
    course: '初中数学',
    color: '#626bb0',
  },
  {
    id: 'english',
    name: '英语',
    en: 'English',
    glyph: 'En',
    course: 'Keyterms & Writing',
    color: '#8b789b',
  },
  {
    id: 'ce',
    name: '中教英语 CE',
    en: 'Chinese English',
    glyph: 'CE',
    course: 'SAT / ACT · Grammar',
    color: '#5893a6',
  },
  {
    id: 'physics',
    name: '物理',
    en: 'Physics',
    glyph: 'φ',
    course: '大陆初中物理',
    color: '#508686',
  },
  {
    id: 'chemistry',
    name: '化学',
    en: 'Chemistry',
    glyph: '化',
    course: '九年级化学',
    color: '#5b987c',
  },
  {
    id: 'biology',
    name: '生物',
    en: 'Biology',
    glyph: '生',
    course: '初中生物学',
    color: '#697c52',
  },
  {
    id: 'history',
    name: '历史',
    en: 'History',
    glyph: '史',
    course: '历史与社会',
    color: '#aa8b57',
  },
] as const;
export type Subject = (typeof SUBJECTS)[number]['id'];
export type Skill = { id: string; title: string; difficulty: number };
export type Node = {
  id: string;
  subject: Subject;
  course: string;
  unit: string;
  chapter: string;
  title: string;
  description: string;
  prerequisites: string[];
  dependencies?: {
    nodeId: string;
    kind: 'requires' | 'helpful' | 'parallel';
    weight?: number;
  }[];
  relatedNodes: string[];
  importance: number;
  examWeight: number;
  skills: Skill[];
  source: string;
  version: string;
  tags?: string[];
};
export type LegacyDiagram = {
  type: 'geometry' | 'function_graph' | 'physics';
  canvas?: { width: number; height: number };
  points?: { id: string; x: number; y: number }[];
  segments?: string[][];
  labels?: boolean;
  functions?: { expression: string; label: string }[];
  xRange?: number[];
  yRange?: number[];
  showGrid?: boolean;
  showAxes?: boolean;
  circles?: { x: number; y: number; r: number; label?: string }[];
  arrows?: { x1: number; y1: number; x2: number; y2: number; label?: string }[];
  polygons?: { points: number[][]; fill?: string }[];
  angles?: {
    x: number;
    y: number;
    r: number;
    start: number;
    end: number;
    label?: string;
  }[];
  labelsText?: { x: number; y: number; text: string }[];
  rects?: {
    x: number;
    y: number;
    width: number;
    height: number;
    label?: string;
    liquid?: boolean;
  }[];
};
export type Diagram = LegacyDiagram | import('./diagram-spec').SemanticDiagram;
export type RubricItem = {
  id: string;
  title: string;
  max: number;
  description: string;
  skillId: string;
  fullCredit?: string;
  partialCredit?: string;
  deductions?: string;
  equivalentAnswers?: string[];
  independentCredit?: boolean;
  carryForward?: boolean;
};
export type Question = {
  advanced?: import('./question-registry').AdvancedTask;
  answerFormat?: 'text'|'latex'|'mixed';
  metadataConfidence?: {
    difficulty?: number;
    skill?: number;
    prerequisite?: number;
    expectedSeconds?: number;
  };
  /** Derived from private review records; never imported as content. */
  reviewStatus?: 'active' | 'paused';
  /** Q-matrix attributes describe what the task requires, never the learner's error. */
  cognitiveAttributes?: string[];
  conceptIds?: string[];
  contextId?: string;
  memoryFamily?: 'formula' | 'vocabulary' | 'fact' | 'reasoning';
  examTask?: import('./exam-model').ExamTask;
  schemaVersion: 1;
  id: string;
  nodeId: string;
  skillId: string;
  subject: Subject;
  type: string;
  prompt: string;
  answer: string;
  explanation: string;
  difficulty: number;
  expectedSeconds: number;
  variant: string;
  options?: string[];
  acceptedAnswers?: string[];
  matching?: {
    left: { id: string; text: string }[];
    right: { id: string; text: string }[];
  };
  transferFrom?: string;
  referenceProvenance?: {kind:'generated-variant';generatedAt:string;model:string;trainingGoal:string;changes:string;sources:{id:string;source:'k12'|'eduqs'|'cjeval';url:string;revision:string;sourceId:string;license:string;rights:string}[]};
  collectionId?: string;
  dependencyGroup?: string;
  collectionTitle?: string;
  passage?: string;
  rubric?: RubricItem[];
  gradingRule?: import('./grading-rules').GradingRule;
  solution?: string[];
  diagram?: Diagram;
  media?: {id:string;src:string;alt:string;purpose?:'question'|'solution'}[];
  diagramChoice?: 'original'|'redraw'|'skip';
  diagramHistory?: {diagram:Diagram;choice?:'original'|'redraw'|'skip';at:string}[];
  source: string;
  tags: string[];
  verified?: boolean;
  verification?: { method: string; solverCount: number; at: string };
  expiresAt?: string;
  version: string;
};
export type Grade = {
  ruleId?: string;
  ruleVersion?: string;
  ruleSnapshot?: import('./grading-rules').GradingRule;
  referenceSnapshot?: string;
  solo?: {level:'L1'|'L2'|'L3'|'L4'|'L5';reason:string;evidence:string};
  criteria: {
    id: string;
    score: number;
    evidence: string;
    missing: string;
    suggestion: string;
  }[];
  score: number;
  maxScore: number;
  label: string;
  exampleAnswer: string;
  feedback: string;
  model: string;
};
export type AnswerEvent = {
  structuredGrade?: import('./advanced-grading').StructuredGrade;
  matchingSnapshot?:{matching:NonNullable<Question['matching']>;reference:string;questionVersion:string};
  answerFormat?: 'text'|'latex'|'mixed';
  hintLevel?: 'light' | 'method' | 'step' | 'answer';
  wallTimeMs?: number;
  idleMs?: number;
  attemptNumber?: number;
  previousAttemptId?: string;
  errorCause?: {
    concept: number;
    calculation: number;
    reading: number;
    careless: number;
    unknown: number;
    confirmed?: boolean;
    evidenceIds?: string[];
  };
  /** Derived exclusion; raw event and its original score remain immutable. */
  voidedBy?: { id: string; reason: string };
  learningEvidence?: {
    version: 1;
    assessment: 'objective' | 'rubric' | 'self';
    sprintAssessment?: 'baseline' | 'post' | 'retention';
    suspect?: boolean;
    signals?: string[];
    verificationOf?: string;
    pressure?: boolean;
    timedOut?: boolean;
    policy?: 'cautious' | 'balanced' | 'expansive';
    intervalFactor?: number;
    predictedSuccess?: number;
    memoryFamily?: 'formula' | 'vocabulary' | 'fact' | 'reasoning';
    cognitiveAttributes?: string[];
    conceptIds?: string[];
    contextId?: string;
    transferFrom?: string;
    remediationId?: string;
    remediationGroup?: string;
    remediationPhase?: 'practice' | 'verify';
    gameRecovery?: boolean;
  };
  id: string;
  questionId: string;
  nodeId: string;
  skillId: string;
  subject: Subject;
  outcome: 'correct' | 'unsure' | 'wrong';
  score: number;
  source: 'self' | 'rubric' | 'test';
  grade?: Grade;
  answer?: string;
  occurredAt: string;
  displayedAt: string;
  revealedAt: string;
  activeThinkMs: number;
  expectedSeconds: number;
  difficulty: number;
  variant: string;
  usedHint: boolean;
  reason: string;
  sessionId: string;
  localDay: string;
  version: 1;
  targets?: { nodeId?: string; skillId: string; score: number; weight: number }[];
  evidenceWeight?: number;
  predictedConfidence?: 'sure' | 'unsure' | 'guess';
};
export type Mastery = {
  evidenceDays?: string[];
  successDays?: string[];
  nodeId: string;
  skillId: string;
  mastery: number;
  stability: number;
  confidence: number;
  lastReviewed: string | null;
  lastSuccess: string | null;
  checkpoint: string | null;
  checkpointVariant: string;
  stage: number;
  nextReview: string | null;
  attemptCount: number;
  errorCount: number;
  gainDay: string;
  dailyGain: number;
  lastFailure: string | null;
};
export type Exam = {
  scheduleStatus?: 'active' | 'cancelled';
  scheduleUpdatedAt?: string;
  id: string;
  title: string;
  subject: Subject;
  date: string;
  scope: string[];
  scopeRule?: import('./learning-eligibility').ExamScopeRule;
  scopeAtResult?: string[];
  target: number;
  dailyMinutes: number;
  result?: {
    score: number;
    maxScore: number;
    credits: number;
    recordedAt: string;
  };
  scoreReminderAfter?: string;
  scoreReminderEnabled?: boolean;
  review?: {
    expectation: 'below' | 'met' | 'above' | '';
    causes: ('concept' | 'calculation' | 'timing' | 'format' | 'reading')[];
    nodeIds: string[];
    followUp: boolean;
    lossNotes?: string;
    updatedAt: string;
  };
  simulation?: {
    exam: import('./exam-model').ExamKind;
    mapSection?: 'Reading' | 'Language Usage';
    grade?: number;
    paperId?: string;
  };
};
export const isExamScheduled = (exam: Exam) =>
  exam.scheduleStatus !== 'cancelled';
export type Note = { id: string; nodeId: string; body: string };
export type Material = {
  id: string;
  name: string;
  subject: Subject;
  text: string;
  nodeIds: string[];
  date: string;
  type: string;
};
export type TestResult = {
  id: string;
  title: string;
  subject: Subject | 'all';
  sessionId: string;
  eventIds: string[];
  at: string;
  scope: string[];
};
export type Pack = {
  schemaVersion: 1;
  manifest: {
    id: string;
    title: string;
    version: string;
    subject: string;
    description: string;
    changelog: string;
    compatibility: string;
    catalog?: import('./community-metadata').CatalogDeclaration;
    curriculumSuggestion?: { year?: string; term?: string; phase?: string; examTitle?: string; containsHistory?: boolean };
    scoringPolicy?: import('./grading-rules').ScoringPolicy;
      /** Exact installed content membership; older manifests may need re-importing. */
      nodeIds?: string[];
      questionIds?: string[];
  };
  knowledge: Node[];
  questions: Question[];
  keyterms?: unknown[];
  rubrics?: unknown[];
};
export type RecordKind =
  | 'node'
  | 'question'
  | 'event'
  | 'exam'
  | 'note'
  | 'material'
  | 'setting'
  | 'test'
  | 'pack'
  | 'job';
export type LocalRecord = {
  id: string;
  kind: RecordKind;
  payload: any;
  updated_at: string;
  deleted: boolean;
};
export type StudyData = {
  /** Read-only snapshots for reports; never enter practice queues. */
  historicalQuestions?: Question[];
  /** Verified Navi material reserved for practice. */
  practiceVariants?: Question[];
  jobs?: any[];
  nodes: Node[];
  questions: Question[];
  events: AnswerEvent[];
  exams: Exam[];
  notes: Note[];
  materials: Material[];
  tests: TestResult[];
  packs: Pack['manifest'][];
  settings: {
    dailyMinutes: number;
    name: string;
    surprise: boolean;
    productDataCollection?: { enabled: boolean; updatedAt: string };
    termsAcceptance?: { version: string; acceptedAt: string };
    dailyQuestionGoal?: number;
    superPromoDismissed?: boolean;
    gameSound?: boolean;
    gameHearts?: boolean;
    gameSkin?: string;
    locale?: 'zh-CN'|'zh-TW'|'ja'|'ko'|'en'|'es'|'fr'|'ru';
    assistantAi?: boolean;
    studyMode?: 'auto' | 'guided' | 'manual';
    studyAutoStart?: { enabled: boolean; acknowledgedAt: string };
    learningProfile?: import('./learning-check-in').LearningProfile;
    learningCheckIn?: import('./learning-check-in').CheckInDraft;
    sprintPreferences?: { minutes: number; goal: import('./exam-sprint').SprintGoal };
    studyPolicy?: { id: string; previousId?: string; changedAt?: string };
    examGpa?: {
      scale: number;
      formula: string;
      weighted: boolean;
      from?: string;
      to?: string;
      bands?: { minimum: number; points: number; label?: string }[];
    };
    assistant?: {
      version: 1;
      onboardedAt?: string;
      onboardingStep?: number;
      onboardingVersion?: number;
      weights: Record<string, number>;
      dailyMinutes: number;
    };
  };
};
export type QueueItem = {
  prerequisiteFor?: string;
  gameRecovery?: boolean;
  remediationId?: string;
  remediationGroup?: string;
  remediationPhase?: 'practice' | 'verify';
  verificationOf?: string;
  predictedSuccess?: number;
  question: Question;
  reason: string;
  priority: number;
  scaffold?: string;
  intervention?: { kind: import('./learning-interventions').SprintIntervention; attribute: string };
};
export const keyOf = (nodeId: string, skillId: string) =>
  `${nodeId}::${skillId}`;
export const subjectName = (id: string) =>
  SUBJECTS.find((s) => s.id === id)?.name ?? id;
export const uid = () => crypto.randomUUID();
export const localDay = (at: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
