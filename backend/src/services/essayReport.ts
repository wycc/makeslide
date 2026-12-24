import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import katex from 'katex';
import type { AppLanguage } from './aiSettings';
import type { Region } from './essayBreakdown';

/**
 * 批改影像（使用者需求，2026-12-24）：一位學生一份作答，輸出成**單一 HTML 檔**，下載後可以直接傳給學生。
 * 每一個得分／扣分項目各是一張影像——從答卷照片裁出相關的作答、框出位置，下方寫評分原因。
 *
 * 檔案離開網站後要能獨立打開，所以照片、樣式、公式字型與程式全部內嵌，不連任何外部資源。
 * 手機的檔案預覽常常不執行 JavaScript：影像用 SVG 裁切、連結用錨點，沒有程式也看得到全部內容；
 * 程式只加上放大、篩選與列印。每張照片只內嵌一次，各張影像用 <use> 引用。
 */

export interface ReportPhoto { jpeg: Buffer; width: number; height: number }

export interface ReportItem {
  kind: 'credit' | 'deduction';
  point: string;
  points: number;
  /** photo 是 ReportInput.photos 的索引。 */
  region: Region | null;
  correction: { original_point: string; original_points: number; reason: string } | null;
}

interface QuestionBase { number: number; question: string; score: number | null; max_score: number }
export type ReportQuestion =
  | (QuestionBase & { type: 'choice'; picked: number[] })
  | (QuestionBase & {
      type: 'essay';
      /** 老師改過分數時 AI 原本給的分數。 */
      first_score: number | null;
      student_answer: string;
      comment: string;
      photos: number[];
      items: ReportItem[];
    });

export interface ReportInput {
  language: AppLanguage;
  title: string;
  student_id: string;
  student_name: string;
  submitted_at: string;
  choice: { score: number; max: number } | null;
  essay: { score: number; max: number };
  questions: ReportQuestion[];
  photos: ReportPhoto[];
}

const TEXT = {
  'zh-TW': {
    studentId: '學號', name: '姓名', submitted: '作答時間', total: '總分', choice: '選擇題', essay: '問答題', question: (n: number) => `第 ${n} 題`,
    credit: '得分', deduction: '扣分', points: (kind: string, n: number) => (n === 0 ? (kind === 'credit' ? '不給分' : '不扣分') : `${kind === 'credit' ? '+' : '−'}${n} 分`),
    corrected: '老師修正', was: '原本', reason: '理由', firstScore: (n: number) => `原評 ${n} 分，經老師修正`, comment: '總評', transcript: '辨識出的作答文字', noItems: '這一題沒有逐項評分。',
    pages: '作答照片', page: (n: number) => `第 ${n} 張`, noPhoto: '沒有標出位置', ungraded: '未評分', blank: '未作答', all: '全部', print: '列印', close: '關閉', zoom: '點一下看整張照片',
  },
  en: {
    studentId: 'Student ID', name: 'Name', submitted: 'Submitted', total: 'Total', choice: 'Multiple choice', essay: 'Written', question: (n: number) => `Question ${n}`,
    credit: 'Earned', deduction: 'Deducted', points: (kind: string, n: number) => (n === 0 ? (kind === 'credit' ? 'no credit' : 'no deduction') : `${kind === 'credit' ? '+' : '−'}${n}`),
    corrected: 'Corrected by teacher', was: 'Originally', reason: 'Reason', firstScore: (n: number) => `first graded ${n}, then corrected by the teacher`, comment: 'Comment', transcript: 'Answer as transcribed', noItems: 'This question has no itemised grading.',
    pages: 'Answer photos', page: (n: number) => `Page ${n}`, noPhoto: 'no location marked', ungraded: 'not graded', blank: 'blank', all: 'All', print: 'Print', close: 'Close', zoom: 'Click to see the whole page',
  },
} satisfies Record<AppLanguage, unknown>;

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

