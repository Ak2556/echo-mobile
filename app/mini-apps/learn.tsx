import React, { useMemo, useState } from 'react';
import { openRoute } from '../../lib/routing/openRoute';
import { ICON_SIZE } from '../../lib/ui/icons';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import {
  BookOpen,
  ChalkboardTeacher,
  CheckCircle,
  CircleDashed,
  ClipboardText,
  GearSix,
  GraduationCap,
  LinkSimple,
  NotePencil,
  Play,
  Question,
  Waveform,
  Target,
  Timer,
} from 'phosphor-react-native';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { HeaderActionButton } from '../../components/ui/HeaderActionButton';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { EdgeFeaturePanel } from '../../components/mini-apps/EdgeFeaturePanel';
import { Disclosure } from '../../components/learn/Disclosure';
import { LecturesPanel } from '../../components/learn/LecturesPanel';
import { SessionsPanel } from '../../components/learn/SessionsPanel';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { IconBadge } from '../../components/ui/IconBadge';
import { showToast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/ui/theme';
import { CURRENCIES, formatPrice, type CurrencyCode } from '../../lib/mini-apps/currency';
import { CURATED_LEARNING_TOPICS, createLearningGoalFromTopic, type CuratedLearningTopic } from '../../lib/mini-apps/learningTopicLibrary';
import {
  addOneOnOnePackage,
  addOneOnOneSlot,
  addLearningEvidence,
  addLearningAssignment,
  addLearningCodeLab,
  addLearningFlashcard,
  addLearningLearner,
  addLearningReflection,
  addLearningResource,
  addLearningSession,
  addRubricCriterion,
  answerQuiz,
  createLearningGoal,
  createLinkedLearningNote,
  createLearningPlanNote,
  createLearningTask,
  DEFAULT_LEARNING_SETTINGS,
  LEARNING_CATEGORIES,
  learningCoachPrompts,
  learningStats,
  loadLearningGoals,
  loadLearningSettings,
  MODE_LABELS,
  requestOneOnOneBooking,
  scheduleLearningBlock,
  saveLearningSettings,
  saveLearningGoals,
  scoreRubricCriterion,
  toggleOneOnOnePackage,
  toggleOneOnOneSlot,
  toggleAssignment,
  toggleFlashcard,
  toggleLearningTask,
  toggleMilestone,
  toggleLearningCodeLab,
  toggleSyllabusWeek,
  updateOneOnOneBookingDetails,
  updateOneOnOneBookingStatus,
  updateOneOnOneProfile,
  updateLearnerProgress,
  updateLearningGoalSettings,
  type LearningGoal,
  type LearningLevel,
  type LearningMode,
  type LearningSettings,
} from '../../lib/mini-apps/learn';
import { ttx } from '../../lib/i18n/i18n';

const LEVELS: { id: LearningLevel; label: string }[] = [
  { id: 'beginner', label: 'Beginner' },
  { id: 'some', label: 'Some knowledge' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'advanced', label: 'Advanced' },
];
const MODES: { id: LearningMode; label: string; caption: string }[] = [
  { id: 'student', label: 'Student', caption: 'Learn, revise, quiz' },
  { id: 'teacher', label: 'Teacher', caption: 'Lessons, assignments' },
  { id: 'coach', label: 'Coach', caption: 'Practice, feedback' },
];
const MINUTES = [10, 20, 30, 45, 60];
/**
 * Four places, not eleven.
 *
 * Learn had a tab each for today, library, 1:1, studio, people, roadmap,
 * practice, coach, classroom, progress and settings — eight of them visible
 * even with teacher tools switched off. Nothing was wrong with any single one;
 * the row of chips was simply longer than anyone would read, so most of the app
 * was never found.
 *
 * These four are the questions people actually arrive with: what do I do now,
 * what am I studying, who am I meeting, how far have I come. Everything that
 * used to be a tab is still here, as a labelled section inside the group it
 * belongs to — collapsed by default, so a tab opens on one thing.
 */
type LearnTab = 'today' | 'learn' | 'sessions' | 'progress' | 'settings';

const TAB_LABEL: Record<LearnTab, string> = {
  today: 'Today',
  learn: 'Learn',
  sessions: 'Sessions',
  progress: 'Progress',
  settings: 'Settings',
};

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <AnimatedPressable onPress={onPress} scaleValue={0.94} haptic="light" accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }}>
      <View style={{
        borderRadius: radius.full,
        paddingHorizontal: 12,
        paddingVertical: 8,
        backgroundColor: active ? colors.accent : colors.surfaceHover,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: active ? colors.accent : colors.border,
      }}>
        <Text style={{ color: active ? colors.bgPure : colors.textSecondary, fontSize: fontSizes.meta, fontWeight: '800' }}>{label}</Text>
      </View>
    </AnimatedPressable>
  );
}

