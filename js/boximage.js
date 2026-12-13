/* 1試合の結果表を PNG 画像にする。
   LINE では HTML ファイルを送れないため、写真として送れる画像を用意する。
   外部ライブラリを使わず、結果表のデータ（buildBox）から canvas に直接描く。
   受け取った人の端末設定に左右されないよう、配色はライトテーマ固定。 */

import { buildBox } from './boxscore.js';
import { formatDate, totalRuns, gameOutcome, OUTCOME_LABEL } from './model.js';

const FONT = '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", Meiryo, sans-serif';
const C = {
  bg: '#f4f6f8', card: '#ffffff', line: '#c9d2da', text: '#14181c', muted: '#5b6874',
  accent: '#0f5132', soft: '#e8f2ec', hit: '#c0392b'
};
const PAD = 16;          // 画像の外周
const CELL_X = 7;        // セルの左右の余白
const ROW_H = 26;        // 1行の高さ（1段ぶん）
const LINE_H = 17;       // セル内で打席が複数あるときの行送り
const FS = 13;           // 本文の文字サイズ
const FS_HEAD = 12;      // 見出し行の文字サイズ

const BAT_COLS = [
  ['AB', '打数'], ['R', '得点'], ['H', '安打'], ['RBI', '打点'], ['SO', '三振'],
  ['BB', '四球'], ['HBP', '死球'], ['SH', '犠打'], ['SB', '盗塁'], ['E', '失策'], ['HR', '本塁打']
];

/**
 * 表の定義を作る。セルは文字列か、色付きの複数行 [{text, kind}]。
 * cols: [{label, align}], rows: [{cells, bold, soft}]
 */
function lineTable(box) {
  const ls = box.linescore;
  return {
    cols: [{ label: '', align: 'left' },
      ...Array.from({ length: ls.innings }, (_, i) => ({ label: String(i + 1) })),
      { label: '計', soft: true }, { label: '安', soft: true }, { label: '失', soft: true }],
    rows: ls.rows.map((r) => ({
      cells: [r.name, ...r.cells, String(r.R), String(r.H), String(r.E)],
      boldCols: [0, ls.innings + 1]
    }))
  };
}

function batTable(rows, innings, { showAvg, orderLabel }) {
  const total = {};
  for (const [k] of BAT_COLS) total[k] = rows.reduce((s, r) => s + (r.stats[k] || 0), 0);
  const cols = [
    { label: '位置', muted: true }, { label: '選手名', align: 'left' },
    ...(showAvg ? [{ label: '打率' }] : []),
    ...BAT_COLS.map(([, l]) => ({ label: l })),
    ...Array.from({ length: innings }, (_, i) => ({ label: `${i + 1}回`, inning: true }))
  ];
  const body = rows.map((r) => ({
    cells: [
      orderLabel ? `${r.order}番` : r.pos, r.name || '',
      ...(showAvg ? [r.avg] : []),
      ...BAT_COLS.map(([k]) => String(r.stats[k] || 0)),
      ...r.cells.map((list) => list)
    ]
  }));
  body.push({
    total: true,
    cells: ['', '計', ...(showAvg ? [''] : []), ...BAT_COLS.map(([k]) => String(total[k])),
      ...Array.from({ length: innings }, () => '')]
  });
  return { cols, rows: body };
}

function pitchTable(rows) {
  const cols = ['投手', '', '防御率', '投球回', '投球数', '打者', '被安打', '被本塁打', '奪三振', '与四球', '与死球', '失点', '自責点']
    .map((label, i) => ({ label, align: i === 0 ? 'left' : 'center' }));
  return {
    cols,
    rows: rows.map((p) => ({
      cells: [p.name, p.decision, p.era, p.ip, p.pitches, p.BF, p.H, p.HR, p.SO, p.BB, p.HBP, p.R, p.ER].map(String),
      redCols: [1]
    }))
  };
}

/* ---------------- 寸法の計算と描画 ---------------- */

function font(ctx, size, bold = false) {
  ctx.font = `${bold ? '700' : '400'} ${size}px ${FONT}`;
}

const lines = (cell) => (Array.isArray(cell) ? cell : [{ text: cell == null ? '' : String(cell) }]);

