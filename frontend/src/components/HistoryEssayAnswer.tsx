import { useI18n } from '../i18n';
import { essayAnswerPhotoUrl } from '../lib/api';
import type { HistoryEssayAnswerData } from '../lib/api';
import { MarkdownMath } from './MarkdownMath';

export interface EssayPhotosProps {
  pdfId: string;
  quizId: number;
  answer: HistoryEssayAnswerData;
}

export function EssayPhotos({ pdfId, quizId, answer }: EssayPhotosProps) {
  if (answer.photo_count === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      {Array.from({ length: answer.photo_count }).map((_, i) => {
        const url = essayAnswerPhotoUrl(pdfId, quizId, answer.id, i);
        return (
          <a key={i} href={url} target="_blank" rel="noopener noreferrer">
            <img src={url} loading="lazy" alt={`answer-${i + 1}`} className="h-24 w-24 rounded border border-slate-700 object-cover hover:opacity-80" />
          </a>
        );
      })}
    </div>
  );
}

/** 歷史紀錄裡的一題問答題（唯讀）：分數、照片與評語。修改分數在「問答題閱卷」。 */
export function HistoryEssayAnswer({ pdfId, quizId, answer, maxScore, showPhotos }: { pdfId: string; quizId: number; answer: HistoryEssayAnswerData | undefined; maxScore: number; showPhotos: boolean }) {
  const { t } = useI18n();
  if (!answer) return <p className="mt-1 text-slate-500">{t('quiz.results.blank')}</p>;
  return (
    <div className="mt-1">
      <p className="text-slate-300">
        {t('quiz.essay.finalScore')}: <span className="font-mono text-slate-100">{answer.effective_score ?? t('quiz.notScored')} / {Math.round(maxScore * 100) / 100}</span>
        {answer.teacher_score != null && answer.teacher_score !== answer.ai_score ? <span className="ml-2 text-slate-500">{t('quiz.essay.aiScore')}: {answer.ai_score ?? '—'}</span> : null}
      </p>
      {showPhotos ? <EssayPhotos pdfId={pdfId} quizId={quizId} answer={answer} /> : null}
      {answer.ai_feedback ? <MarkdownMath content={answer.ai_feedback} className="mt-1 space-y-1 overflow-x-auto overflow-y-hidden rounded bg-slate-900 px-2 py-1 text-slate-300" /> : null}
    </div>
  );
}