// Matches MiniStatCard's suite look (Fraunces accent value + eyebrow label);
// keeps minWidth so the 4-up stat rows in deeper tabs still wrap gracefully.
function Stat({ label, value }: { label: string; value: string }) {
  const { colors, font, radius } = useTheme();
  return (
    <View style={{
      flex: 1,
      minWidth: 92,
      borderRadius: radius.card,
      paddingVertical: 12,
      paddingHorizontal: 12,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.glassBorder,
    }}>
      <Text style={[font.display, { color: colors.accent, fontSize: 22 }]} numberOfLines={1}>{value}</Text>
      <Text style={[font.eyebrow, { color: colors.textMuted, fontSize: 10.5, marginTop: 3 }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

export default function LearnScreen() {
  const router = useRouter();
  const { colors, font, radius, fontSizes } = useTheme();
  const [goals, setGoals] = useState<LearningGoal[]>([]);
  const [settings, setSettings] = useState<LearningSettings>(DEFAULT_LEARNING_SETTINGS);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<LearnTab>('today');
  const [showSetup, setShowSetup] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(DEFAULT_LEARNING_SETTINGS.defaultCategory);
  const [mode, setMode] = useState<LearningMode>(DEFAULT_LEARNING_SETTINGS.defaultMode);
  const [level, setLevel] = useState<LearningLevel>(DEFAULT_LEARNING_SETTINGS.defaultLevel);
  const [targetOutcome, setTargetOutcome] = useState('');
  const [dailyMinutes, setDailyMinutes] = useState(DEFAULT_LEARNING_SETTINGS.defaultDailyMinutes);
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [resourceTitle, setResourceTitle] = useState('');
  const [resourceDetail, setResourceDetail] = useState('');
  const [reflection, setReflection] = useState('');
  const [assignmentTitle, setAssignmentTitle] = useState('');
  const [assignmentInstructions, setAssignmentInstructions] = useState('');
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionFocus, setSessionFocus] = useState('');
  const [sessionNotes, setSessionNotes] = useState('');
  const [sessionMinutes, setSessionMinutes] = useState('25');
  const [learnerName, setLearnerName] = useState('');
  const [learnerTarget, setLearnerTarget] = useState('');
  const [learnerNotes, setLearnerNotes] = useState('');
  const [learnerLevel, setLearnerLevel] = useState<LearningLevel>('beginner');
  const [evidenceTitle, setEvidenceTitle] = useState('');
  const [evidenceDetail, setEvidenceDetail] = useState('');
  const [rubricTitle, setRubricTitle] = useState('');
  const [rubricDescription, setRubricDescription] = useState('');
  const [codeTitle, setCodeTitle] = useState('');
  const [codeLanguage, setCodeLanguage] = useState('TypeScript');
  const [codePrompt, setCodePrompt] = useState('');
  const [codeStarter, setCodeStarter] = useState('');
  const [codeNotes, setCodeNotes] = useState('');
  const [linkedNoteTitle, setLinkedNoteTitle] = useState('');
  const [linkedNoteBody, setLinkedNoteBody] = useState('');
  const [topicSearch, setTopicSearch] = useState('');
  const [pathTitle, setPathTitle] = useState('');
  const [pathTarget, setPathTarget] = useState('');
  const [pathCategory, setPathCategory] = useState(DEFAULT_LEARNING_SETTINGS.defaultCategory);
  const [pathMode, setPathMode] = useState<LearningMode>(DEFAULT_LEARNING_SETTINGS.defaultMode);
  const [pathLevel, setPathLevel] = useState<LearningLevel>(DEFAULT_LEARNING_SETTINGS.defaultLevel);
  const [pathDailyMinutes, setPathDailyMinutes] = useState(String(DEFAULT_LEARNING_SETTINGS.defaultDailyMinutes));
  const [pathDeadline, setPathDeadline] = useState('');
  const [oneHeadline, setOneHeadline] = useState('');
  const [oneBio, setOneBio] = useState('');
  const [oneExpertise, setOneExpertise] = useState('');
  const [oneTeachingStyle, setOneTeachingStyle] = useState('');
  const [oneRate, setOneRate] = useState('35');
  const [oneCurrency, setOneCurrency] = useState<CurrencyCode>('USD');
  const [oneMeetingLink, setOneMeetingLink] = useState('');
  const [onePolicies, setOnePolicies] = useState('');
  const [packageTitle, setPackageTitle] = useState('');
  const [packageDescription, setPackageDescription] = useState('');
  const [packageMinutes, setPackageMinutes] = useState('45');
  const [packageCount, setPackageCount] = useState('1');
  const [packagePrice, setPackagePrice] = useState('35');
  const [slotLabel, setSlotLabel] = useState('');
  const [slotMinutes, setSlotMinutes] = useState('45');
  const [bookingLearner, setBookingLearner] = useState('');
  const [bookingGoal, setBookingGoal] = useState('');
  const [bookingSchedule, setBookingSchedule] = useState('');
  const [bookingMeeting, setBookingMeeting] = useState('');
  const [bookingPrep, setBookingPrep] = useState('');
  const [bookingHomework, setBookingHomework] = useState('');
  const [bookingFollowUp, setBookingFollowUp] = useState('');

  useFocusEffect(React.useCallback(() => {
    let active = true;
    Promise.all([loadLearningGoals(), loadLearningSettings()])
      .then(([next, nextSettings]) => {
        if (!active) return;
        setGoals(next);
        setSettings(nextSettings);
        setCategory(nextSettings.defaultCategory);
        setMode(nextSettings.defaultMode);
        setLevel(nextSettings.defaultLevel);
        setDailyMinutes(nextSettings.defaultDailyMinutes);
        setCodeLanguage(nextSettings.defaultCodeLanguage);
        setActiveId(current => current ?? next[0]?.id ?? null);
        setShowSetup(next.length === 0);
      })
      .catch(() => { if (active) setGoals([]); });
    return () => { active = false; };
  }, []));

  const activeGoal = useMemo(() => goals.find(goal => goal.id === activeId) ?? goals[0], [activeId, goals]);
  const stats = activeGoal ? learningStats(activeGoal) : null;
  const prompts = activeGoal ? learningCoachPrompts(activeGoal) : [];
  // Settings stays out of the row — it is reached by the gear in the header.
  const learnTabs = useMemo<LearnTab[]>(() => ['today', 'learn', 'sessions', 'progress'], []);

  React.useEffect(() => {
    if (!activeGoal) return;
    setPathTitle(activeGoal.title);
    setPathTarget(activeGoal.targetOutcome);
    setPathCategory(activeGoal.category);
    setPathMode(activeGoal.mode);
    setPathLevel(activeGoal.level);
    setPathDailyMinutes(String(activeGoal.dailyMinutes));
    setPathDeadline(activeGoal.deadline ?? '');
    setOneHeadline(activeGoal.oneOnOneProfile.headline);
    setOneBio(activeGoal.oneOnOneProfile.bio);
    setOneExpertise(activeGoal.oneOnOneProfile.expertise.join(', '));
    setOneTeachingStyle(activeGoal.oneOnOneProfile.teachingStyle);
    setOneRate(String(activeGoal.oneOnOneProfile.baseRate));
    setOneCurrency(activeGoal.oneOnOneProfile.baseCurrency);
    setOneMeetingLink(activeGoal.oneOnOneProfile.meetingLink ?? '');
    setOnePolicies(activeGoal.oneOnOneProfile.policies);
  }, [activeGoal]);

  const persist = (next: LearningGoal[]) => {
    setGoals(next);
    void saveLearningGoals(next);
  };
  const updateGoal = (goal: LearningGoal) => persist(goals.map(item => item.id === goal.id ? goal : item));

  const addGoal = () => {
    const next = createLearningGoal({ title, category, mode, level, targetOutcome, dailyMinutes });
    persist([next, ...goals]);
    setActiveId(next.id);
    setShowSetup(false);
    setTab('today');
    setTitle('');
    setTargetOutcome('');
    showToast('Learning path created', 'Learn');
  };
  const startTopic = (topic: CuratedLearningTopic) => {
    const next = createLearningGoalFromTopic(topic);
    persist([next, ...goals]);
    setActiveId(next.id);
    setShowSetup(false);
    setTab('today');
    showToast('Curated path added', topic.title);
  };

  const saveNote = async () => {
    if (!activeGoal) return;
    await createLearningPlanNote(activeGoal);
    showToast('Saved learning plan to Notes', 'Learn');
  };
  const addTask = async () => {
    if (!activeGoal || !stats?.activeModule) return;
    const open = stats.activeModule.tasks.find(task => !task.done);
    await createLearningTask(activeGoal, open?.title);
    showToast('Added to Tasks', 'Learn');
  };
  const schedule = async () => {
    if (!activeGoal) return;
    await scheduleLearningBlock(activeGoal);
    showToast('Study block added to Planner', 'Learn');
  };

  const createCard = () => {
    if (!activeGoal) return;
    updateGoal(addLearningFlashcard(activeGoal, cardFront, cardBack));
    setCardFront('');
    setCardBack('');
  };
  const createResource = () => {
    if (!activeGoal) return;
    updateGoal(addLearningResource(activeGoal, resourceTitle, resourceDetail));
    setResourceTitle('');
    setResourceDetail('');
  };
  const createReflection = () => {
    if (!activeGoal) return;
    updateGoal(addLearningReflection(activeGoal, reflection));
    setReflection('');
  };
  const createAssignment = () => {
    if (!activeGoal) return;
    updateGoal(addLearningAssignment(activeGoal, assignmentTitle, assignmentInstructions));
    setAssignmentTitle('');
    setAssignmentInstructions('');
  };
  const createSession = () => {
    if (!activeGoal) return;
    updateGoal(addLearningSession(activeGoal, {
      title: sessionTitle,
      minutes: Number.parseInt(sessionMinutes, 10) || activeGoal.dailyMinutes,
      focus: sessionFocus,
      notes: sessionNotes,
    }));
    setSessionTitle('');
    setSessionFocus('');
    setSessionNotes('');
    setSessionMinutes(String(activeGoal.dailyMinutes));
  };
  const createLearner = () => {
    if (!activeGoal) return;
    updateGoal(addLearningLearner(activeGoal, { name: learnerName, target: learnerTarget, level: learnerLevel, notes: learnerNotes }));
    setLearnerName('');
    setLearnerTarget('');
    setLearnerNotes('');
    setLearnerLevel('beginner');
  };
  const createEvidence = () => {
    if (!activeGoal) return;
    updateGoal(addLearningEvidence(activeGoal, evidenceTitle, evidenceDetail));
    setEvidenceTitle('');
    setEvidenceDetail('');
  };
  const createRubric = () => {
    if (!activeGoal) return;
    updateGoal(addRubricCriterion(activeGoal, rubricTitle, rubricDescription));
    setRubricTitle('');
    setRubricDescription('');
  };
  const createCodeLab = () => {
    if (!activeGoal) return;
    updateGoal(addLearningCodeLab(activeGoal, { title: codeTitle, language: codeLanguage, prompt: codePrompt, starterCode: codeStarter, notes: codeNotes }));
    setCodeTitle('');
    setCodePrompt('');
    setCodeStarter('');
    setCodeNotes('');
  };
  const createLinkedNote = async () => {
    if (!activeGoal) return;
    if (settings.autoLinkNotes) {
      const next = await createLinkedLearningNote(activeGoal, linkedNoteTitle, linkedNoteBody);
      updateGoal(next);
    } else {
      updateGoal(addLearningResource(activeGoal, linkedNoteTitle, linkedNoteBody));
    }
    setLinkedNoteTitle('');
    setLinkedNoteBody('');
    showToast(settings.autoLinkNotes ? 'Saved study note' : 'Saved learning resource', 'Learn');
  };
  const applyPathSettings = () => {
    if (!activeGoal) return;
    updateGoal(updateLearningGoalSettings(activeGoal, {
      title: pathTitle,
      targetOutcome: pathTarget,
      category: pathCategory,
      mode: pathMode,
      level: pathLevel,
      dailyMinutes: Number.parseInt(pathDailyMinutes, 10) || activeGoal.dailyMinutes,
      deadline: pathDeadline,
    }));
    showToast('Learning path updated', 'Learn');
  };
  const updateSettings = (next: LearningSettings) => {
    setSettings(next);
    void saveLearningSettings(next);
  };
  const saveDefaults = () => {
    const next = {
      ...settings,
      defaultMode: pathMode,
      defaultLevel: pathLevel,
      defaultCategory: pathCategory,
      defaultDailyMinutes: Number.parseInt(pathDailyMinutes, 10) || settings.defaultDailyMinutes,
      defaultCodeLanguage: codeLanguage.trim() || settings.defaultCodeLanguage,
    };
    updateSettings(next);
    showToast('Defaults saved', 'Learn');
  };
  const saveOneOnOneProfile = () => {
    if (!activeGoal) return;
    updateGoal(updateOneOnOneProfile(activeGoal, {
      enabled: true,
      headline: oneHeadline,
      bio: oneBio,
      expertise: oneExpertise.split(','),
      teachingStyle: oneTeachingStyle,
      baseRate: Number.parseFloat(oneRate) || activeGoal.oneOnOneProfile.baseRate,
      baseCurrency: oneCurrency,
      meetingLink: oneMeetingLink,
      policies: onePolicies,
    }));
    showToast('1:1 offer updated', 'Learn');
  };
  const createPaidPackage = () => {
    if (!activeGoal) return;
    updateGoal(addOneOnOnePackage(activeGoal, {
      title: packageTitle,
      description: packageDescription,
      minutes: Number.parseInt(packageMinutes, 10) || 45,
      sessionCount: Number.parseInt(packageCount, 10) || 1,
      price: Number.parseFloat(packagePrice) || 0,
      currency: oneCurrency,
    }));
    setPackageTitle('');
    setPackageDescription('');
    setPackageMinutes('45');
    setPackageCount('1');
    setPackagePrice(String(Number.parseFloat(oneRate) || 35));
    showToast('Paid package added', 'Learn');
  };
  const createTeachingSlot = () => {
    if (!activeGoal) return;
    updateGoal(addOneOnOneSlot(activeGoal, {
      label: slotLabel,
      durationMinutes: Number.parseInt(slotMinutes, 10) || activeGoal.dailyMinutes,
    }));
    setSlotLabel('');
    setSlotMinutes('45');
  };
  const createBooking = (packageId?: string) => {
    if (!activeGoal) return;
    updateGoal(requestOneOnOneBooking(activeGoal, {
      learnerName: bookingLearner,
      learnerGoal: bookingGoal,
      packageId,
      scheduledFor: bookingSchedule,
      meetingLink: bookingMeeting,
    }));
    setBookingLearner('');
    setBookingGoal('');
    showToast('1:1 booking requested', 'Learn');
  };
  const saveBookingNotes = (bookingId: string) => {
    if (!activeGoal) return;
    updateGoal(updateOneOnOneBookingDetails(activeGoal, bookingId, {
      scheduledFor: bookingSchedule,
      meetingLink: bookingMeeting,
      prepNote: bookingPrep,
      homework: bookingHomework,
      followUp: bookingFollowUp,
    }));
    showToast('Session notes saved', 'Learn');
  };

  return (
    <MiniAppShell
      title={ttx("Learn")}
      subtitle={activeGoal ? 'Master' : 'Master'}
      headerRight={(
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HeaderActionButton icon={GearSix} label={ttx("Learning settings")} onPress={() => setTab('settings')} />
          <HeaderAddButton onPress={() => setShowSetup(true)} label={ttx("Create learning goal")} />
        </View>
      )}
    >
      {showSetup ? (
        <SetupPanel
          title={title}
          setTitle={setTitle}
          targetOutcome={targetOutcome}
          setTargetOutcome={setTargetOutcome}
          mode={mode}
          setMode={setMode}
          category={category}
          setCategory={setCategory}
          level={level}
          setLevel={setLevel}
          dailyMinutes={dailyMinutes}
          setDailyMinutes={setDailyMinutes}
          onCreate={addGoal}
        />
      ) : null}

      {activeGoal && stats ? (
        <>
          <Hero goal={activeGoal} stats={stats} />
          {goals.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 12 }}>
              {goals.map(goal => <Chip key={goal.id} label={goal.title} active={goal.id === activeGoal.id} onPress={() => setActiveId(goal.id)} />)}
            </ScrollView>
          ) : null}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginBottom: 16 }}>
            {learnTabs.map(item => (
              <Chip key={item} label={TAB_LABEL[item]} active={tab === item} onPress={() => setTab(item)} />
            ))}
          </ScrollView>

          {tab === 'learn' && <LecturesPanel />}

          {tab === 'sessions' && <SessionsPanel />}

          {tab === 'today' && (
            <TodayTab
              goal={activeGoal}
              stats={stats}
              onToggleTask={(moduleId, taskId) => updateGoal(toggleLearningTask(activeGoal, moduleId, taskId))}
              onSaveNote={saveNote}
              onAddTask={addTask}
              onSchedule={schedule}
              onPomodoro={() => router.push('/mini-apps/pomodoro' as Href)}
            />
          )}

          {tab === 'learn' && (
            <Disclosure title="Topic library">
            <TopicLibraryTab
              query={topicSearch}
              setQuery={setTopicSearch}
              onStartTopic={startTopic}
            />
            </Disclosure>
          )}

          {tab === 'sessions' && (
            <Disclosure title="My tutoring setup">
            <OneOnOneTab
              goal={activeGoal}
              stats={stats}
              oneHeadline={oneHeadline}
              setOneHeadline={setOneHeadline}
              oneBio={oneBio}
              setOneBio={setOneBio}
              oneExpertise={oneExpertise}
              setOneExpertise={setOneExpertise}
              oneTeachingStyle={oneTeachingStyle}
              setOneTeachingStyle={setOneTeachingStyle}
              oneRate={oneRate}
              setOneRate={setOneRate}
              oneCurrency={oneCurrency}
              setOneCurrency={setOneCurrency}
              oneMeetingLink={oneMeetingLink}
              setOneMeetingLink={setOneMeetingLink}
              onePolicies={onePolicies}
              setOnePolicies={setOnePolicies}
              onSaveProfile={saveOneOnOneProfile}
              packageTitle={packageTitle}
              setPackageTitle={setPackageTitle}
              packageDescription={packageDescription}
              setPackageDescription={setPackageDescription}
              packageMinutes={packageMinutes}
              setPackageMinutes={setPackageMinutes}
              packageCount={packageCount}
              setPackageCount={setPackageCount}
              packagePrice={packagePrice}
              setPackagePrice={setPackagePrice}
              onCreatePackage={createPaidPackage}
              onTogglePackage={(id) => updateGoal(toggleOneOnOnePackage(activeGoal, id))}
              slotLabel={slotLabel}
              setSlotLabel={setSlotLabel}
              slotMinutes={slotMinutes}
              setSlotMinutes={setSlotMinutes}
              onCreateSlot={createTeachingSlot}
              onToggleSlot={(id) => updateGoal(toggleOneOnOneSlot(activeGoal, id))}
              bookingLearner={bookingLearner}
              setBookingLearner={setBookingLearner}
              bookingGoal={bookingGoal}
              setBookingGoal={setBookingGoal}
              bookingSchedule={bookingSchedule}
              setBookingSchedule={setBookingSchedule}
              bookingMeeting={bookingMeeting}
              setBookingMeeting={setBookingMeeting}
              bookingPrep={bookingPrep}
              setBookingPrep={setBookingPrep}
              bookingHomework={bookingHomework}
              setBookingHomework={setBookingHomework}
              bookingFollowUp={bookingFollowUp}
              setBookingFollowUp={setBookingFollowUp}
              onCreateBooking={createBooking}
              onSaveBookingNotes={saveBookingNotes}
              onUpdateBookingStatus={(id, status, paymentStatus) => updateGoal(updateOneOnOneBookingStatus(activeGoal, id, status, paymentStatus))}
            />
            </Disclosure>
          )}

          {tab === 'progress' && settings.showTeacherTools && (
            <Disclosure title="Course studio">
            <StudioTab
              goal={activeGoal}
              stats={stats}
              onToggleWeek={(id) => updateGoal(toggleSyllabusWeek(activeGoal, id))}
              onScoreRubric={(id, score) => updateGoal(scoreRubricCriterion(activeGoal, id, score))}
              rubricTitle={rubricTitle}
              setRubricTitle={setRubricTitle}
              rubricDescription={rubricDescription}
              setRubricDescription={setRubricDescription}
              onCreateRubric={createRubric}
              evidenceTitle={evidenceTitle}
              setEvidenceTitle={setEvidenceTitle}
              evidenceDetail={evidenceDetail}
              setEvidenceDetail={setEvidenceDetail}
              onCreateEvidence={createEvidence}
            />
            </Disclosure>
          )}

          {tab === 'sessions' && settings.showTeacherTools && (
            <Disclosure title="Learners" meta={`${activeGoal.learners.length}`}>
            <PeopleTab
              goal={activeGoal}
              learnerName={learnerName}
              setLearnerName={setLearnerName}
              learnerTarget={learnerTarget}
              setLearnerTarget={setLearnerTarget}
              learnerNotes={learnerNotes}
              setLearnerNotes={setLearnerNotes}
              learnerLevel={learnerLevel}
              setLearnerLevel={setLearnerLevel}
              onCreateLearner={createLearner}
              onUpdateProgress={(id, progress) => updateGoal(updateLearnerProgress(activeGoal, id, progress))}
            />
            </Disclosure>
          )}

          {tab === 'today' && (
            <Disclosure title="Full plan" meta={`${stats.done}/${stats.total} done`}>
              <RoadmapTab goal={activeGoal} />
            </Disclosure>
          )}

          {tab === 'learn' && (
            <Disclosure title="Practice">
            <PracticeTab
              goal={activeGoal}
              onToggleCard={(id) => updateGoal(toggleFlashcard(activeGoal, id))}
              onAnswer={(id, selected) => updateGoal(answerQuiz(activeGoal, id, selected))}
              cardFront={cardFront}
              setCardFront={setCardFront}
              cardBack={cardBack}
              setCardBack={setCardBack}
              onCreateCard={createCard}
              codeTitle={codeTitle}
              setCodeTitle={setCodeTitle}
              codeLanguage={codeLanguage}
              setCodeLanguage={setCodeLanguage}
              codePrompt={codePrompt}
              setCodePrompt={setCodePrompt}
              codeStarter={codeStarter}
              setCodeStarter={setCodeStarter}
              codeNotes={codeNotes}
              setCodeNotes={setCodeNotes}
              onCreateCodeLab={createCodeLab}
              onToggleCodeLab={(id) => updateGoal(toggleLearningCodeLab(activeGoal, id))}
              showCodeLabs={settings.showCodeLabs}
            />
            </Disclosure>
          )}

          {tab === 'today' && (
            <Disclosure title="Reflect and coach">
            <CoachTab
              goal={activeGoal}
              prompts={prompts}
              reflection={reflection}
              setReflection={setReflection}
              onCreateReflection={createReflection}
              onChat={() => openRoute('/(tabs)/chat' as Href)}
            />
            </Disclosure>
          )}

          {tab === 'sessions' && settings.showTeacherTools && (
            <Disclosure title="Assignments and resources">
            <ClassroomTab
              goal={activeGoal}
              assignmentTitle={assignmentTitle}
              setAssignmentTitle={setAssignmentTitle}
              assignmentInstructions={assignmentInstructions}
              setAssignmentInstructions={setAssignmentInstructions}
              onCreateAssignment={createAssignment}
              onToggleAssignment={(id) => updateGoal(toggleAssignment(activeGoal, id))}
              resourceTitle={resourceTitle}
              setResourceTitle={setResourceTitle}
              resourceDetail={resourceDetail}
              setResourceDetail={setResourceDetail}
              onCreateResource={createResource}
              linkedNoteTitle={linkedNoteTitle}
              setLinkedNoteTitle={setLinkedNoteTitle}
              linkedNoteBody={linkedNoteBody}
              setLinkedNoteBody={setLinkedNoteBody}
              onCreateLinkedNote={() => { void createLinkedNote(); }}
            />
            </Disclosure>
          )}

          {tab === 'progress' && (
            <ProgressTab
              goal={activeGoal}
              stats={stats}
              onToggleMilestone={(id) => updateGoal(toggleMilestone(activeGoal, id))}
              sessionTitle={sessionTitle}
              setSessionTitle={setSessionTitle}
              sessionFocus={sessionFocus}
              setSessionFocus={setSessionFocus}
              sessionNotes={sessionNotes}
              setSessionNotes={setSessionNotes}
              sessionMinutes={sessionMinutes}
              setSessionMinutes={setSessionMinutes}
              onCreateSession={createSession}
            />
          )}

          {tab === 'settings' && (
            <SettingsTab
              goal={activeGoal}
              settings={settings}
              pathTitle={pathTitle}
              setPathTitle={setPathTitle}
              pathTarget={pathTarget}
              setPathTarget={setPathTarget}
              pathCategory={pathCategory}
              setPathCategory={setPathCategory}
              pathMode={pathMode}
              setPathMode={setPathMode}
              pathLevel={pathLevel}
              setPathLevel={setPathLevel}
              pathDailyMinutes={pathDailyMinutes}
              setPathDailyMinutes={setPathDailyMinutes}
              pathDeadline={pathDeadline}
              setPathDeadline={setPathDeadline}
              defaultCodeLanguage={codeLanguage}
              setDefaultCodeLanguage={setCodeLanguage}
              onApplyPath={applyPathSettings}
              onSaveDefaults={saveDefaults}
              onUpdateSettings={updateSettings}
            />
          )}

          <EdgeFeaturePanel
            appId="learn"
            appName="Learn"
            accent={colors.accent}
            headline={ttx("Teach, coach, and study with proof")}
            caption={ttx("Learning paths connect lessons, practice, notes, tasks, focus blocks, assignments, resources, and progress sharing.")}
            metrics={[
              { label: 'Progress', value: `${stats.percent}%` },
              { label: 'Learners', value: `${stats.learners}` },
              { label: 'Proof', value: `${stats.evidence}` },
            ]}
            prompt={`Coach me through ${activeGoal.title}. Target: ${activeGoal.targetOutcome || activeGoal.category}.`}
            shareText={`Learning ${activeGoal.title}: ${stats.percent}% complete, ${stats.quizScore}% quiz score, ${activeGoal.studyMinutes} minutes studied.`}
            publishTitle={`${activeGoal.title} learning progress`}
            publishBody={`I am working on ${activeGoal.title}. Current progress: ${stats.percent}%.`}
          />
        </>
      ) : !showSetup ? (
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 18, alignItems: 'center' }}>
          <GraduationCap color={colors.accent} size={42} weight="duotone" />
          <Text style={[font.display, { color: colors.text, fontSize: 24, marginTop: 12 }]}>{ttx("No learning path yet")}</Text>
          <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.small, textAlign: 'center', lineHeight: 19, marginTop: 6 }]}>
            {ttx("Create one path for a subject, skill, exam, class, or coaching target.")}
          </Text>
          <Pressable onPress={() => setShowSetup(true)} style={{ marginTop: 16 }}>
            <View style={{ borderRadius: radius.full, backgroundColor: colors.accent, paddingHorizontal: 18, paddingVertical: 12 }}>
              <Text style={{ color: colors.bgPure, fontWeight: '900' }}>{ttx("Create path")}</Text>
            </View>
          </Pressable>
        </GlassPanel>
      ) : null}
    </MiniAppShell>
  );
}