let katexCss: string | null = null;
/** KaTeX 樣式，字型改成內嵌的 woff2。讀不到（例如打包後沒有 node_modules）時回空字串，公式改用 MathML。 */
function inlineKatexCss(): string {
  if (katexCss !== null) return katexCss;
  try {
    const file = createRequire(import.meta.url).resolve('katex/dist/katex.min.css');
    katexCss = fs.readFileSync(file, 'utf8').replace(/src:url\((fonts\/[^)]+\.woff2)\) format\("woff2"\)[^}]*/g, (_m, font: string) => {
      const data = fs.readFileSync(path.join(path.dirname(file), font)).toString('base64');
      return `src:url(data:font/woff2;base64,${data}) format("woff2")`;
    });
  } catch {
    katexCss = '';
  }
  return katexCss;
}

function renderMath(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, { throwOnError: false, displayMode, trust: false, output: inlineKatexCss() ? 'htmlAndMathml' : 'mathml' });
  } catch {
    return escapeHtml(tex);
  }
}

/** 題目、評語的 Markdown 子集：公式、粗體、行內碼與換行；其餘文字一律跳脫。 */
export function renderRichText(text: string): string {
  return text
    .split(/(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$)/)
    .map((part, i) => {
      if (i % 2 === 1) {
        const display = part.startsWith('$$') || part.startsWith('\\[');
        const trim = part.startsWith('$') && !part.startsWith('$$') ? 1 : 2;
        return renderMath(part.slice(trim, -trim), display);
      }
      return escapeHtml(part)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`\n]+)`/g, '<code>$1</code>')
        .replace(/\n/g, '<br>');
    })
    .join('');
}

const fmt = (n: number): string => String(Math.round(n * 100) / 100);
const px = (n: number): string => n.toFixed(1);

/** 影像裁切的範圍：圈選區域往外留一點，太窄時加寬，看得出是整頁的哪一段。 */
export function cropBox(region: Region, photo: { width: number; height: number }): { x: number; y: number; w: number; h: number } {
  const side = (from: number, to: number, size: number, pad: number, min: number): [number, number] => {
    const length = Math.min(size, Math.max((to - from) * size + pad * 2, min));
    const start = Math.min(Math.max(((from + to) / 2) * size - length / 2, 0), size - length);
    return [start, length];
  };
  const [x, w] = side(region.left, region.right, photo.width, photo.width * 0.04, photo.width * 0.6);
  const [y, h] = side(region.top, region.bottom, photo.height, photo.height * 0.02, photo.height * 0.1);
  return { x, y, w, h };
}

function markRect(region: Region, photo: { width: number; height: number }, kind: ReportItem['kind']): string {
  return `<rect class="mark ${kind}" x="${px(region.left * photo.width)}" y="${px(region.top * photo.height)}" width="${px((region.right - region.left) * photo.width)}" height="${px((region.bottom - region.top) * photo.height)}" rx="4"/>`;
}

