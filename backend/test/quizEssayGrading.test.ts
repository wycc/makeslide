import test from 'node:test';
import assert from 'node:assert/strict';
import { essayPhotoFilename, clampEssayScore, buildEssayUserText, buildEssaySystemPrompt } from '../src/services/quizEssayGrading';
import { formatEssayFeedback, restoreLatexEscapes } from '../src/services/essayFeedback';
import { interpretPaperSheet, type PaperSheetQuestion } from '../src/services/paperAnswerSheet';

test('essayPhotoFilename sanitizes segments and includes the index', () => {
  assert.equal(essayPhotoFilename(3, 'sess-1', 'client-2', 'q1', 0), '3_sess-1_client-2_q1_0.jpg');
  assert.equal(essayPhotoFilename(3, '../x', 'y/z', 'q/../a', 1), '3_.._x_y_z_q_.._a_1.jpg');
});

test('clampEssayScore clamps into range and rounds to one decimal', () => {
  assert.equal(clampEssayScore(7.26, 10), 7.3);
  assert.equal(clampEssayScore(12, 10), 10);
  assert.equal(clampEssayScore(-5, 10), 0);
  assert.equal(clampEssayScore(NaN, 10), 0);
  assert.equal(clampEssayScore('x', 10), 0);
  assert.equal(clampEssayScore(5, -3), 0);
});

test('buildEssayUserText includes reference answer when present and a fallback otherwise', () => {
  const withRef = buildEssayUserText({ question: 'Q', referenceAnswer: '重點A', maxScore: 8 });
  assert.match(withRef, /本題滿分：8/);
  assert.match(withRef, /重點A/);
  const noRef = buildEssayUserText({ question: 'Q', referenceAnswer: '   ', maxScore: 8 });
  assert.match(noRef, /未提供參考答案/);
});

test('the grading prompt asks for a verbatim copy of what the student wrote and for the points earned and deducted', () => {
  const prompt = buildEssaySystemPrompt('錯字不扣分');
  for (const word of ['student_answer', '逐字抄錄', '不要翻譯、訂正或補寫', 'credits', 'deductions', '錯字不扣分', '繁體中文']) assert.ok(prompt.includes(word), word);
  assert.match(buildEssaySystemPrompt('', 'en'), /英文/);
});

test('formatEssayFeedback puts the student answer first, then the points earned, then the deductions', () => {
  const text = formatEssayFeedback(
    {
      student_answer: '因為 $a=b$，\n所以成立。',
      credits: [{ point: '定義正確', points: 3 }],
      deductions: [{ point: '少了\n結論', points: 2 }, { point: ' ', points: 1 }],
      feedback: '記得寫結論',
    },
    'zh-TW',
  );
  assert.equal(
    text,
    '**學生的答案**\n\n因為 $a=b$，\n所以成立。\n\n**得分的點**\n\n- 定義正確（+3 分）\n\n**扣分的點**\n\n- 少了 結論（−2 分）\n\n**總評**\n\n記得寫結論',
  );
  assert.equal(formatEssayFeedback({ feedback: 'ok', credits: null }, 'zh-TW'), 'ok', 'a bare comment stays as it was');
  assert.match(formatEssayFeedback({ student_answer: 'A', deductions: [{ point: 'x', points: -1.5 }] }, 'en'), /Points deducted\*\*\n\n- x \(−1\.5\)/);
});

test('an unanswered question on a paper sheet shows no student answer, even if the model makes one up', () => {
  const q: PaperSheetQuestion = { id: 'e1', number: 1, type: 'essay', question: 'Q', options: [], reference_answer: '', max_score: 5 };
  const r = interpretPaperSheet(
    { student_name: '', student_id: '', choice_answers: [], essays: [{ number: 1, answered: false, score: 0, student_answer: '正解' }] },
    [q],
    'zh-TW',
  );
  assert.equal(r.essays[0]!.score, 0);
  assert.equal(r.essays[0]!.feedback, '未作答。');
});

test('LaTeX commands survive when the model forgets to escape backslashes in JSON', () => {
  const broken = JSON.parse(String.raw`"$\frac{a}{b}$ $\beta$ $\theta \times \tanh x$ $\rho$ $\nabla L \neq 0$"`) as string;
  assert.equal(restoreLatexEscapes(broken), String.raw`$\frac{a}{b}$ $\beta$ $\theta \times \tanh x$ $\rho$ $\nabla L \neq 0$`);
  const fine = 'first\nnot math\n\n1.\tx\n$$\nu = Wx\ne = mc^2\n$$\n' + String.raw`$\frac{1}{2}$`;
  assert.equal(restoreLatexEscapes(fine), fine, 'ordinary line breaks, tabs and correct LaTeX are untouched');
});

test('display math inside a point is made inline so the list is not cut', () => {
  const text = formatEssayFeedback({ credits: [{ point: '寫出 $$h_t = Wx_t$$', points: 1 }] }, 'zh-TW');
  assert.equal(text, '**得分的點**\n\n- 寫出 $h_t = Wx_t$（+1 分）');
});