function SetupPanel(props: {
  title: string; setTitle: (v: string) => void;
  targetOutcome: string; setTargetOutcome: (v: string) => void;
  mode: LearningMode; setMode: (v: LearningMode) => void;
  category: string; setCategory: (v: string) => void;
  level: LearningLevel; setLevel: (v: LearningLevel) => void;
  dailyMinutes: number; setDailyMinutes: (v: number) => void;
  onCreate: () => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16, gap: 14 }} style={{ marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <IconBadge color={colors.accent} size={44} radius={15}><GraduationCap color={colors.bgPure} size={22} weight="bold" /></IconBadge>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[font.display, { color: colors.text, fontSize: 25, lineHeight: 30 }]}>{ttx("Create a learning path")}</Text>
          <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]}>{ttx("For students, teachers, tutors, and skill coaching.")}</Text>
        </View>
      </View>
      <LearnInput value={props.title} onChangeText={props.setTitle} placeholder={ttx("What do you want to learn or teach?")} strong />
      <LearnInput value={props.targetOutcome} onChangeText={props.setTargetOutcome} placeholder={ttx("Desired output, exam, class result, or skill target")} multiline />
      <Label text="Mode" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {MODES.map(item => <Chip key={item.id} label={item.label} active={props.mode === item.id} onPress={() => props.setMode(item.id)} />)}
      </View>
      <Label text="Category" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {LEARNING_CATEGORIES.map(item => <Chip key={item} label={item} active={props.category === item} onPress={() => props.setCategory(item)} />)}
      </ScrollView>
      <Label text="Level" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {LEVELS.map(item => <Chip key={item.id} label={item.label} active={props.level === item.id} onPress={() => props.setLevel(item.id)} />)}
      </View>
      <Label text="Daily time" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {MINUTES.map(item => <Chip key={item} label={`${item}m`} active={props.dailyMinutes === item} onPress={() => props.setDailyMinutes(item)} />)}
      </View>
      <Pressable onPress={props.onCreate} disabled={!props.title.trim()}>
        <View style={{ minHeight: 50, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, backgroundColor: props.title.trim() ? colors.accent : colors.surfaceHover }}>
          <Waveform color={colors.bgPure} size={18} weight="bold" />
          <Text style={{ color: colors.bgPure, fontSize: 15, fontWeight: '900' }}>{ttx("Build my path")}</Text>
        </View>
      </Pressable>
    </GlassPanel>
  );
}