const STYLE = `
:root{color-scheme:light;--ink:#1f2933;--muted:#62707d;--line:#d9dee3;--credit:#177245;--deduction:#c0262d;--fix:#5b3fb5}
*{box-sizing:border-box}
body{margin:0;background:#eef1f3;color:var(--ink);font:16px/1.65 system-ui,-apple-system,"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif}
main{max-width:860px;margin:0 auto;padding:20px 16px 60px}
section,header{background:#fff;border:1px solid var(--line);border-radius:8px;padding:18px 20px;margin-bottom:16px}
h1{font-size:22px;line-height:1.35;margin:0 0 8px}h2{font-size:18px;margin:0;flex:1}h3{font-size:15px;margin:18px 0 6px}
.who{display:flex;flex-wrap:wrap;gap:2px 22px;margin:0}.who div{display:flex;gap:6px}.who dt{color:var(--muted)}.who dd{margin:0;font-weight:600}
.totals{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 24px;margin:12px 0 0}.totals strong{font-size:26px}
.head{display:flex;align-items:baseline;gap:12px}.score{font-size:20px;font-weight:700;white-space:nowrap}.note,.muted{color:var(--muted);font-size:14px}
.question{margin:6px 0 14px;overflow-x:auto}
.choices{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:4px 18px;margin:10px 0 0;padding:0;list-style:none}
.choices li{display:flex;gap:8px;border-bottom:1px solid var(--line)}.choices span:last-child{margin-left:auto}
figure{margin:0 0 16px;border:2px solid var(--c);border-radius:6px;overflow:hidden;background:#fff;break-inside:avoid;scroll-margin:12px}
.credit{--c:var(--credit)}.deduction{--c:var(--deduction)}
figure svg{display:block;width:100%;height:auto;max-height:70vh;background:#f6f7f8}
figure .shot{display:block;cursor:zoom-in}
.mark{fill:none;stroke:var(--c);stroke-width:3;vector-effect:non-scaling-stroke}
figcaption{padding:10px 14px;border-top:2px solid var(--c);display:grid;grid-template-columns:auto 1fr;gap:2px 14px}
.points{color:var(--c);font-weight:700;font-size:20px;line-height:1.35;white-space:nowrap}.why{min-width:0;overflow-x:auto;overflow-y:hidden}
.id{color:var(--muted);font-size:13px}
.fix{grid-column:1/-1;margin-top:6px;padding:8px 12px;border-radius:4px;background:#f3f0fc;font-size:14px;overflow-x:auto}.fix b{color:var(--fix)}
details{margin-top:10px}summary{cursor:pointer;color:var(--muted)}.transcript{padding:8px 0 0;overflow-x:auto}
.page{margin:0 0 16px}.page svg{display:block;width:100%;height:auto;border:1px solid var(--line)}
.page a text{font:700 var(--fs)/1 system-ui,sans-serif;fill:#fff;text-anchor:middle;dominant-baseline:central}.page a rect.tag{fill:var(--c)}.lead{fill:none;stroke:var(--c);stroke-width:1.5;opacity:.55;vector-effect:non-scaling-stroke}
:target{outline:3px solid #e0a100;outline-offset:2px}
.tools{display:none;gap:8px;margin-top:14px;flex-wrap:wrap}.js .tools{display:flex}
button{font:inherit;font-size:14px;padding:4px 14px;border:1px solid var(--line);border-radius:6px;background:#fff;color:var(--ink);cursor:pointer}button[aria-pressed=true]{background:var(--ink);color:#fff}
button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #2f6fdb;outline-offset:2px}
body[data-show=credit] figure.deduction,body[data-show=deduction] figure.credit{display:none}
dialog{width:min(96vw,1100px);max-height:94vh;border:0;border-radius:8px;padding:12px;overflow:auto}dialog::backdrop{background:rgba(20,26,32,.7)}
dialog svg{display:block;width:100%;height:auto}dialog form{position:sticky;top:0;text-align:right;margin-bottom:8px}
@media print{body{background:#fff;font-size:12pt}main{max-width:none;padding:0}section,header{border:0;border-radius:0;padding:0 0 10pt}.js .tools{display:none}figure svg{max-height:45vh}.page{break-inside:avoid}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;

// 只加操作，不產生內容；開檔環境不執行程式時仍是完整的批改結果。
const SCRIPT = `
(function(){
var root=document.documentElement;root.classList.add('js');
document.querySelectorAll('[data-filter]').forEach(function(b){b.addEventListener('click',function(){
document.body.dataset.show=b.dataset.filter;document.querySelectorAll('[data-filter]').forEach(function(o){o.setAttribute('aria-pressed',String(o===b))})})});
document.getElementById('print').addEventListener('click',function(){window.print()});
var dialog=document.getElementById('zoom');if(!dialog.showModal)return;
document.querySelectorAll('.shot').forEach(function(a){a.addEventListener('click',function(e){
e.preventDefault();var svg=a.querySelector('svg').cloneNode(true);svg.setAttribute('viewBox',a.dataset.full);
var box=document.getElementById('zoom-body');box.replaceChildren(svg);box.className=a.closest('figure').className;dialog.showModal();
var m=svg.querySelector('.mark');if(m)m.scrollIntoView({block:'center'})})});
dialog.addEventListener('click',function(e){if(e.target===dialog)dialog.close()});
})();
`;

export function renderEssayReport(input: ReportInput): string {
  const t = TEXT[input.language];
  const anchor = (question: number, item: number): string => `q${question}-${item + 1}`;
  const label = (question: number, item: number): string => `${question}-${item + 1}`;

  const figure = (q: Extract<ReportQuestion, { type: 'essay' }>, item: ReportItem, i: number): string => {
    // 沒有標出位置時，只有一張照片就放整張；好幾張時不猜是哪一張。
    const photoIndex = item.region?.photo ?? (q.photos.length === 1 ? q.photos[0]! : null);
    const photo = photoIndex === null ? undefined : input.photos[photoIndex];
    let shot = '';
    if (photo && photoIndex !== null) {
      const box = item.region ? cropBox(item.region, photo) : { x: 0, y: 0, w: photo.width, h: photo.height };
      shot =
        `<a class="shot" href="#page${photoIndex}" title="${t.zoom}" data-full="0 0 ${photo.width} ${photo.height}">` +
        `<svg viewBox="${px(box.x)} ${px(box.y)} ${px(box.w)} ${px(box.h)}" role="img" aria-label="${t.question(q.number)} ${label(q.number, i)}"><use href="#photo${photoIndex}"/>${item.region ? markRect(item.region, photo, item.kind) : ''}</svg></a>`;
    }
    const c = item.correction;
    return (
      `<figure class="${item.kind}" id="${anchor(q.number, i)}">${shot}<figcaption>` +
      `<span class="points">${t.points(item.kind, item.points)}</span><div class="why">${renderRichText(item.point)}</div>` +
      `<span class="id">${label(q.number, i)}</span><span class="id">${t[item.kind]}${item.region ? '' : ` · ${t.noPhoto}`}</span>` +
      (c
        ? `<div class="fix"><b>${t.corrected}</b> ${t.was}: ${t.points(item.kind, c.original_points)}${c.original_point === item.point ? '' : ` ${renderRichText(c.original_point)}`}${c.reason ? `<br>${t.reason}: ${renderRichText(c.reason)}` : ''}</div>`
        : '') +
      '</figcaption></figure>'
    );
  };

  const essays = input.questions.filter((q): q is Extract<ReportQuestion, { type: 'essay' }> => q.type === 'essay');
  const choices = input.questions.filter((q): q is Extract<ReportQuestion, { type: 'choice' }> => q.type === 'choice');

  const essayHtml = essays
    .map(
      (q) =>
        `<section><div class="head"><h2>${t.question(q.number)}</h2><span class="score">${q.score === null ? t.ungraded : fmt(q.score)} / ${fmt(q.max_score)}</span></div>` +
        (q.first_score === null ? '' : `<div class="note">${t.firstScore(q.first_score)}</div>`) +
        `<div class="question">${renderRichText(q.question)}</div>` +
        (q.items.map((item, i) => figure(q, item, i)).join('') || `<p class="muted">${t.noItems}</p>`) +
        (q.comment ? `<h3>${t.comment}</h3><div class="question">${renderRichText(q.comment)}</div>` : '') +
        (q.student_answer ? `<details><summary>${t.transcript}</summary><div class="transcript">${renderRichText(q.student_answer)}</div></details>` : '') +
        '</section>',
    )
    .join('');

  const pagesHtml = input.photos
    .map((photo, index) => {
      const size = photo.width * 0.026;
      const tagHeight = size * 1.5;
      const found = essays
        .flatMap((q) => q.items.map((item, i) => ({ q, item, i, region: item.region })))
        .filter((m): m is typeof m & { region: Region } => m.region?.photo === index)
        .sort((a, b) => a.region.top - b.region.top);
      const tagWidth = size * (Math.max(3, ...found.map((m) => label(m.q.number, m.i).length)) * 0.6 + 0.8);
      const step = tagHeight * 1.15;
      // 編號放在照片左邊加出來的空白，不蓋住學生寫的字；位置相近的往下錯開，超出底部時整排往上推。
      const ys: number[] = [];
      for (const m of found) ys.push(Math.max(m.region.top * photo.height, (ys.at(-1) ?? -step) + step));
      for (let i = ys.length - 1, limit = photo.height - tagHeight; i >= 0; i--, limit -= step) ys[i] = Math.min(ys[i]!, limit);
      const gutter = found.length > 0 ? tagWidth + size : 0;
      // 引線停在最左邊那個框的左緣，不劃過手寫字。
      const leadEnd = Math.min(1, ...found.map((m) => m.region.left)) * photo.width;
      const marks = found.map(({ q, item, i, region }, n) => {
        const y = ys[n]!;
        const middle = ((region.top + region.bottom) / 2) * photo.height;
        return (
          `<a class="${item.kind}" href="#${anchor(q.number, i)}"><path class="lead" d="M${px(tagWidth - gutter)} ${px(y + tagHeight / 2)}L${px(leadEnd)} ${px(middle)}"/>${markRect(region, photo, item.kind)}` +
          `<rect class="tag" x="${px(-gutter)}" y="${px(y)}" width="${px(tagWidth)}" height="${px(tagHeight)}" rx="3"/><text x="${px(tagWidth / 2 - gutter)}" y="${px(y + tagHeight / 2)}">${label(q.number, i)}</text></a>`
        );
      });
      return `<div class="page" id="page${index}"><h3>${t.page(index + 1)}</h3><svg viewBox="${px(-gutter)} 0 ${px(photo.width + gutter)} ${photo.height}" style="--fs:${px(size)}px"><use href="#photo${index}"/>${marks.join('')}</svg></div>`;
    })
    .join('');

  const choiceHtml =
    input.choice && choices.length > 0
      ? `<section><div class="head"><h2>${t.choice}</h2><span class="score">${fmt(input.choice.score)} / ${fmt(input.choice.max)}</span></div><ul class="choices">` +
        choices.map((q) => `<li><span>${t.question(q.number)}</span><span>${q.picked.length > 0 ? [...q.picked].sort((a, b) => a - b).map((i) => 'ABCDEFGH'[i] ?? '?').join('') : t.blank}</span><span>${fmt(q.score ?? 0)} / ${fmt(q.max_score)}</span></li>`).join('') +
        '</ul></section>'
      : '';

  const body = choiceHtml + essayHtml;
  const css = body.includes('class="katex') ? inlineKatexCss() : '';
  const total = (input.choice?.score ?? 0) + input.essay.score;
  const max = (input.choice?.max ?? 0) + input.essay.max;
  const submitted = new Date(input.submitted_at);
  const row = (name: string, value: string): string => (value ? `<div><dt>${name}</dt><dd>${escapeHtml(value)}</dd></div>` : '');

  return `<!DOCTYPE html>