/** 各列の幅と各行の高さを測る */
function measure(ctx, t) {
  const widths = t.cols.map((c) => { font(ctx, FS_HEAD, true); return ctx.measureText(c.label).width; });
  const heights = t.rows.map(() => ROW_H);
  t.rows.forEach((r, ri) => {
    r.cells.forEach((cell, ci) => {
      const ls = lines(cell);
      for (const l of ls) {
        font(ctx, t.cols[ci]?.inning ? FS - 1 : FS, true);
        widths[ci] = Math.max(widths[ci], ctx.measureText(l.text).width);
      }
      if (ls.length > 1) heights[ri] = Math.max(heights[ri], 8 + ls.length * LINE_H);
    });
  });
  t.widths = widths.map((w, i) => Math.ceil(w) + CELL_X * 2 + (t.cols[i].inning ? 6 : 0));
  t.heights = heights;
  t.w = t.widths.reduce((a, b) => a + b, 0);
  t.h = ROW_H + heights.reduce((a, b) => a + b, 0);
  return t;
}

function drawTable(ctx, t, x, y) {
  // カード
  roundRect(ctx, x, y, t.w, t.h, 10, C.card, C.line);
  ctx.save();
  roundClip(ctx, x, y, t.w, t.h, 10);

  // 見出し行
  ctx.fillStyle = C.soft;
  ctx.fillRect(x, y, t.w, ROW_H);
  let cx = x;
  t.cols.forEach((c, i) => {
    font(ctx, FS_HEAD, true);
    ctx.fillStyle = C.muted;
    text(ctx, c.label, cx, y, t.widths[i], ROW_H, c.align);
    cx += t.widths[i];
  });

  // 本体
  let cy = y + ROW_H;
  t.rows.forEach((r, ri) => {
    const h = t.heights[ri];
    if (r.total) { ctx.fillStyle = C.soft; ctx.fillRect(x, cy, t.w, h); }
    hline(ctx, x, cy, t.w);
    cx = x;
    r.cells.forEach((cell, ci) => {
      const col = t.cols[ci];
      if (col.soft) { ctx.fillStyle = C.soft; ctx.fillRect(cx, cy, t.widths[ci], h); }
      const ls = lines(cell);
      const startY = cy + (h - ls.length * (ls.length > 1 ? LINE_H : ROW_H)) / 2;
      ls.forEach((l, li) => {
        const bold = r.total || l.kind === 'hit' || l.kind === 'hr' || (r.boldCols || []).includes(ci);
        font(ctx, col.inning ? FS - 1 : FS, bold);
        ctx.fillStyle = l.kind === 'hit' || l.kind === 'hr' || (r.redCols || []).includes(ci) ? C.hit
          : l.kind === 'walk' || col.muted ? C.muted : C.text;
        const lh = ls.length > 1 ? LINE_H : ROW_H;
        text(ctx, l.text, cx, startY + li * lh, t.widths[ci], lh, col.align);
      });
      cx += t.widths[ci];
    });
    cy += h;
  });
  ctx.restore();
}

function text(ctx, s, x, y, w, h, align = 'center') {
  ctx.textBaseline = 'middle';
  if (align === 'left') { ctx.textAlign = 'left'; ctx.fillText(s, x + CELL_X, y + h / 2); }
  else { ctx.textAlign = 'center'; ctx.fillText(s, x + w / 2, y + h / 2); }
}

function hline(ctx, x, y, w) {
  ctx.fillStyle = C.line;
  ctx.fillRect(x, y, w, 1);
}

function roundPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function roundRect(ctx, x, y, w, h, r, fill, stroke) {
  roundPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function roundClip(ctx, x, y, w, h, r) {
  roundPath(ctx, x, y, w, h, r);
  ctx.clip();
}

/** 長いメモを幅に合わせて折り返す */
function wrap(ctx, s, maxW) {
  const out = [];
  for (const para of String(s).split(/\r?\n/)) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; }
      else line += ch;
    }
    out.push(line);
  }
  return out;
}

/**
 * 結果表の画像を作る。
 * @returns {Promise<Blob>} PNG
 */
