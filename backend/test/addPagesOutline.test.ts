import test from 'node:test';
import assert from 'node:assert/strict';

import { parseOutlineText, buildInsertionContext, renderNewSlideTexts } from '../src/worker/addPagesOutline';

test('parseOutlineText keeps slides with >=2 bullets and strips a title prefix', () => {
  const text = [
    '## Intro',
    '- first point',
    '- second point',
    '',
    'Conclusion',
    '* wrap up a',
    '• wrap up b',
  ].join('\n');
  const slides = parseOutlineText(text);
  assert.deepEqual(slides, [
    { title: 'Intro', bullets: ['first point', 'second point'] },
    { title: 'Conclusion', bullets: ['wrap up a', 'wrap up b'] },
  ]);
});

test('parseOutlineText splits only on Slide headers once any is present', () => {
  const text = [
    '前言會被忽略',
    'Slide 1: Intro',
    '- first point',
    '',
    'Conclusion',
    '* wrap up a',
    '',
    '## 小節',
    '---',
    '\\[ x=1 \\]',
    'Slide:',
    '標題在下一行',
    '只有一行內容也算一頁',
    '**Slide 3:** 粗體標記',
    '內容',
    'Slide 4: 沒有內容的頁會被略過',
  ].join('\n');
  assert.deepEqual(parseOutlineText(text), [
    {
      title: 'Intro',
      bullets: ['first point', 'Conclusion', 'wrap up a', '## 小節', '\\[ x=1 \\]'],
    },
    { title: '標題在下一行', bullets: ['只有一行內容也算一頁'] },
    { title: '粗體標記', bullets: ['內容'] },
  ]);
});

test('parseOutlineText does not treat "Slides:" or a mid-line Slide as a header', () => {
  const text = ['Slides: 介紹', '第一行', '第二行', '', '下一頁 Slide 2: 不是標記', '甲', '乙'].join('\n');
  assert.deepEqual(parseOutlineText(text).map((s) => s.title), ['Slides: 介紹', '下一頁 Slide 2: 不是標記']);
});

test('parseOutlineText drops slides with fewer than two bullets', () => {
  const text = ['Thin slide', '- only one bullet', 'Next', '- a', '- b'].join('\n');
  const slides = parseOutlineText(text);
  assert.deepEqual(slides, [{ title: 'Next', bullets: ['a', 'b'] }]);
});

test('parseOutlineText ignores bullets before any title', () => {
  const slides = parseOutlineText(['- orphan bullet', '- another'].join('\n'));
  assert.deepEqual(slides, []);
});

test('buildInsertionContext returns empty string for no pages', () => {
  assert.equal(buildInsertionContext([], 3), '');
});

test('buildInsertionContext sends the current page plus 3 pages before and after', () => {
  const pages = Array.from({ length: 12 }, (_, i) => ({ page_number: i + 1, text: `text ${i + 1}` }));
  const ctx = buildInsertionContext(pages, 6);
  for (const n of [3, 4, 5, 6, 7, 8, 9]) assert.ok(ctx.includes(`[第 ${n} 頁`), `page ${n} missing`);
  for (const n of [1, 2, 10, 11, 12]) assert.ok(!ctx.includes(`[第 ${n} 頁`), `page ${n} should be excluded`);
  // The current page is labelled and the insertion marker sits between page 6 and page 7.
  assert.ok(ctx.includes('[第 6 頁｜目前頁面'));
  const marker = ctx.indexOf('>>> 新頁面將插入在此處');
  assert.ok(ctx.indexOf('[第 6 頁') < marker && marker < ctx.indexOf('[第 7 頁]'));
  assert.ok(ctx.indexOf('[第 3 頁]') < ctx.indexOf('[第 9 頁]'));
});

test('buildInsertionContext clamps the window at the deck edges', () => {
  const pages = Array.from({ length: 4 }, (_, i) => ({ page_number: i + 1, text: `text ${i + 1}` }));
  const ctx = buildInsertionContext(pages, 1);
  for (const n of [1, 2, 3, 4]) assert.ok(ctx.includes(`[第 ${n} 頁`));
  const atStart = buildInsertionContext(pages, 0);
  assert.ok(atStart.startsWith('>>> 新頁面將插入在此處（簡報最前面）'));
  assert.ok(!atStart.includes('[第 4 頁]'));
});

test('buildInsertionContext keeps blank pages visible and truncates each page on its own', () => {
  const pages = [
    { page_number: 1, text: '   ' },
    { page_number: 2, text: 'x'.repeat(50) },
    { page_number: 3, text: 'after' },
  ];
  const ctx = buildInsertionContext(pages, 2, 3, 10);
  assert.ok(ctx.includes('[第 1 頁]\n（此頁沒有文字內容）'));
  assert.ok(ctx.includes(`${'x'.repeat(10)}…（以下省略）`));
  // Truncating page 2 must not drop the page after the insertion point.
  assert.ok(ctx.includes('[第 3 頁]\nafter'));
});

test('renderNewSlideTexts renders sequential Slide N: headers with bullet lines', () => {
  const out = renderNewSlideTexts(
    [{ title: 'A', bullets: ['x', 'y'] }, { title: 'B', bullets: ['z'] }],
    7,
  );
  assert.deepEqual(out, [
    { pageNumber: 7, content: 'Slide 7: A\n- x\n- y' },
    { pageNumber: 8, content: 'Slide 8: B\n- z' },
  ]);
});