<html lang="${input.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${escapeHtml([input.title, input.student_id, input.student_name].filter(Boolean).join(' '))}</title>
<style>${css}${STYLE}</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>${input.photos.map((p, i) => `<image id="photo${i}" width="${p.width}" height="${p.height}" href="data:image/jpeg;base64,${p.jpeg.toString('base64')}"/>`).join('')}</defs></svg>
<main>
<header><h1>${escapeHtml(input.title)}</h1>
<dl class="who">${row(t.studentId, input.student_id)}${row(t.name, input.student_name)}${row(t.submitted, Number.isNaN(submitted.getTime()) ? '' : submitted.toLocaleString(input.language === 'en' ? 'en-US' : 'zh-TW', { dateStyle: 'medium', timeStyle: 'short' }))}</dl>
<div class="totals"><span>${t.total} <strong>${fmt(total)}</strong> / ${fmt(max)}</span>${input.choice ? `<span class="muted">${t.choice} ${fmt(input.choice.score)} / ${fmt(input.choice.max)}</span><span class="muted">${t.essay} ${fmt(input.essay.score)} / ${fmt(input.essay.max)}</span>` : ''}</div>
<div class="tools"><button type="button" data-filter="all" aria-pressed="true">${t.all}</button><button type="button" data-filter="deduction" aria-pressed="false">${t.deduction}</button><button type="button" data-filter="credit" aria-pressed="false">${t.credit}</button><button type="button" id="print">${t.print}</button></div>
</header>
${body}
${pagesHtml ? `<section><h2>${t.pages}</h2>${pagesHtml}</section>` : ''}
</main>
<dialog id="zoom"><form method="dialog"><button>${t.close}</button></form><div id="zoom-body"></div></dialog>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