function Hero({ goal, stats }: { goal: LearningGoal; stats: ReturnType<typeof learningStats> }) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16 }} style={{ marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <IconBadge color={colors.accent} size={54} radius={18}>
          {goal.mode === 'teacher' ? <ChalkboardTeacher color={colors.bgPure} size={26} weight="bold" /> : <GraduationCap color={colors.bgPure} size={ICON_SIZE.xl} weight="bold" />}
        </IconBadge>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[font.display, { color: colors.text, fontSize: fontSizes.heading, lineHeight: 33 }]} numberOfLines={1}>{goal.title}</Text>
          <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.small, lineHeight: 18, marginTop: 2 }]} numberOfLines={2}>
            {`${MODE_LABELS[goal.mode]} -> ${goal.category} -> ${goal.dailyMinutes} min/day`}
          </Text>
        </View>
        <View style={{ alignItems: 'center' }}>
          <Text style={[font.bodyBold, { color: colors.accent, fontSize: 22 }]}>{stats.percent}%</Text>
          <Text style={{ color: colors.textMuted, fontSize: 10, fontWeight: '800' }}>{ttx("done")}</Text>
        </View>
      </View>
      <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.label, lineHeight: 21, marginTop: 14 }]}>
        {goal.targetOutcome || 'Set a clear target outcome to make this roadmap sharper.'}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        <Stat label={ttx("Open steps")} value={`${stats.open}`} />
        <Stat label={ttx("Streak")} value={`${goal.streak}d`} />
        <Stat label={ttx("Studied")} value={`${goal.studyMinutes}m`} />
      </View>
    </GlassPanel>
  );
}

function TodayTab({ goal, stats, onToggleTask, onSaveNote, onAddTask, onSchedule, onPomodoro }: {
  goal: LearningGoal;
  stats: ReturnType<typeof learningStats>;
  onToggleTask: (moduleId: string, taskId: string) => void;
  onSaveNote: () => void;
  onAddTask: () => void;
  onSchedule: () => void;
  onPomodoro: () => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
        <ActionButton icon={<NotePencil color={colors.bgPure} size={ICON_SIZE.sm} weight="bold" />} label={ttx("Notes")} onPress={onSaveNote} filled />
        <ActionButton icon={<Target color={colors.accent} size={ICON_SIZE.sm} weight="bold" />} label={ttx("Task")} onPress={onAddTask} />
        <ActionButton icon={<BookOpen color={colors.accent} size={ICON_SIZE.sm} weight="bold" />} label={ttx("Plan")} onPress={onSchedule} />
        <ActionButton icon={<Timer color={colors.accent} size={ICON_SIZE.sm} weight="bold" />} label={ttx("Focus")} onPress={onPomodoro} />
      </View>
      <SectionTitle title={ttx("Today")} subtitle={stats.activeModule?.title ?? 'Next step'} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        {(stats.activeModule?.tasks ?? []).map(task => (
          <Pressable key={task.id} onPress={() => onToggleTask(stats.activeModule!.id, task.id)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 7 }}>
              {task.done ? <CheckCircle color={colors.accent} size={ICON_SIZE.lg} weight="fill" /> : <CircleDashed color={colors.textMuted} size={ICON_SIZE.lg} />}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font.bodySemibold, { color: task.done ? colors.textMuted : colors.text, fontSize: fontSizes.label, textDecorationLine: task.done ? 'line-through' : 'none' }]} numberOfLines={1}>{task.title}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 2, textTransform: 'uppercase', fontWeight: '800' }}>{task.type}</Text>
              </View>
            </View>
          </Pressable>
        ))}
      </GlassPanel>
      <LearningSystemCard goal={goal} />
    </>
  );
}