export async function buildGameImage(g, ctxData = {}) {
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  const box = buildBox(g, ctxData);
  const eraIn = (ctxData.settings && ctxData.settings.eraInnings) || 9;
  const oc = gameOutcome(g);

  // セクション：見出し＋表
  const sections = [{ title: null, table: lineTable(box) }];
  if (box.our.length) {
    sections.push({ title: `${box.names.our} 打撃成績`, table: batTable(box.our, box.innings, { showAvg: true }),
      note: '打率はこの試合までのシーズン成績。赤字は安打。' });
  }
  if (box.pitchers.length) {
    sections.push({ title: `${box.names.our} 投手成績`, table: pitchTable(box.pitchers),
      note: `防御率はこの試合までのシーズン成績（${eraIn}回換算）。` });
  }
  if (box.opp.length) {
    sections.push({ title: `${box.names.opp} 打撃成績`, table: batTable(box.opp, box.innings, { showAvg: false, orderLabel: true }) });
  }

  // 寸法を測ってから描く
  const probe = document.createElement('canvas').getContext('2d');
  for (const s of sections) measure(probe, s.table);
  const headTitle = `${box.names.our} ${totalRuns(g, 'our')} - ${totalRuns(g, 'opp')} ${box.names.opp}`;
  font(probe, 26, true);
  const headW = probe.measureText(headTitle).width + 120;
  const width = Math.ceil(Math.max(420, headW, ...sections.map((s) => s.table.w)) + PAD * 2);

  font(probe, FS);
  const memoLines = g.memo ? wrap(probe, g.memo, width - PAD * 2 - 24) : [];

  const HEAD_H = 78;
  let height = PAD + HEAD_H + 12;
  for (const s of sections) {
    if (s.title) height += 34;
    height += s.table.h;
    if (s.note) height += 22;
    height += 6;
  }
  if (memoLines.length) height += 34 + memoLines.length * 20 + 20;
  height += 30 + PAD;

  // 高解像度で描く（LINE で拡大しても読めるように）
  const scale = Math.min(2, 4000 / width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, width, height);

  // ヘッダー（日付・スコア・勝敗）
  let y = PAD;
  roundRect(ctx, PAD, y, width - PAD * 2, HEAD_H, 12, C.accent);
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  font(ctx, 13);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`${formatDate(g.date)}${g.time ? ' ' + g.time : ''}${g.venue ? ' ・ ' + g.venue : ''}`, PAD + 14, y + 24);
  ctx.fillStyle = '#ffffff';
  font(ctx, 26, true);
  ctx.fillText(headTitle, PAD + 14, y + 60);
  if (oc) {
    const tw = ctx.measureText(headTitle).width;
    font(ctx, 14, true);
    const label = OUTCOME_LABEL[oc];
    const bw = ctx.measureText(label).width + 18;
    roundRect(ctx, PAD + 14 + tw + 12, y + 40, bw, 26, 13, 'rgba(255,255,255,.22)');
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, PAD + 14 + tw + 12 + bw / 2, y + 53);
  }
  y += HEAD_H + 12;

  for (const s of sections) {
    if (s.title) {
      ctx.fillStyle = C.accent;
      ctx.fillRect(PAD, y + 10, 4, 18);
      ctx.fillStyle = C.text;
      font(ctx, 15, true);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.title, PAD + 12, y + 19);
      y += 34;
    }
    drawTable(ctx, s.table, PAD, y);
    y += s.table.h;
    if (s.note) {
      ctx.fillStyle = C.muted;
      font(ctx, 12);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.note, PAD + 2, y + 12);
      y += 22;
    }
    y += 6;
  }

  if (memoLines.length) {
    ctx.fillStyle = C.accent;
    ctx.fillRect(PAD, y + 10, 4, 18);
    ctx.fillStyle = C.text;
    font(ctx, 15, true);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('メモ', PAD + 12, y + 19);
    y += 34;
    const mh = memoLines.length * 20 + 16;
    roundRect(ctx, PAD, y, width - PAD * 2, mh, 10, C.card, C.line);
    font(ctx, FS);
    ctx.fillStyle = C.text;
    memoLines.forEach((l, i) => ctx.fillText(l, PAD + 12, y + 18 + i * 20));
    y += mh + 4;
  }

  ctx.fillStyle = C.muted;
  font(ctx, 11);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`草野球スコア　${new Date().toLocaleString('ja-JP')} 作成`, width / 2, height - PAD - 8);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像を作れませんでした'))), 'image/png'));
}