test('parseOutlineText accepts plain sentence lines instead of bullets', () => {
  const text = [
    '奇異值分解的幾何意義',
    '任何矩陣都可以拆成旋轉、伸縮、再旋轉三個步驟。',
    '奇異值就是伸縮的倍率，由大到小排列。',
    '',
    '低秩近似',
    '只保留前 k 個奇異值，就能得到誤差最小的 rank-k 矩陣。',
    '這是影像壓縮和推薦系統背後的原理。',
  ].join('\n');
  assert.deepEqual(parseOutlineText(text), [
    {
      title: '奇異值分解的幾何意義',
      bullets: ['任何矩陣都可以拆成旋轉、伸縮、再旋轉三個步驟。', '奇異值就是伸縮的倍率，由大到小排列。'],
    },
    {
      title: '低秩近似',
      bullets: ['只保留前 k 個奇異值，就能得到誤差最小的 rank-k 矩陣。', '這是影像壓縮和推薦系統背後的原理。'],
    },
  ]);
});

test('parseOutlineText still drops slides with a single body line', () => {
  const text = ['只有一行', '內容太少。', '', '夠長的頁', '第一行', '第二行'].join('\n');
  assert.deepEqual(parseOutlineText(text), [{ title: '夠長的頁', bullets: ['第一行', '第二行'] }]);
});

test('parseOutlineText handles markdown and numbered headers and mixed body lines', () => {
  const text = [
    '## 第一部分：動機',
    '為什麼需要降維？',
    '1. 資料維度太高',
    '2. 計算成本大',
    '**結論**',
    '- 用 SVD',
    '- 用 PCA',
    '1. 介紹',
    '- a',
    '- b',
    '2. 方法',
    '- c',
    '- d',
    '---',
    '第 5 頁：附錄',
    '補充一',
    '補充二',
  ].join('\n');
  assert.deepEqual(parseOutlineText(text), [
    { title: '第一部分：動機', bullets: ['為什麼需要降維？', '資料維度太高', '計算成本大'] },
    { title: '結論', bullets: ['用 SVD', '用 PCA'] },
    { title: '介紹', bullets: ['a', 'b'] },
    { title: '方法', bullets: ['c', 'd'] },
    { title: '附錄', bullets: ['補充一', '補充二'] },
  ]);
});

test('parseOutlineText keeps a worked example with display math on one slide', () => {
  // Shape of the outline that produced 11 one-formula pages on 2026-12-13.
  const text = [
    '例題：求 B 的 SVD',
    '設',
    '',
    '\\[',
    'B=\\begin{bmatrix}',
    '1&2&2\\\\',
    '2&4&4',
    '\\end{bmatrix}.',
    '\\]',
    '',
    '1. 判斷 B 的秩，並計算 BB^T。',
    '2. 求 BB^T 的特徵值與正交標準特徵向量，建立 U。',
    '3. 寫出完整 SVD 與 Compact SVD。',
    '',
    '\\[',
    'BB^T=\\begin{bmatrix}9&18\\\\18&36\\end{bmatrix}.',
    '\\]',
    '',
    '$$',
    '\\lambda_1=45,\\quad \\lambda_2=0',
    '$$',
    '',
    '所以 B 的秩為 1。',
    '',
    '低秩近似',
    '只保留前 k 個奇異值。',
    '誤差最小。',
  ].join('\n');
  const slides = parseOutlineText(text);
  assert.equal(slides.length, 2);
  assert.equal(slides[0]!.title, '例題：求 B 的 SVD');
  assert.deepEqual(slides[0]!.bullets, [
    '設',
    '\\[ B=\\begin{bmatrix} 1&2&2\\\\ 2&4&4 \\end{bmatrix}. \\]',
    '判斷 B 的秩，並計算 BB^T。',
    '求 BB^T 的特徵值與正交標準特徵向量，建立 U。',
    '寫出完整 SVD 與 Compact SVD。',
    '\\[ BB^T=\\begin{bmatrix}9&18\\\\18&36\\end{bmatrix}. \\]',
    '$$ \\lambda_1=45,\\quad \\lambda_2=0 $$',
    '所以 B 的秩為 1。',
  ]);
  assert.deepEqual(slides[1], { title: '低秩近似', bullets: ['只保留前 k 個奇異值。', '誤差最小。'] });
});

test('parseOutlineText with explicit headers ignores blank lines inside a slide', () => {
  const text = ['Slide 1: 例題', '第一段說明', '', '\\[ x=1 \\]', '', '第二段', '', 'Slide 2: 結論', '重點一', '重點二'].join('\n');
  assert.deepEqual(parseOutlineText(text), [
    { title: '例題', bullets: ['第一段說明', '\\[ x=1 \\]', '第二段'] },
    { title: '結論', bullets: ['重點一', '重點二'] },
  ]);
});

test('parseOutlineText joins a title-only paragraph with the paragraph below it', () => {
  const text = ['矩陣的秩', '', '線性獨立的列數', '等於列空間維度', '', '特徵值', '', '- 特徵方程式', '- 對角化'].join('\n');
  assert.deepEqual(parseOutlineText(text), [
    { title: '矩陣的秩', bullets: ['線性獨立的列數', '等於列空間維度'] },
    { title: '特徵值', bullets: ['特徵方程式', '對角化'] },
  ]);
});