function TopicLibraryTab({ query, setQuery, onStartTopic }: {
  query: string;
  setQuery: (v: string) => void;
  onStartTopic: (topic: CuratedLearningTopic) => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  const q = query.trim().toLowerCase();
  const topics = CURATED_LEARNING_TOPICS.filter(topic => !q || [
    topic.title,
    topic.category,
    topic.summary,
    topic.whyNow,
    topic.project,
    ...topic.tags,
    ...topic.materials.map(item => `${item.title} ${item.provider}`),
  ].some(value => value.toLowerCase().includes(q)));
  return (
    <>
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16, gap: 10 }} style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge color={colors.accent} size={44} radius={15}><Waveform color={colors.bgPure} size={21} weight="bold" /></IconBadge>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[font.display, { color: colors.text, fontSize: 25, lineHeight: 30 }]}>{ttx("Learning library")}</Text>
            <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 2 }]}>
              {ttx("30 high-demand topics curated with free online material, EchoX proof projects, notes, practice, and code-alongs where useful.")}
            </Text>
          </View>
        </View>
        <LearnInput value={query} onChangeText={setQuery} placeholder={ttx("Search AI, cybersecurity, finance, language...")} />
      </GlassPanel>

      <View style={{ gap: 10, marginBottom: 16 }}>
        {topics.map(topic => (
          <GlassPanel key={topic.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 11 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ width: 40, height: 40, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.accent}22` }}>
                <GraduationCap color={colors.accent} size={ICON_SIZE.md} weight="bold" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font.bodyBold, { color: colors.text, fontSize: 15, lineHeight: 20 }]}>{topic.title}</Text>
                <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 3 }]}>{topic.summary}</Text>
              </View>
            </View>
            <Text style={[font.bodySemibold, { color: colors.textSecondary, fontSize: fontSizes.meta, lineHeight: 18 }]}>
              {topic.whyNow}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
              {[topic.category, `${topic.dailyMinutes}m/day`, `${topic.materials.length} free links`, ...topic.tags.slice(0, 2)].map(label => (
                <View key={label} style={{ borderRadius: radius.full, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
                  <Text style={{ color: colors.textSecondary, fontSize: fontSizes.caption, fontWeight: '800' }}>{label}</Text>
                </View>
              ))}
            </View>
            <View style={{ borderRadius: radius.card, backgroundColor: colors.surfaceHover, padding: 11 }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '900', textTransform: 'uppercase' }}>{ttx("EchoX proof project")}</Text>
              <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 3 }]}>{topic.project}</Text>
            </View>
            <Pressable onPress={() => onStartTopic(topic)}>
              <View style={{ minHeight: 42, borderRadius: radius.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: colors.bgPure, fontSize: fontSizes.small, fontWeight: '900' }}>{ttx("Start curated path")}</Text>
              </View>
            </Pressable>
          </GlassPanel>
        ))}
      </View>
    </>
  );
}

function OneOnOneTab(props: {
  goal: LearningGoal;
  stats: ReturnType<typeof learningStats>;
  oneHeadline: string; setOneHeadline: (v: string) => void;
  oneBio: string; setOneBio: (v: string) => void;
  oneExpertise: string; setOneExpertise: (v: string) => void;
  oneTeachingStyle: string; setOneTeachingStyle: (v: string) => void;
  oneRate: string; setOneRate: (v: string) => void;
  oneCurrency: CurrencyCode; setOneCurrency: (v: CurrencyCode) => void;
  oneMeetingLink: string; setOneMeetingLink: (v: string) => void;
  onePolicies: string; setOnePolicies: (v: string) => void;
  onSaveProfile: () => void;
  packageTitle: string; setPackageTitle: (v: string) => void;
  packageDescription: string; setPackageDescription: (v: string) => void;
  packageMinutes: string; setPackageMinutes: (v: string) => void;
  packageCount: string; setPackageCount: (v: string) => void;
  packagePrice: string; setPackagePrice: (v: string) => void;
  onCreatePackage: () => void;
  onTogglePackage: (id: string) => void;
  slotLabel: string; setSlotLabel: (v: string) => void;
  slotMinutes: string; setSlotMinutes: (v: string) => void;
  onCreateSlot: () => void;
  onToggleSlot: (id: string) => void;
  bookingLearner: string; setBookingLearner: (v: string) => void;
  bookingGoal: string; setBookingGoal: (v: string) => void;
  bookingSchedule: string; setBookingSchedule: (v: string) => void;
  bookingMeeting: string; setBookingMeeting: (v: string) => void;
  bookingPrep: string; setBookingPrep: (v: string) => void;
  bookingHomework: string; setBookingHomework: (v: string) => void;
  bookingFollowUp: string; setBookingFollowUp: (v: string) => void;
  onCreateBooking: (packageId?: string) => void;
  onSaveBookingNotes: (bookingId: string) => void;
  onUpdateBookingStatus: (id: string, status: 'requested' | 'accepted' | 'scheduled' | 'completed' | 'cancelled', paymentStatus?: 'unpaid' | 'pending' | 'paid' | 'refunded') => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  const activePackages = props.goal.oneOnOnePackages.filter(item => item.active);
  const currencyRevenue = props.goal.oneOnOneBookings
    .filter(item => item.paymentStatus === 'paid' && item.currency === props.goal.oneOnOneProfile.baseCurrency)
    .reduce((sum, item) => sum + item.price, 0);
  return (
    <>
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16, gap: 12 }} style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <IconBadge color={colors.warning} size={48} radius={radius.card}><ChalkboardTeacher color={colors.bgPure} size={ICON_SIZE.lg} weight="bold" /></IconBadge>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[font.display, { color: colors.text, fontSize: 25, lineHeight: 30 }]}>{ttx("Paid 1:1 mastery")}</Text>
            <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 2 }]}>
              {ttx("Sell personal teaching, coaching, diagnostics, code-alongs, homework review, and follow-up from this path.")}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Stat label={ttx("Bookings")} value={`${props.stats.oneOnOneBookings}`} />
          <Stat label={ttx("Pending")} value={`${props.stats.oneOnOnePending}`} />
          <Stat label={ttx("Paid")} value={`${props.stats.oneOnOnePaid}`} />
          <Stat label={ttx("Revenue")} value={formatPrice(currencyRevenue, props.goal.oneOnOneProfile.baseCurrency)} />
        </View>
      </GlassPanel>

      <SectionTitle title={ttx("Teacher offer")} subtitle={ttx("Offer")} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        <LearnInput value={props.oneHeadline} onChangeText={props.setOneHeadline} placeholder={ttx("Offer headline")} strong />
        <LearnInput value={props.oneBio} onChangeText={props.setOneBio} placeholder={ttx("What you help learners achieve")} multiline />
        <LearnInput value={props.oneExpertise} onChangeText={props.setOneExpertise} placeholder={ttx("Expertise tags, comma separated")} />
        <LearnInput value={props.oneTeachingStyle} onChangeText={props.setOneTeachingStyle} placeholder={ttx("Teaching style, method, or promise")} multiline />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ width: 96 }}><LearnInput value={props.oneRate} onChangeText={props.setOneRate} placeholder={ttx("Rate")} /></View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, flexGrow: 1 }}>
            {CURRENCIES.slice(0, 12).map(item => (
              <Chip key={item.code} label={`${item.symbol} ${item.code}`} active={props.oneCurrency === item.code} onPress={() => props.setOneCurrency(item.code)} />
            ))}
          </ScrollView>
        </View>
        <LearnInput value={props.oneMeetingLink} onChangeText={props.setOneMeetingLink} placeholder={ttx("Default meeting link or location")} />
        <LearnInput value={props.onePolicies} onChangeText={props.setOnePolicies} placeholder={ttx("Payment, refund, reschedule, and homework policy")} multiline />
        <InlineButton label={ttx("Save 1:1 offer")} onPress={props.onSaveProfile} />
      </GlassPanel>

      <SectionTitle title={ttx("Paid packages")} subtitle={`${activePackages.length} active`} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.oneOnOnePackages.map(item => (
          <Pressable key={item.id} onPress={() => props.onTogglePackage(item.id)}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 38, height: 38, borderRadius: radius.card, backgroundColor: item.active ? colors.accentMuted : colors.surfaceHover, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: item.active ? colors.warning : colors.textMuted, fontWeight: '900' }}>{item.sessionCount}x</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{item.title}</Text>
                  <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]}>{item.minutes}{ttx("m each ·")} {item.active ? 'Active' : 'Paused'}</Text>
                </View>
                <Text style={[font.bodyBold, { color: colors.warning, fontSize: fontSizes.body }]}>{formatPrice(item.price, item.currency)}</Text>
              </View>
              <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.meta, lineHeight: 18 }]}>{item.description}</Text>
            </GlassPanel>
          </Pressable>
        ))}
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
          <LearnInput value={props.packageTitle} onChangeText={props.setPackageTitle} placeholder={ttx("Package title")} />
          <LearnInput value={props.packageDescription} onChangeText={props.setPackageDescription} placeholder={ttx("What is included?")} multiline />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><LearnInput value={props.packageMinutes} onChangeText={props.setPackageMinutes} placeholder={ttx("Minutes")} /></View>
            <View style={{ flex: 1 }}><LearnInput value={props.packageCount} onChangeText={props.setPackageCount} placeholder={ttx("Sessions")} /></View>
            <View style={{ flex: 1 }}><LearnInput value={props.packagePrice} onChangeText={props.setPackagePrice} placeholder={ttx("Price")} /></View>
          </View>
          <InlineButton label={ttx("Add paid package")} onPress={props.onCreatePackage} />
        </GlassPanel>
      </View>

      <SectionTitle title={ttx("Availability")} subtitle={`${props.goal.oneOnOneSlots.filter(item => item.available).length} open slots`} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.oneOnOneSlots.map(slot => (
          <Pressable key={slot.id} onPress={() => props.onToggleSlot(slot.id)}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {slot.available ? <CheckCircle color={colors.success} size={21} weight="fill" /> : <CircleDashed color={colors.textMuted} size={21} />}
                <Text style={[font.bodyBold, { color: colors.text, flex: 1, fontSize: fontSizes.small }]}>{slot.label}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta, fontWeight: '800' }}>{slot.durationMinutes}m</Text>
              </View>
            </GlassPanel>
          </Pressable>
        ))}
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
          <LearnInput value={props.slotLabel} onChangeText={props.setSlotLabel} placeholder={ttx("e.g. Tue/Thu 7 PM IST or Saturday mornings")} />
          <LearnInput value={props.slotMinutes} onChangeText={props.setSlotMinutes} placeholder={ttx("Default minutes")} />
          <InlineButton label={ttx("Add availability")} onPress={props.onCreateSlot} />
        </GlassPanel>
      </View>

      <SectionTitle title={ttx("Learner booking")} subtitle={ttx("Book")} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        <LearnInput value={props.bookingLearner} onChangeText={props.setBookingLearner} placeholder={ttx("Learner name")} />
        <LearnInput value={props.bookingGoal} onChangeText={props.setBookingGoal} placeholder={ttx("What they want to master")} multiline />
        <LearnInput value={props.bookingSchedule} onChangeText={props.setBookingSchedule} placeholder={ttx("Proposed date/time")} />
        <LearnInput value={props.bookingMeeting} onChangeText={props.setBookingMeeting} placeholder={ttx("Meeting link or location override")} />
        <View style={{ gap: 8 }}>
          {activePackages.length ? activePackages.map(item => (
            <Pressable key={item.id} onPress={() => props.onCreateBooking(item.id)}>
              <View style={{ minHeight: 42, borderRadius: radius.card, backgroundColor: colors.warning, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: colors.bgPure, fontSize: fontSizes.small, fontWeight: '900' }}>{ttx("Request")} {item.title} · {formatPrice(item.price, item.currency)}</Text>
              </View>
            </Pressable>
          )) : <InlineButton label={ttx("Request session")} onPress={() => props.onCreateBooking()} />}
        </View>
      </GlassPanel>

      <SectionTitle title={ttx("Booking pipeline")} subtitle={ttx("Pipeline")} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.oneOnOneBookings.length === 0 ? (
          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16 }}>
            <Text style={[font.bodyBold, { color: colors.text, fontSize: 15 }]}>{ttx("No 1:1 bookings yet")}</Text>
            <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 5 }]}>
              {ttx("Add packages and availability, then create learner requests from this path.")}
            </Text>
          </GlassPanel>
        ) : props.goal.oneOnOneBookings.map(booking => (
          <GlassPanel key={booking.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <View style={{ width: 42, height: 42, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accentMuted }}>
                <Text style={{ color: colors.warning, fontWeight: '900' }}>{booking.learnerName.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{booking.learnerName}</Text>
                <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={1}>{booking.packageTitle} · {formatPrice(booking.price, booking.currency)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: booking.paymentStatus === 'paid' ? colors.success : colors.warning, fontSize: fontSizes.caption, fontWeight: '900', textTransform: 'uppercase' }}>{booking.paymentStatus}</Text>
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '800', textTransform: 'uppercase', marginTop: 2 }}>{booking.status}</Text>
              </View>
            </View>
            <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.meta, lineHeight: 18 }]}>{booking.learnerGoal}</Text>
            {booking.scheduledFor || booking.meetingLink ? (
              <Text style={[font.bodySemibold, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>
                {[booking.scheduledFor, booking.meetingLink].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
            {booking.prepNote ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>{ttx("Prep:")} {booking.prepNote}</Text> : null}
            {booking.homework ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>{ttx("Homework:")} {booking.homework}</Text> : null}
            {booking.followUp ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>{ttx("Follow-up:")} {booking.followUp}</Text> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <SmallAction label={ttx("Accept")} onPress={() => props.onUpdateBookingStatus(booking.id, 'accepted', 'pending')} />
              <SmallAction label={ttx("Paid")} onPress={() => props.onUpdateBookingStatus(booking.id, 'scheduled', 'paid')} />
              <SmallAction label={ttx("Done")} onPress={() => props.onUpdateBookingStatus(booking.id, 'completed', 'paid')} />
              <SmallAction label={ttx("Cancel")} danger onPress={() => props.onUpdateBookingStatus(booking.id, 'cancelled', booking.paymentStatus)} />
            </View>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 12, gap: 8 }}>
              <LearnInput value={props.bookingPrep} onChangeText={props.setBookingPrep} placeholder={ttx("Prep note for this session")} multiline />
              <LearnInput value={props.bookingHomework} onChangeText={props.setBookingHomework} placeholder={ttx("Homework / practice assigned")} multiline />
              <LearnInput value={props.bookingFollowUp} onChangeText={props.setBookingFollowUp} placeholder={ttx("Follow-up message or next package pitch")} multiline />
              <InlineButton label={ttx("Save to this booking")} onPress={() => props.onSaveBookingNotes(booking.id)} />
            </GlassPanel>
          </GlassPanel>
        ))}
      </View>
    </>
  );
}

function StudioTab(props: {
  goal: LearningGoal;
  stats: ReturnType<typeof learningStats>;
  onToggleWeek: (id: string) => void;
  onScoreRubric: (id: string, score: number) => void;
  rubricTitle: string;
  setRubricTitle: (v: string) => void;
  rubricDescription: string;
  setRubricDescription: (v: string) => void;
  onCreateRubric: () => void;
  evidenceTitle: string;
  setEvidenceTitle: (v: string) => void;
  evidenceDetail: string;
  setEvidenceDetail: (v: string) => void;
  onCreateEvidence: () => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        <Stat label={ttx("Syllabus")} value={`${props.stats.syllabusDone}/${props.goal.syllabus.length}`} />
        <Stat label={ttx("Rubric")} value={`${props.stats.rubricPercent}%`} />
        <Stat label={ttx("Evidence")} value={`${props.stats.evidence}`} />
      </View>

      <SectionTitle title={ttx("Course studio")} subtitle={ttx("Syllabus")} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.syllabus.map(week => (
          <Pressable key={week.id} onPress={() => props.onToggleWeek(week.id)}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14 }}>
              <View style={{ flexDirection: 'row', gap: 11 }}>
                {week.done ? <CheckCircle color={colors.accent} size={ICON_SIZE.lg} weight="fill" /> : <CircleDashed color={colors.textMuted} size={ICON_SIZE.lg} />}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{week.title}</Text>
                  <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 4 }]}>{week.objective}</Text>
                  <Text style={[font.bodySemibold, { color: colors.accent, fontSize: fontSizes.caption, lineHeight: 16, marginTop: 7 }]}>{week.deliverable}</Text>
                </View>
              </View>
            </GlassPanel>
          </Pressable>
        ))}
      </View>

      <SectionTitle title={ttx("Rubric")} subtitle={`${props.stats.rubricScore}/${props.stats.rubricMax} scored`} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.rubric.map(item => (
          <GlassPanel key={item.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
            <View>
              <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{item.title}</Text>
              <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 3 }]}>{item.description}</Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 7 }}>
              {Array.from({ length: item.maxScore + 1 }).map((_, score) => (
                <Pressable key={score} onPress={() => props.onScoreRubric(item.id, score)} style={{ flex: 1 }}>
                  <View style={{ minHeight: 34, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: item.score === score ? colors.accent : colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: item.score === score ? colors.accent : colors.border }}>
                    <Text style={{ color: item.score === score ? colors.bgPure : colors.textSecondary, fontWeight: '900', fontSize: fontSizes.meta }}>{score}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </GlassPanel>
        ))}
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
          <LearnInput value={props.rubricTitle} onChangeText={props.setRubricTitle} placeholder={ttx("New rubric criterion")} />
          <LearnInput value={props.rubricDescription} onChangeText={props.setRubricDescription} placeholder={ttx("What does good work look like?")} multiline />
          <InlineButton label={ttx("Add criterion")} onPress={props.onCreateRubric} />
        </GlassPanel>
      </View>

      <SectionTitle title={ttx("Evidence locker")} subtitle={ttx("Proof")} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 12 }}>
        <LearnInput value={props.evidenceTitle} onChangeText={props.setEvidenceTitle} placeholder={ttx("Evidence title")} />
        <LearnInput value={props.evidenceDetail} onChangeText={props.setEvidenceDetail} placeholder={ttx("Paste link, describe submission, or write proof")} multiline />
        <InlineButton label={ttx("Save evidence")} onPress={props.onCreateEvidence} />
      </GlassPanel>
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.evidence.map(item => (
          <GlassPanel key={item.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <LinkSimple color={colors.accent} size={ICON_SIZE.sm} weight="bold" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.small }]}>{item.title}</Text>
                <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={2}>{item.detail || item.kind}</Text>
              </View>
            </View>
          </GlassPanel>
        ))}
      </View>
    </>
  );
}

function PeopleTab(props: {
  goal: LearningGoal;
  learnerName: string;
  setLearnerName: (v: string) => void;
  learnerTarget: string;
  setLearnerTarget: (v: string) => void;
  learnerNotes: string;
  setLearnerNotes: (v: string) => void;
  learnerLevel: LearningLevel;
  setLearnerLevel: (v: LearningLevel) => void;
  onCreateLearner: () => void;
  onUpdateProgress: (id: string, progress: number) => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  const average = props.goal.learners.length
    ? Math.round(props.goal.learners.reduce((sum, learner) => sum + learner.progress, 0) / props.goal.learners.length)
    : 0;
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        <Stat label={ttx("Learners")} value={`${props.goal.learners.length}`} />
        <Stat label={ttx("Average")} value={`${average}%`} />
        <Stat label={ttx("Mode")} value={MODE_LABELS[props.goal.mode]} />
      </View>

      <SectionTitle title={ttx("Learner roster")} subtitle={ttx("People")} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        <LearnInput value={props.learnerName} onChangeText={props.setLearnerName} placeholder={ttx("Name")} />
        <LearnInput value={props.learnerTarget} onChangeText={props.setLearnerTarget} placeholder={ttx("Personal target or class outcome")} />
        <LearnInput value={props.learnerNotes} onChangeText={props.setLearnerNotes} placeholder={ttx("Context, constraints, learning style, notes")} multiline />
        <Label text="Level" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {LEVELS.map(item => <Chip key={item.id} label={item.label} active={props.learnerLevel === item.id} onPress={() => props.setLearnerLevel(item.id)} />)}
        </View>
        <InlineButton label={ttx("Add learner")} onPress={props.onCreateLearner} />
      </GlassPanel>

      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.learners.length === 0 ? (
          <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16 }}>
            <Text style={[font.bodyBold, { color: colors.text, fontSize: 15 }]}>{ttx("No learners yet")}</Text>
            <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.small, lineHeight: 19, marginTop: 5 }]}>
              {ttx("Add yourself, a student, a coaching client, or a group member to track progress separately.")}
            </Text>
          </GlassPanel>
        ) : props.goal.learners.map(learner => (
          <GlassPanel key={learner.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 42, height: 42, borderRadius: radius.card, alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.accent}22` }}>
                <Text style={{ color: colors.accent, fontWeight: '900', fontSize: fontSizes.body }}>{learner.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font.bodyBold, { color: colors.text, fontSize: 15 }]} numberOfLines={1}>{learner.name}</Text>
                <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={1}>{learner.target}</Text>
              </View>
              <Text style={[font.bodyBold, { color: colors.accent, fontSize: 18 }]}>{learner.progress}%</Text>
            </View>
            <View style={{ height: 8, borderRadius: radius.full, backgroundColor: colors.surfaceHover, overflow: 'hidden' }}>
              <View style={{ width: `${learner.progress}%`, height: '100%', backgroundColor: colors.accent }} />
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {[25, 50, 75, 100].map(score => (
                <Pressable key={score} onPress={() => props.onUpdateProgress(learner.id, score)} style={{ flex: 1 }}>
                  <View style={{ minHeight: 34, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: learner.progress === score ? colors.accent : colors.surfaceHover, borderWidth: StyleSheet.hairlineWidth, borderColor: learner.progress === score ? colors.accent : colors.border }}>
                    <Text style={{ color: learner.progress === score ? colors.bgPure : colors.textSecondary, fontSize: fontSizes.caption, fontWeight: '900' }}>{score}%</Text>
                  </View>
                </Pressable>
              ))}
            </View>
            {learner.notes ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>{learner.notes}</Text> : null}
          </GlassPanel>
        ))}
      </View>
    </>
  );
}

