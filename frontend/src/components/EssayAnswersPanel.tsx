import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { fetchEssayAnswers, fetchStudentResults, regradeEssayAnswers, saveGradingInstruction, updateStudentIdentity, essayAnswerPhotoUrl, essayReportUrl, updateEssayTeacherScore, ApiError } from '../lib/api';
import type { QuizEssayAnswer, StudentResult, StudentResultAttempt } from '../lib/api';
import type { QuizQuestion } from '../types';
import { normalizeQuestionScores } from '../lib/quizScoring';
import { MarkdownMath } from './MarkdownMath';
import { GradingItems } from './GradingItems';
import { GradingCorrectionLog } from './GradingCorrectionLog';
import { interpolateTemplate } from '../lib/interpolateTemplate';
import { PendingPaperSheets } from './PendingPaperSheets';
import { PaperSheetGrader } from './PaperSheetGrader';

export interface EssayAnswersPanelProps {
  pdfId: string;
  quizId: number;
  quizTitle?: string;
  /** 測驗題目（依順序）：點開學生時逐題列出作答，並顯示「第 N 題」而不是內部 id。 */
  questions?: QuizQuestion[];
  onClose: () => void;
}

/** 老師端：某測驗所有問答題作答的檢視與覆核（看照片、AI 分數與評語，可修改分數）。 */
export function EssayAnswersPanel({ pdfId, quizId, quizTitle, questions = [], onClose }: EssayAnswersPanelProps) {
  const maxScores = useMemo(() => normalizeQuestionScores(questions), [questions]);
  const { t } = useI18n();
  const [answers, setAnswers] = useState<QuizEssayAnswer[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [instruction, setInstruction] = useState('');
  // 評分標準按「儲存」就記下來，不必按「重新閱卷」；關閉面板時還沒存的也會存（以前只打字就關掉會整段遺失）。
  const [savedInstruction, setSavedInstruction] = useState('');
  const latestInstructionRef = useRef({ value: '', saved: '' });
  const [instructionStatus, setInstructionStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const instructionDirty = instruction.trim() !== savedInstruction.trim();
  const [regrading, setRegrading] = useState(false);
  const [regradeMsg, setRegradeMsg] = useState<string | null>(null);
  // 拍照批改存檔後遞增，重新載入下面的成績。
  const [reloadKey, setReloadKey] = useState(0);
  // 這台裝置剛拍完一份時遞增，待確認列表立刻重抓。
  const [uploadKey, setUploadKey] = useState(0);
  const [students, setStudents] = useState<StudentResult[]>([]);
  // 選擇題與問答題分開計分，各自的滿分。
  const [partMax, setPartMax] = useState({ choice: 0, essay: 0 });
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // 正在更正學號姓名的那一位學生。
  const [editing, setEditing] = useState<{ key: string; studentId: string; name: string; busy: boolean; error: string | null } | null>(null);
  // 逐項修正後遞增，更新修正紀錄。
  const [correctionsKey, setCorrectionsKey] = useState(0);
  // 改了分數或重新閱卷後遞增，重抓總分。
  const [resultsKey, setResultsKey] = useState(0);
  const formatMessage = (key: Parameters<typeof t>[0], values: Record<string, string | number>) => interpolateTemplate(t(key), values);

  useEffect(() => {
    let alive = true;
    setBusy(true);
    setError(null);
    fetchEssayAnswers(pdfId, quizId)
      .then((res) => {
        if (!alive) return;
        setAnswers(res.answers);
        if (reloadKey === 0) {
          setSavedInstruction(res.gradingInstruction);
          setInstruction(res.gradingInstruction);
        }
      })
      .catch((err) => { if (alive) setError(err instanceof ApiError ? err.message : t('quiz.essay.loadFailed')); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [pdfId, quizId, t, reloadKey]);

  // 依學號分組的成績；其他裝置存檔的紙本答卷也要出現，所以面板開著時每 10 秒重抓一次。
  useEffect(() => {
    let alive = true;
    const load = () => {
      fetchStudentResults(pdfId, quizId)
        .then((res) => { if (alive) { setStudents(res.students); setPartMax({ choice: res.choice_max, essay: res.essay_max }); } })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [pdfId, quizId, reloadKey, resultsKey]);

  const saveInstruction = useCallback(async (value: string) => {
    setInstructionStatus('saving');
    try {
      const saved = await saveGradingInstruction(pdfId, quizId, value.trim());
      setSavedInstruction(saved);
      setInstructionStatus('saved');
    } catch {
      setInstructionStatus('error');
    }
  }, [pdfId, quizId]);

  latestInstructionRef.current = { value: instruction, saved: savedInstruction };
  // 關閉面板時還沒存的也存起來（不更新畫面，面板已經不在了）。
  useEffect(() => () => {
    const { value, saved } = latestInstructionRef.current;
    if (value.trim() !== saved.trim()) void saveGradingInstruction(pdfId, quizId, value.trim()).catch(() => undefined);
  }, [pdfId, quizId]);

  const startEditing = (student: StudentResult) => {
    setEditing(editing?.key === student.key ? null : { key: student.key, studentId: student.student_id, name: student.name, busy: false, error: null });
  };

  const saveIdentity = async (student: StudentResult) => {
    if (!editing) return;
    setEditing({ ...editing, busy: true, error: null });
    try {
      await updateStudentIdentity(pdfId, quizId, {
        student_id: editing.studentId,
        student_name: student.has_account ? student.name : editing.name,
        attempts: student.attempts.map((a) => ({ session_id: a.session_id, client_id: a.client_id })),
      });
      setEditing(null);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setEditing({ ...editing, busy: false, error: err instanceof ApiError ? err.message : t('quiz.paperSheet.saveFailed') });
    }
  };

  const answersByAttempt = useMemo(() => {
    const map = new Map<string, QuizEssayAnswer[]>();
    for (const a of answers) {
      const key = `${a.session_id}\u0000${a.client_id}`;
      map.set(key, [...(map.get(key) ?? []), a]);
    }
    return map;
  }, [answers]);


  const runRegrade = async () => {
    setRegrading(true);
    setError(null);
    setRegradeMsg(null);
    try {
      const res = await regradeEssayAnswers(pdfId, quizId, instruction);
      setAnswers(res.answers);
      setInstruction(res.gradingInstruction);
      setSavedInstruction(res.gradingInstruction);
      setInstructionStatus('idle');
      setRegradeMsg(t('quiz.essay.regradeDone').replace('{n}', String(res.regraded)) + (res.keptCorrected > 0 ? formatMessage('quiz.correction.regradeKept', { n: res.keptCorrected }) : ''));
      setResultsKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('quiz.essay.regradeFailed'));
    } finally {
      setRegrading(false);
    }
  };

  const saveScore = async (answer: QuizEssayAnswer) => {
    const raw = (drafts[answer.id] ?? '').trim();
    const value = raw === '' ? null : Number(raw);
    if (value != null && !Number.isFinite(value)) return;
    setSavingId(answer.id);
    try {
      const res = await updateEssayTeacherScore(pdfId, quizId, answer.id, value);
      setAnswers((prev) => prev.map((a) => (a.id === answer.id ? { ...a, teacher_score: res.teacher_score, effective_score: res.teacher_score ?? a.ai_score } : a)));
      setDrafts((prev) => { const next = { ...prev }; delete next[answer.id]; return next; });
      setResultsKey((k) => k + 1);
    } catch {
      setError(t('quiz.essay.saveFailed'));
    } finally {
      setSavingId(null);
    }
  };


  /** 逐項修正或撤銷之後：這筆作答的內容、學生總分與修正紀錄都要更新。 */
  const reloadAfterCorrection = async () => {
    const res = await fetchEssayAnswers(pdfId, quizId);
    setAnswers(res.answers);
    // 分數欄可能還留著沒存的舊數字，修正後以新分數為準。
    setDrafts({});
    setResultsKey((k) => k + 1);
    setCorrectionsKey((k) => k + 1);
  };

  const attemptKey = (attempt: StudentResultAttempt) => `${attempt.session_id}\u0000${attempt.client_id}`;
  const letters = (indices: number[]) => indices.map((i) => 'ABCDEFGH'[i] ?? '?').join(' ');

  const renderQuestionHeader = (q: QuizQuestion, qi: number, attempt: StudentResultAttempt) => {
    const score = attempt.question_scores[qi];
    return (
      <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
        <span className="shrink-0 text-xs font-medium text-slate-100">{formatMessage('quiz.paperSheet.questionNumber', { n: qi + 1 })}</span>
        <span className="shrink-0 rounded bg-slate-800 px-1.5 text-[11px] text-slate-400">{t(q.type === 'single' ? 'quiz.singleChoice' : q.type === 'multiple' ? 'quiz.multipleChoice' : 'quiz.essayChoice')}</span>
        <MarkdownMath content={q.question} className="min-w-0 flex-1 text-xs text-slate-300 [&_p]:my-0" />
        <span className="shrink-0 font-mono text-xs text-slate-100">{score == null ? '—' : score} / {Math.round((maxScores[qi] ?? 0) * 100) / 100}</span>
      </div>
    );
  };

  const renderChoiceAnswer = (q: QuizQuestion, attempt: StudentResultAttempt) => {
    if (attempt.choice_score == null) return <p className="mt-1 text-xs text-slate-500">{t('quiz.results.noChoiceAttempt')}</p>;
    const picked = (attempt.answers[q.id] ?? []).slice().sort((a, b) => a - b);
    const key = q.answer_indices.slice().sort((a, b) => a - b);
    const correct = picked.length === key.length && picked.every((v, i) => v === key[i]);
    return (
      <p className="mt-1 text-xs">
        <span className={picked.length === 0 ? 'text-slate-500' : correct ? 'text-emerald-300' : 'text-rose-300'}>
          {correct ? '✓ ' : '✗ '}{t('quiz.results.picked')}：{picked.length === 0 ? t('quiz.results.blank') : letters(picked)}
        </span>
        <span className="ml-3 text-slate-400">{t('quiz.results.key')}：{letters(key)}</span>
      </p>
    );
  };

  const renderEssayAnswer = (q: QuizQuestion, attempt: StudentResultAttempt) => {
    const a = (answersByAttempt.get(attemptKey(attempt)) ?? []).find((x) => x.question_id === q.id);
    if (!a) return <p className="mt-1 text-xs text-slate-500">{t('quiz.essay.notUploaded')}</p>;
    // 紙本答卷每題的照片都是同一份整張答卷，已經在這次作答上方顯示過。
    const showPhotos = attempt.source !== 'paper';
    return (
      <div className="mt-1.5">
        {showPhotos ? (
          <div className="mb-2 flex flex-wrap gap-2">
            {a.photo_count === 0 ? (
              <span className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-xs text-rose-200">{t('quiz.essay.notUploaded')}</span>
            ) : null}
            {Array.from({ length: a.photo_count }).map((_, i) => (
              <a key={i} href={essayAnswerPhotoUrl(pdfId, quizId, a.id, i)} target="_blank" rel="noopener noreferrer">
                <img src={essayAnswerPhotoUrl(pdfId, quizId, a.id, i)} alt={`answer-${i}`} className="h-24 w-24 rounded border border-slate-700 object-cover hover:opacity-80" />
              </a>
            ))}
          </div>
        ) : null}
        <div className="text-xs text-slate-300">
          <p>
            {t('quiz.essay.aiScore')}: <span className="font-mono">{a.ai_score == null ? '—' : a.ai_score} / {a.max_score}</span>
          </p>
          {a.breakdown ? (
            <GradingItems
              pdfId={pdfId}
              quizId={quizId}
              target={{ answer_id: a.id }}
              questionId={a.question_id}
              maxScore={a.max_score}
              breakdown={a.breakdown}
              photoUrls={Array.from({ length: a.photo_count }, (_, i) => essayAnswerPhotoUrl(pdfId, quizId, a.id, i))}
              onChanged={reloadAfterCorrection}
            />
          ) : a.ai_feedback ? <MarkdownMath content={a.ai_feedback} className="mt-1 space-y-1 overflow-x-auto overflow-y-hidden rounded bg-slate-900 px-2 py-1 text-slate-300" /> : null}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <label className="text-xs text-slate-400">{t('quiz.essay.teacherScore')}:</label>
          <input
            type="number"
            min={0}
            max={a.max_score}
            step="0.5"
            value={drafts[a.id] ?? (a.teacher_score == null ? '' : String(a.teacher_score))}
            onChange={(e) => setDrafts((prev) => ({ ...prev, [a.id]: e.target.value }))}
            placeholder={a.ai_score == null ? '' : String(a.ai_score)}
            className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
          />
          <button
            type="button"
            onClick={() => void saveScore(a)}
            disabled={savingId === a.id}
            className="rounded border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-xs text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50"
          >
            {savingId === a.id ? t('quiz.essay.saving') : t('quiz.essay.save')}
          </button>
          <span className="text-xs text-slate-500">{t('quiz.essay.finalScore')}: <span className="font-mono text-slate-300">{a.effective_score == null ? '—' : a.effective_score}</span></span>
        </div>
      </div>
    );
  };

  /** 紙本答卷：整份答卷的照片在這次作答上方顯示一次（取第一題有照片的問答題）。 */
  const renderSheetPhotos = (attempt: StudentResultAttempt) => {
    const withPhotos = (answersByAttempt.get(attemptKey(attempt)) ?? []).find((x) => x.photo_count > 0);
    if (!withPhotos) return null;
    return (
      <div className="mt-1.5 flex flex-wrap gap-2">
        {Array.from({ length: withPhotos.photo_count }).map((_, i) => (
          <a key={i} href={essayAnswerPhotoUrl(pdfId, quizId, withPhotos.id, i)} target="_blank" rel="noopener noreferrer">
            <img src={essayAnswerPhotoUrl(pdfId, quizId, withPhotos.id, i)} alt={`sheet-${i + 1}`} className="h-32 w-24 rounded border border-slate-700 object-cover hover:opacity-80" />
          </a>
        ))}
      </div>
    );
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-200">{t('quiz.essay.panelTitle')}{quizTitle ? `：${quizTitle}` : ''}</h2>
        <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-300">{t('quiz.essay.close')}</button>
      </div>
      <PaperSheetGrader pdfId={pdfId} quizId={quizId} onUploaded={() => setUploadKey((k) => k + 1)} />
      <PendingPaperSheets pdfId={pdfId} quizId={quizId} refreshKey={uploadKey} onSaved={() => { setReloadKey((k) => k + 1); setCorrectionsKey((k) => k + 1); }} onCorrected={() => setCorrectionsKey((k) => k + 1)} />
      <div className="mt-3 rounded-lg border border-slate-700 bg-slate-950/40 p-3">
        <label className="block text-xs font-medium text-slate-300">{t('quiz.essay.gradingInstructionLabel')}</label>
        <textarea
          value={instruction}
          onChange={(e) => { setInstruction(e.target.value); setInstructionStatus('idle'); }}
          rows={2}
          maxLength={2000}
          placeholder={t('quiz.essay.gradingInstructionPlaceholder')}
          className="mt-1 w-full resize-none rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/60 focus:outline-none"
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void saveInstruction(instruction)}
            disabled={!instructionDirty || instructionStatus === 'saving' || regrading}
            className="rounded border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs text-emerald-100 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {instructionStatus === 'saving' ? t('quiz.essay.instructionSaving') : t('quiz.essay.instructionSave')}
          </button>
          <button
            type="button"
            onClick={() => void runRegrade()}
            disabled={regrading}
            className="rounded border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-xs text-cyan-100 hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {regrading ? t('quiz.essay.regrading') : t('quiz.essay.regrade')}
          </button>
          <span className="text-[11px] text-slate-500">{t('quiz.essay.gradingInstructionHint')}</span>
          {regradeMsg ? <span className="text-[11px] text-emerald-300">{regradeMsg}</span> : null}
          {instructionDirty && instructionStatus !== 'saving' ? <span className="text-[11px] text-amber-300">{t('quiz.essay.instructionUnsaved')}</span> : null}
          {!instructionDirty && instructionStatus === 'saved' ? <span className="text-[11px] text-emerald-300">{t('quiz.essay.instructionSaved')}</span> : null}
          {instructionStatus === 'error' ? <span className="text-[11px] text-rose-400">{t('quiz.essay.instructionSaveFailed')}</span> : null}
        </div>
        <GradingCorrectionLog pdfId={pdfId} quizId={quizId} questions={questions} refreshKey={correctionsKey} onRevoked={() => { setUploadKey((k) => k + 1); void reloadAfterCorrection().catch(() => undefined); }} />
      </div>
      {busy ? <p className="mt-1 text-xs text-slate-500">{t('quiz.essay.loading')}</p> : null}
      {error ? <p className="mt-1 text-xs text-rose-400">{error}</p> : null}
      {!busy && !error && answers.length === 0 && students.length === 0 ? <p className="mt-1 text-xs text-slate-500">{t('quiz.essay.empty')}</p> : null}
      {students.length > 0 ? (
        <div className="mt-3">
          <h3 className="text-sm font-semibold text-slate-200">{formatMessage('quiz.results.title', { n: students.length })}</h3>
          <ul className="mt-2 divide-y divide-slate-800 rounded border border-slate-700">
            {students.map((student) => {
              const open = expanded.has(student.key);
              const latest = student.attempts[0];
              return (
                <li key={student.key}>
                  <div className="flex items-stretch">
                    <button
                      type="button"
                      onClick={() => setExpanded((prev) => { const next = new Set(prev); if (next.has(student.key)) next.delete(student.key); else next.add(student.key); return next; })}
                      aria-expanded={open}
                      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-sm hover:bg-slate-800/60"
                    >
                      <span className="text-slate-500">{open ? '▾' : '▸'}</span>
                      <span className="font-mono text-slate-100">{student.student_id || t('quiz.results.noStudentId')}</span>
                      <span className="text-slate-300">{student.name}</span>
                      <span className="ml-auto flex flex-wrap gap-x-3 font-mono text-xs text-slate-100">
                        {partMax.choice > 0 ? <span>{latest?.choice_score == null ? t('quiz.results.choiceNotTaken') : formatMessage('quiz.results.choicePart', { score: latest.choice_score, max: partMax.choice })}</span> : null}
                        {partMax.essay > 0 ? <span>{formatMessage('quiz.results.essayPart', { score: latest?.essay_score ?? 0, max: partMax.essay })}</span> : null}
                      </span>
                      {latest?.has_ungraded ? <span className="text-[11px] text-amber-300">{t('quiz.results.ungraded')}</span> : null}
                      {student.attempts.length > 1 ? <span className="text-[11px] text-slate-500">{formatMessage('quiz.results.attemptCount', { n: student.attempts.length })}</span> : null}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditing(student)}
                      title={t('quiz.results.editIdentity')}
                      className="shrink-0 border-l border-slate-800 px-3 text-xs text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                    >
                      {t('quiz.results.edit')}
                    </button>
                  </div>
                  {editing?.key === student.key ? (
                    <div className="flex flex-wrap items-end gap-2 border-t border-slate-800 bg-slate-950/60 px-3 py-2">
                      <label className="text-xs text-slate-400">
                        {t('quiz.paperSheet.studentId')}
                        <input value={editing.studentId} onChange={(e) => setEditing({ ...editing, studentId: e.target.value })} className="mt-0.5 block w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-sm text-slate-100" />
                      </label>
                      <label className="text-xs text-slate-400">
                        {t('quiz.paperSheet.studentName')}
                        <input
                          value={editing.name}
                          onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                          disabled={student.has_account}
                          title={student.has_account ? t('quiz.results.nameFromAccount') : undefined}
                          className="mt-0.5 block w-40 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100 disabled:opacity-50"
                        />
                      </label>
                      <button type="button" onClick={() => void saveIdentity(student)} disabled={editing.busy} className="rounded border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50">
                        {editing.busy ? t('quiz.essay.saving') : t('quiz.essay.save')}
                      </button>
                      <button type="button" onClick={() => setEditing(null)} disabled={editing.busy} className="rounded border border-slate-600 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800">
                        {t('quiz.results.cancel')}
                      </button>
                      {student.has_account ? <span className="text-[11px] text-slate-500">{t('quiz.results.nameFromAccount')}</span> : null}
                      {student.attempts.length > 1 ? <span className="text-[11px] text-slate-500">{formatMessage('quiz.results.editAppliesToAll', { n: student.attempts.length })}</span> : null}
                      {editing.error ? <span className="w-full text-xs text-rose-400">{editing.error}</span> : null}
                    </div>
                  ) : null}
                  {open ? (
                    <div className="space-y-3 border-t border-slate-800 bg-slate-950/40 px-3 py-2">
                      {student.attempts.map((attempt) => (
                        <div key={`${attempt.session_id}:${attempt.client_id}`}>
                          <p className="text-xs text-slate-400">
                            {new Date(attempt.submitted_at).toLocaleString()}　{attempt.source === 'paper' ? t('quiz.results.sourcePaper') : t('quiz.results.sourceOnline')}
                            　{[
                              partMax.choice > 0 ? (attempt.choice_score == null ? t('quiz.results.choiceNotTaken') : formatMessage('quiz.results.choicePart', { score: attempt.choice_score, max: partMax.choice })) : '',
                              partMax.essay > 0 ? formatMessage('quiz.results.essayPart', { score: attempt.essay_score, max: partMax.essay }) : '',
                            ].filter(Boolean).join('　')}
                          </p>
                          {answersByAttempt.has(attemptKey(attempt)) ? (
                            <p className="mt-1 flex flex-wrap gap-2 text-xs">
                              <a href={essayReportUrl(pdfId, quizId, attempt.session_id, attempt.client_id)} target="_blank" rel="noopener noreferrer" className="rounded border border-violet-500/40 bg-violet-500/15 px-3 py-1 text-violet-100 hover:bg-violet-500/25">
                                {t('quiz.correction.openReport')}
                              </a>
                              <a href={essayReportUrl(pdfId, quizId, attempt.session_id, attempt.client_id, true)} title={t('quiz.correction.downloadHint')} className="rounded border border-slate-600 px-3 py-1 text-slate-300 hover:bg-slate-800">
                                {t('quiz.correction.downloadReport')}
                              </a>
                            </p>
                          ) : null}
                          {attempt.source === 'paper' ? renderSheetPhotos(attempt) : null}
                          <ol className="mt-1.5 space-y-2">
                            {questions.map((q, qi) => (
                              <li key={q.id} className="rounded border border-slate-700 bg-slate-950/50 p-3">
                                {renderQuestionHeader(q, qi, attempt)}
                                {q.type === 'essay' ? renderEssayAnswer(q, attempt) : renderChoiceAnswer(q, attempt)}
                              </li>
                            ))}
                          </ol>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