function RoadmapTab({ goal }: { goal: LearningGoal }) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <View style={{ gap: 10, marginBottom: 16 }}>
      {goal.modules.map((module, index) => {
        const complete = module.status === 'completed';
        const active = module.status === 'active';
        return (
          <GlassPanel key={module.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 14 }}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ width: 34, height: 34, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: complete ? colors.accent : active ? `${colors.accent}22` : colors.surfaceHover }}>
                <Text style={{ color: complete ? colors.bgPure : active ? colors.accent : colors.textMuted, fontWeight: '900' }}>{index + 1}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font.bodyBold, { color: colors.text, fontSize: 15 }]}>{module.title}</Text>
                <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 3 }]}>{module.description}</Text>
                <Text style={{ color: active ? colors.accent : colors.textMuted, fontSize: fontSizes.caption, fontWeight: '900', marginTop: 8, textTransform: 'uppercase' }}>
                  {complete ? 'Completed' : active ? 'Active now' : 'Locked'}
                </Text>
              </View>
            </View>
          </GlassPanel>
        );
      })}
    </View>
  );
}

function PracticeTab(props: {
  goal: LearningGoal;
  onToggleCard: (id: string) => void;
  onAnswer: (id: string, selected: string) => void;
  cardFront: string; setCardFront: (v: string) => void;
  cardBack: string; setCardBack: (v: string) => void;
  onCreateCard: () => void;
  codeTitle: string; setCodeTitle: (v: string) => void;
  codeLanguage: string; setCodeLanguage: (v: string) => void;
  codePrompt: string; setCodePrompt: (v: string) => void;
  codeStarter: string; setCodeStarter: (v: string) => void;
  codeNotes: string; setCodeNotes: (v: string) => void;
  onCreateCodeLab: () => void;
  onToggleCodeLab: (id: string) => void;
  showCodeLabs: boolean;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <>
      <SectionTitle title={ttx("Flashcards")} subtitle={`${props.goal.flashcards.filter(card => card.mastered).length}/${props.goal.flashcards.length} mastered`} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.flashcards.map(card => (
          <Pressable key={card.id} onPress={() => props.onToggleCard(card.id)}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14 }}>
              <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{card.front}</Text>
              <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 19, marginTop: 6 }]}>{card.back}</Text>
              <Text style={{ color: card.mastered ? colors.accent : colors.textMuted, fontSize: fontSizes.caption, fontWeight: '900', marginTop: 9 }}>
                {card.mastered ? 'MASTERED' : 'TAP TO MARK MASTERED'}
              </Text>
            </GlassPanel>
          </Pressable>
        ))}
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
          <LearnInput value={props.cardFront} onChangeText={props.setCardFront} placeholder={ttx("New flashcard front")} />
          <LearnInput value={props.cardBack} onChangeText={props.setCardBack} placeholder={ttx("Back / answer")} multiline />
          <InlineButton label={ttx("Add flashcard")} onPress={props.onCreateCard} />
        </GlassPanel>
      </View>

      <SectionTitle title={ttx("Quiz")} subtitle={ttx("Adaptive check")} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.quiz.map(question => (
          <GlassPanel key={question.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 9 }}>
            <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label, lineHeight: 20 }]}>{question.question}</Text>
            {question.options.map(option => {
              const selected = question.selected === option;
              return (
                <Pressable key={option} onPress={() => props.onAnswer(question.id, option)}>
                  <View style={{ borderRadius: radius.md, padding: 10, backgroundColor: selected ? (question.correct ? `${colors.accent}2A` : colors.dangerMuted) : colors.surfaceHover }}>
                    <Text style={[font.bodySemibold, { color: selected ? (question.correct ? colors.accent : colors.danger) : colors.textSecondary, fontSize: fontSizes.meta }]}>{option}</Text>
                  </View>
                </Pressable>
              );
            })}
            {question.selected ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>{question.explanation}</Text> : null}
          </GlassPanel>
        ))}
      </View>

      {props.showCodeLabs ? (
        <>
          <SectionTitle title={ttx("Code-along")} subtitle={`${props.goal.codeLabs.filter(item => item.done).length}/${props.goal.codeLabs.length} complete`} />
          <View style={{ gap: 10, marginBottom: 16 }}>
            {props.goal.codeLabs.length === 0 ? (
              <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14 }}>
                <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{ttx("No code labs yet")}</Text>
                <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 4 }]}>
                  {ttx("Add one for coding, app building, data work, formulas, or any step-by-step practice.")}
                </Text>
              </GlassPanel>
            ) : props.goal.codeLabs.map(item => (
              <Pressable key={item.id} onPress={() => props.onToggleCodeLab(item.id)}>
                <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 9 }}>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    {item.done ? <CheckCircle color={colors.accent} size={22} weight="fill" /> : <ClipboardText color={colors.textMuted} size={22} />}
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{item.title}</Text>
                      <Text style={[font.bodySemibold, { color: colors.accent, fontSize: fontSizes.caption, marginTop: 2 }]}>{item.language}</Text>
                    </View>
                  </View>
                  <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.meta, lineHeight: 18 }]}>{item.prompt}</Text>
                  <View style={{ borderRadius: radius.card, backgroundColor: colors.inputBg, padding: 12 }}>
                    <Text style={{ color: colors.text, fontSize: fontSizes.meta, lineHeight: 18, fontFamily: 'monospace' }} numberOfLines={6}>{item.starterCode}</Text>
                  </View>
                  {item.notes ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>{item.notes}</Text> : null}
                </GlassPanel>
              </Pressable>
            ))}
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
              <LearnInput value={props.codeTitle} onChangeText={props.setCodeTitle} placeholder={ttx("Code-along title")} />
              <LearnInput value={props.codeLanguage} onChangeText={props.setCodeLanguage} placeholder={ttx("Language or tool")} />
              <LearnInput value={props.codePrompt} onChangeText={props.setCodePrompt} placeholder={ttx("What should the learner build or change?")} multiline />
              <LearnInput value={props.codeStarter} onChangeText={props.setCodeStarter} placeholder={ttx("Starter code, formula, or steps")} multiline />
              <LearnInput value={props.codeNotes} onChangeText={props.setCodeNotes} placeholder={ttx("Hints, gotchas, solution notes")} multiline />
              <InlineButton label={ttx("Add code lab")} onPress={props.onCreateCodeLab} />
            </GlassPanel>
          </View>
        </>
      ) : null}
    </>
  );
}

function CoachTab({ goal, prompts, reflection, setReflection, onCreateReflection, onChat }: {
  goal: LearningGoal;
  prompts: string[];
  reflection: string;
  setReflection: (v: string) => void;
  onCreateReflection: () => void;
  onChat: () => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <>
      <SectionTitle title={ttx("Coach prompts")} subtitle={ttx("Coach")} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {prompts.map(prompt => (
          <Pressable key={prompt} onPress={onChat}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 13 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Question color={colors.accent} size={18} weight="bold" />
                <Text style={[font.bodySemibold, { color: colors.textSecondary, flex: 1, fontSize: fontSizes.small, lineHeight: 18 }]}>{prompt}</Text>
                <Play color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
              </View>
            </GlassPanel>
          </Pressable>
        ))}
      </View>
      <SectionTitle title={ttx("Reflection log")} subtitle={`${goal.reflections.length} entries`} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        <LearnInput value={reflection} onChangeText={setReflection} placeholder={ttx("What did you understand, miss, or improve today?")} multiline />
        <InlineButton label={ttx("Save reflection")} onPress={onCreateReflection} />
      </GlassPanel>
      <View style={{ gap: 10, marginBottom: 16 }}>
        {goal.reflections.map(item => (
          <GlassPanel key={item.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 12 }}>
            <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 19 }]}>{item.text}</Text>
          </GlassPanel>
        ))}
      </View>
    </>
  );
}

function ClassroomTab(props: {
  goal: LearningGoal;
  assignmentTitle: string; setAssignmentTitle: (v: string) => void;
  assignmentInstructions: string; setAssignmentInstructions: (v: string) => void;
  onCreateAssignment: () => void;
  onToggleAssignment: (id: string) => void;
  resourceTitle: string; setResourceTitle: (v: string) => void;
  resourceDetail: string; setResourceDetail: (v: string) => void;
  onCreateResource: () => void;
  linkedNoteTitle: string; setLinkedNoteTitle: (v: string) => void;
  linkedNoteBody: string; setLinkedNoteBody: (v: string) => void;
  onCreateLinkedNote: () => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <>
      <SectionTitle title={ttx("Assignments")} subtitle={`${props.goal.assignments.filter(item => !item.done).length} open`} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.assignments.map(item => (
          <Pressable key={item.id} onPress={() => props.onToggleAssignment(item.id)}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14 }}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {item.done ? <CheckCircle color={colors.accent} size={22} weight="fill" /> : <ClipboardText color={colors.textMuted} size={22} />}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{item.title}</Text>
                  <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 4 }]}>{item.instructions}</Text>
                </View>
              </View>
            </GlassPanel>
          </Pressable>
        ))}
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }}>
          <LearnInput value={props.assignmentTitle} onChangeText={props.setAssignmentTitle} placeholder={ttx("Assignment title")} />
          <LearnInput value={props.assignmentInstructions} onChangeText={props.setAssignmentInstructions} placeholder={ttx("Instructions or rubric")} multiline />
          <InlineButton label={ttx("Create assignment")} onPress={props.onCreateAssignment} />
        </GlassPanel>
      </View>

      <SectionTitle title={ttx("Resources")} subtitle={`${props.goal.resources.length} saved`} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 12 }}>
        <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{ttx("Learning note")}</Text>
        <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18 }]}>
          {ttx("Write notes while learning and save them into the Notes app while keeping them linked here as a resource.")}
        </Text>
        <LearnInput value={props.linkedNoteTitle} onChangeText={props.setLinkedNoteTitle} placeholder={ttx("Note title")} />
        <LearnInput value={props.linkedNoteBody} onChangeText={props.setLinkedNoteBody} placeholder={ttx("Concepts, mistakes, examples, summary, next action")} multiline />
        <InlineButton label={ttx("Save linked note")} onPress={props.onCreateLinkedNote} />
      </GlassPanel>
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 12 }}>
        <LearnInput value={props.resourceTitle} onChangeText={props.setResourceTitle} placeholder={ttx("Resource title")} />
        <LearnInput value={props.resourceDetail} onChangeText={props.setResourceDetail} placeholder={ttx("Link, note, book, video, or file detail")} />
        <InlineButton label={ttx("Save resource")} onPress={props.onCreateResource} />
      </GlassPanel>
      <View style={{ gap: 10, marginBottom: 16 }}>
        {props.goal.resources.map(item => (
          <GlassPanel key={item.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <LinkSimple color={colors.accent} size={ICON_SIZE.sm} weight="bold" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.small }]}>{item.title}</Text>
                {item.detail ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={2}>{item.detail}</Text> : null}
              </View>
            </View>
          </GlassPanel>
        ))}
      </View>
    </>
  );
}

function ProgressTab({ goal, stats, onToggleMilestone, sessionTitle, setSessionTitle, sessionFocus, setSessionFocus, sessionNotes, setSessionNotes, sessionMinutes, setSessionMinutes, onCreateSession }: {
  goal: LearningGoal;
  stats: ReturnType<typeof learningStats>;
  onToggleMilestone: (id: string) => void;
  sessionTitle: string;
  setSessionTitle: (v: string) => void;
  sessionFocus: string;
  setSessionFocus: (v: string) => void;
  sessionNotes: string;
  setSessionNotes: (v: string) => void;
  sessionMinutes: string;
  setSessionMinutes: (v: string) => void;
  onCreateSession: () => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        <Stat label={ttx("Roadmap")} value={`${stats.percent}%`} />
        <Stat label={ttx("Quiz")} value={`${stats.quizScore}%`} />
        <Stat label={ttx("Cards")} value={`${stats.masteredCards}/${goal.flashcards.length}`} />
        <Stat label={ttx("Milestones")} value={`${stats.milestoneDone}/${goal.milestones.length}`} />
      </View>

      <SectionTitle title={ttx("Milestone proof")} subtitle={ttx("Outcomes")} />
      <View style={{ gap: 10, marginBottom: 16 }}>
        {goal.milestones.map(milestone => (
          <Pressable key={milestone.id} onPress={() => onToggleMilestone(milestone.id)}>
            <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14 }}>
              <View style={{ flexDirection: 'row', gap: 11 }}>
                {milestone.done ? <CheckCircle color={colors.accent} size={ICON_SIZE.lg} weight="fill" /> : <CircleDashed color={colors.textMuted} size={ICON_SIZE.lg} />}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{milestone.title}</Text>
                  <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 4 }]}>{milestone.proof}</Text>
                </View>
              </View>
            </GlassPanel>
          </Pressable>
        ))}
      </View>

      <SectionTitle title={ttx("Session log")} subtitle={`${stats.sessions} sessions · ${goal.studyMinutes} minutes`} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <LearnInput value={sessionTitle} onChangeText={setSessionTitle} placeholder={ttx("Session title")} />
          </View>
          <View style={{ width: 82 }}>
            <LearnInput value={sessionMinutes} onChangeText={setSessionMinutes} placeholder={ttx("Min")} />
          </View>
        </View>
        <LearnInput value={sessionFocus} onChangeText={setSessionFocus} placeholder={ttx("Focus area or learner objective")} />
        <LearnInput value={sessionNotes} onChangeText={setSessionNotes} placeholder={ttx("What changed, clicked, or needs review?")} multiline />
        <InlineButton label={ttx("Log session")} onPress={onCreateSession} />
      </GlassPanel>

      {goal.sessions.length > 0 ? (
        <View style={{ gap: 10, marginBottom: 16 }}>
          {goal.sessions.slice(0, 5).map(session => (
            <GlassPanel key={session.id} variant="light" borderRadius={radius.card} contentStyle={{ padding: 13 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Timer color={colors.accent} size={18} weight="bold" />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.small }]} numberOfLines={1}>{session.title}</Text>
                  <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={2}>
                    {`${session.minutes}m -> ${session.focus}${session.notes ? ` -> ${session.notes}` : ''}`}
                  </Text>
                </View>
              </View>
            </GlassPanel>
          ))}
        </View>
      ) : null}

      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 15, gap: 10 }} style={{ marginBottom: 16 }}>
        <Text style={[font.bodyBold, { color: colors.text, fontSize: 15 }]}>{ttx("Weak topics")}</Text>
        {(goal.weakTopics.length ? goal.weakTopics : ['No weak topic captured yet']).map(topic => (
          <Text key={topic} style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 20 }]}>- {topic}</Text>
        ))}
      </GlassPanel>
      <LearningSystemCard goal={goal} />
    </>
  );
}

function SettingsTab(props: {
  goal: LearningGoal;
  settings: LearningSettings;
  pathTitle: string; setPathTitle: (v: string) => void;
  pathTarget: string; setPathTarget: (v: string) => void;
  pathCategory: string; setPathCategory: (v: string) => void;
  pathMode: LearningMode; setPathMode: (v: LearningMode) => void;
  pathLevel: LearningLevel; setPathLevel: (v: LearningLevel) => void;
  pathDailyMinutes: string; setPathDailyMinutes: (v: string) => void;
  pathDeadline: string; setPathDeadline: (v: string) => void;
  defaultCodeLanguage: string; setDefaultCodeLanguage: (v: string) => void;
  onApplyPath: () => void;
  onSaveDefaults: () => void;
  onUpdateSettings: (settings: LearningSettings) => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <>
      <SectionTitle title={ttx("Path settings")} subtitle={props.goal.title} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        <LearnInput value={props.pathTitle} onChangeText={props.setPathTitle} placeholder={ttx("Path title")} strong />
        <LearnInput value={props.pathTarget} onChangeText={props.setPathTarget} placeholder={ttx("Outcome or target")} multiline />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <LearnInput value={props.pathDailyMinutes} onChangeText={props.setPathDailyMinutes} placeholder={ttx("Daily minutes")} />
          </View>
          <View style={{ flex: 1 }}>
            <LearnInput value={props.pathDeadline} onChangeText={props.setPathDeadline} placeholder={ttx("Deadline")} />
          </View>
        </View>
        <Label text="Mode" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {MODES.map(item => <Chip key={item.id} label={item.label} active={props.pathMode === item.id} onPress={() => props.setPathMode(item.id)} />)}
        </View>
        <Label text="Level" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {LEVELS.map(item => <Chip key={item.id} label={item.label} active={props.pathLevel === item.id} onPress={() => props.setPathLevel(item.id)} />)}
        </View>
        <Label text="Category" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {LEARNING_CATEGORIES.map(item => <Chip key={item} label={item} active={props.pathCategory === item} onPress={() => props.setPathCategory(item)} />)}
        </ScrollView>
        <InlineButton label={ttx("Apply path settings")} onPress={props.onApplyPath} />
      </GlassPanel>

      <SectionTitle title={ttx("Learn defaults")} subtitle={ttx("Defaults")} />
      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14, gap: 10 }} style={{ marginBottom: 16 }}>
        <LearnInput value={props.defaultCodeLanguage} onChangeText={props.setDefaultCodeLanguage} placeholder={ttx("Default code language or tool")} />
        <SettingsToggle
          title={ttx("Show teaching tools")}
          subtitle={ttx("Course, class, roster, assignments")}
          value={props.settings.showTeacherTools}
          onValueChange={(showTeacherTools) => props.onUpdateSettings({ ...props.settings, showTeacherTools })}
        />
        <SettingsToggle
          title={ttx("Show code-along labs")}
          subtitle={ttx("Code, formulas, builds")}
          value={props.settings.showCodeLabs}
          onValueChange={(showCodeLabs) => props.onUpdateSettings({ ...props.settings, showCodeLabs })}
        />
        <SettingsToggle
          title={ttx("Auto-link study notes")}
          subtitle={ttx("Save Learn notes to Notes")}
          value={props.settings.autoLinkNotes}
          onValueChange={(autoLinkNotes) => props.onUpdateSettings({ ...props.settings, autoLinkNotes })}
        />
        <InlineButton label={ttx("Save these as defaults")} onPress={props.onSaveDefaults} />
      </GlassPanel>

      <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 14 }} style={{ marginBottom: 16 }}>
        <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{ttx("What settings control")}</Text>
        <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 18, marginTop: 5 }]}>
          {ttx("Keep Learn lightweight for solo study, or turn on the larger teaching/coaching surfaces when managing learners, assignments, rubrics, proof, and code-alongs.")}
        </Text>
      </GlassPanel>
    </>
  );
}

function SettingsToggle({ title, subtitle, value, onValueChange }: {
  title: string;
  subtitle: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]}>{title}</Text>
        <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: 17, marginTop: 2 }]}>{subtitle}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: colors.surfaceHover, true: `${colors.accent}88` }}
        thumbColor={value ? colors.accent : colors.textMuted}
      />
    </View>
  );
}

function LearningSystemCard({ goal }: { goal: LearningGoal }) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 15, gap: 10 }} style={{ marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Waveform color={colors.accent} size={ICON_SIZE.md} weight="bold" />
        <Text style={[font.bodyBold, { color: colors.text, fontSize: 15 }]}>
          {goal.mode === 'teacher' ? 'Teacher workflow' : goal.mode === 'coach' ? 'Coaching loop' : 'Study system'}
        </Text>
      </View>
      <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 20 }]}>
        {goal.mode === 'teacher'
          ? 'Create lessons, assign practice, collect resources, and use reflections as feedback notes.'
          : goal.mode === 'coach'
            ? 'Do one rep, record feedback, review weak topics, and raise difficulty gradually.'
            : 'Study the active module, test recall, save weak topics, then revise with flashcards.'}
      </Text>
    </GlassPanel>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  const { colors, font, radius, fontSizes } = useTheme();
  return (
    <View style={{ marginBottom: 9, flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
      <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.body }]}>{title}</Text>
      {subtitle ? <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta }]}>{subtitle}</Text> : null}
    </View>
  );
}

function Label({ text }: { text: string }) {
  const { colors, font, radius, fontSizes } = useTheme();
  return <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.small }]}>{text}</Text>;
}

function LearnInput({ value, onChangeText, placeholder, multiline = false, strong = false }: {
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  multiline?: boolean;
  strong?: boolean;
}) {
  const { colors, radius } = useTheme();
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.textMuted}
      multiline={multiline}
      style={{
        minHeight: multiline ? 72 : 46,
        borderRadius: radius.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.inputBg,
        color: colors.text,
        paddingHorizontal: 14,
        paddingVertical: multiline ? 12 : 8,
        fontSize: strong ? 16 : 14,
        fontWeight: strong ? '800' : '500',
        textAlignVertical: multiline ? 'top' : 'center',
      }}
    />
  );
}

function InlineButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <AnimatedPressable onPress={onPress} scaleValue={0.96} haptic="medium" accessibilityRole="button" accessibilityLabel={label}>
      <View style={{ minHeight: 42, borderRadius: radius.card, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.bgPure, fontSize: fontSizes.small, fontWeight: '900' }}>{label}</Text>
      </View>
    </AnimatedPressable>
  );
}

function SmallAction({ label, onPress, danger = false }: { label: string; onPress: () => void; danger?: boolean }) {
  const { colors, radius, fontSizes } = useTheme();
  const color = danger ? colors.danger : colors.accent;
  return (
    <AnimatedPressable onPress={onPress} scaleValue={0.93} haptic="light" accessibilityRole="button" accessibilityLabel={label}>
      <View style={{
        borderRadius: radius.full,
        minHeight: 34,
        paddingHorizontal: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: danger ? colors.dangerMuted : `${colors.accent}22`,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: danger ? colors.danger : `${colors.accent}55`,
      }}>
        <Text style={{ color, fontSize: fontSizes.caption, fontWeight: '900' }}>{label}</Text>
      </View>
    </AnimatedPressable>
  );
}

function ActionButton({ icon, label, onPress, filled = false }: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  filled?: boolean;
}) {
  const { colors, radius, fontSizes } = useTheme();
  // flex lives on the plain wrapper View — a flex prop on AnimatedPressable
  // would drop and collapse the cell to content width.
  return (
    <View style={{ flex: 1 }}>
      <AnimatedPressable onPress={onPress} scaleValue={0.95} haptic="light" accessibilityRole="button" accessibilityLabel={label}>
        <View style={{
          minHeight: 50,
          borderRadius: radius.card,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          backgroundColor: filled ? colors.accent : colors.surface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: filled ? colors.accent : colors.border,
        }}>
          {icon}
          <Text style={{ color: filled ? colors.bgPure : colors.textSecondary, fontSize: fontSizes.caption, fontWeight: '900' }}>{label}</Text>
        </View>
      </AnimatedPressable>
    </View>
  );
}
