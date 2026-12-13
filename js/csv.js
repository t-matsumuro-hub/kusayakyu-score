/* 成績の CSV 書き出し。
   Excel・Numbers・Google スプレッドシートで開けるよう、
   UTF-8（BOM 付き）・CRLF 改行・カンマ区切りで出す。
   BOM が無いと Windows の Excel で日本語が文字化けするため付ける。 */

import { state, linkedPersonal } from './store.js';
import {
  aggregate, aggregatePitching, aggregateFielding, seasonsOf, rates, pitchRates, formatIP,
  aggregatePlayerAll, aggregatePersonal, playedIn, personalLinkStatus, personalSideGames,
  gameBatting, gamePitching, personalBatting, personalPitching
} from './stats.js';
import { seasonOf, totalRuns, gameOutcome, OUTCOME_LABEL, POSITION_BY_CODE } from './model.js';
import { shareOrDownload } from './backup.js';
import { buildBox } from './boxscore.js';

/* ---------------- CSV の組み立て ---------------- */

function cell(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCSV(rows) {
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** 率は数値のまま小数で出す（表計算ソフトで計算に使えるように）。分母 0 は空欄。 */
const dec = (v, digits = 3) => (v == null || !isFinite(v) ? '' : v.toFixed(digits));

function safeName(s) {
  return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30);
}

async function save(rows, filename) {
  return shareOrDownload(toCSV(rows), filename, 'text/csv', filename);
}

const eraIn = () => state.settings.eraInnings || 9;
const playerOf = (id) => state.players.find((p) => p.id === id);

/* ---------------- 列の定義 ---------------- */

const BAT_HEAD = [
  '試合', '打席', '打数', '安打', '単打', '二塁打', '三塁打', '本塁打', '塁打', '打点', '得点',
  '四球', '敬遠', '死球', '三振', '犠打', '犠飛', '併殺打', '三重殺打', '盗塁', '盗塁死', '失策',
  '打率', '出塁率', '長打率', 'OPS'
];

function batCells(b, games = b.G) {
  const rt = rates(b);
  return [
    games, b.PA, b.AB, b.H, b.H1, b.H2, b.H3, b.HR, b.TB, b.RBI, b.R,
    b.BB, b.IBB, b.HBP, b.SO, b.SH, b.SF, b.GIDP, b.GITP || 0, b.SB, b.CS, b.E,
    dec(rt.avg), dec(rt.obp), dec(rt.slg), dec(rt.ops)
  ];
}

const PITCH_HEAD = [
  '登板', '投球回', 'アウト数', '打者', '被安打', '被本塁打', '奪三振', '与四球', '与死球',
  '失点', '自責点', '勝', '敗', 'セーブ', '防御率', 'WHIP', '被打率'
];

function pitchCells(p, games = p.G) {
  const rt = pitchRates(p, eraIn());
  return [
    games, formatIP(p.outs), p.outs, p.BF, p.H, p.HR, p.SO, p.BB, p.HBP,
    p.R, p.ER, p.W, p.L, p.SV, dec(rt.era, 2), dec(rt.whip, 2), dec(rt.avg)
  ];
}

/* ---------------- チームの成績 ---------------- */

/** 期間の指定：null=通算, 数値=その年度, 'each'=全年度を年度別に並べる */
function periods(period) {
  if (period === 'each') return seasonsOf(state.games, state.players, linkedPersonal());
  return [period];
}
const periodLabel = (s) => (s == null ? '通算' : `${s}年`);
const periodFile = (period) => (period === 'each' ? '年度別' : period == null ? '通算' : `${period}年`);

function teamBattingRows(period) {
  const rows = [['期間', '選手', '背番号', ...BAT_HEAD]];
  for (const s of periods(period)) {
    const map = aggregate(state.games, state.players, { season: s, personal: linkedPersonal() });
    const list = [...map]
      .map(([pid, e]) => ({ p: playerOf(pid), b: e.bat }))
      .filter((x) => x.p && (x.b.PA > 0 || x.b.G > 0))
      .sort((a, b) => b.b.PA - a.b.PA);
    for (const { p, b } of list) rows.push([periodLabel(s), p.name, p.number, ...batCells(b)]);
  }
  return rows;
}

function teamPitchingRows(period) {
  const rows = [['期間', '投手', '背番号', ...PITCH_HEAD]];
  for (const s of periods(period)) {
    const map = aggregatePitching(state.games, state.players, { season: s, personal: linkedPersonal() });
    const list = [...map]
      .map(([pid, p]) => ({ pl: playerOf(pid), p }))
      .filter((x) => x.pl && (x.p.outs > 0 || x.p.BF > 0))
      .sort((a, b) => b.p.outs - a.p.outs);
    for (const { pl, p } of list) rows.push([periodLabel(s), pl.name, pl.number, ...pitchCells(p)]);
  }
  return rows;
}

function teamFieldingRows(period) {
  const posCodes = Object.keys(POSITION_BY_CODE);
  const rows = [['期間', '選手', '背番号', '失策', '捕球', '送球', 'その他',
    ...posCodes.map((c) => `${POSITION_BY_CODE[c].label}失策`)]];
  for (const s of periods(period)) {
    const map = aggregateFielding(state.games, state.players, { season: s, personal: linkedPersonal() });
    const list = [...map]
      .map(([pid, f]) => ({ p: playerOf(pid), f }))
      .filter((x) => x.p && x.f.E > 0)
      .sort((a, b) => b.f.E - a.f.E);
    for (const { p, f } of list) {
      rows.push([periodLabel(s), p.name, p.number, f.E, f.catch, f.throw, f.other,
        ...posCodes.map((c) => (f.byPos && f.byPos[c]) || 0)]);
    }
  }
  return rows;
}

function teamGamesRows(period) {
  const rows = [['日付', '開始', '対戦相手', '球場', '先攻後攻', '結果', '得点', '失点', 'イニング', '状態']];
  const list = state.games
    .filter((g) => period == null || period === 'each' || seasonOf(g.date) === period)
    .slice()
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  for (const g of list) {
    const oc = gameOutcome(g);
    rows.push([g.date, g.time || '', g.opponent || '', g.venue || '', g.isHome ? '後攻' : '先攻',
      oc ? OUTCOME_LABEL[oc] : '', totalRuns(g, 'our'), totalRuns(g, 'opp'), g.innings,
      g.status === 'final' ? '確定' : '記録中']);
  }
  return rows;
}

export const TEAM_CSV = [
  { key: 'bat', label: '打撃成績', build: teamBattingRows },
  { key: 'pitch', label: '投手成績', build: teamPitchingRows },
  { key: 'field', label: '守備（失策）', build: teamFieldingRows },
  { key: 'games', label: '試合一覧', build: teamGamesRows }
];

export async function exportTeamCSV(key, period) {
  const t = TEAM_CSV.find((x) => x.key === key);
  const rows = t.build(period);
  const when = key === 'games' && period == null ? '全期間' : periodFile(period);
  return { result: await save(rows, `チーム${t.label.replace(/[（）]/g, '')}-${when}.csv`), count: rows.length - 1 };
}

/* ---------------- 個人の成績 ---------------- */

const linked = () => state.settings.linkPersonal !== false;
const sideGames = () => personalSideGames(state.games);

/** 個人成績画面と同じ規則で集計する */
function playerAgg(playerId, season, extra = {}) {
  if (!linked()) {
    return aggregatePersonal(state.personal.filter((r) => r.playerId === playerId), { season });
  }
  return aggregatePlayerAll(playerId, {
    games: sideGames(), personal: state.personal, players: state.players, season, ...extra
  });
}

function playerSeasonList(p) {
  const set = new Set();
  for (const r of state.personal) if (r.playerId === p.id) set.add(seasonOf(r.date));
  if (linked()) {
    for (const g of sideGames()) if (playedIn(g, p.id)) set.add(seasonOf(g.date));
    for (const r of p.legacy || []) set.add(Number(r.season));
  }
  return [...set].filter(Number.isFinite).sort((a, b) => a - b);
}

/** 年度別（打撃と投手を横に並べる） */
function personalYearRows(p) {
  const rows = [['年度', ...BAT_HEAD, ...PITCH_HEAD.map((h) => `投手_${h}`)]];
  const line = (label, agg) => [label, ...batCells(agg.bat, agg.games),
    ...(agg.pitchGames ? pitchCells(agg.pitch, agg.pitchGames) : PITCH_HEAD.map(() => ''))];
  for (const s of playerSeasonList(p)) rows.push(line(s, playerAgg(p.id, s)));
  rows.push(line('通算', playerAgg(p.id, null)));
  return rows;
}

/** 試合ごと（チームの試合と個人記録を日付順に） */
function personalGameRows(p) {
  const rows = [['日付', '対戦相手', '記録元', '集計', ...BAT_HEAD, ...PITCH_HEAD.map((h) => `投手_${h}`)]];
  const items = [];
  if (linked()) {
    for (const g of state.games) {
      if (!playedIn(g, p.id)) continue;
      const counted = sideGames().includes(g);
      const b = gameBatting(g).get(p.id);
      const pt = gamePitching(g).get(p.id);
      items.push({ date: g.date, opp: g.opponent, src: 'チーム', counted, b, pt });
    }
  }
  for (const r of state.personal.filter((x) => x.playerId === p.id)) {
    const counted = linked() ? personalLinkStatus(r, sideGames()).counted : true;
    items.push({ date: r.date, opp: r.opponent, src: '個人記録', counted, b: personalBatting(r), pt: personalPitching(r) });
  }
  items.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  for (const it of items) {
    const b = it.b;
    rows.push([it.date, it.opp || '', it.src, it.counted ? '数える' : '数えない',
      ...(b ? batCells(b, 1) : BAT_HEAD.map(() => '')),
      ...(it.pt ? pitchCells(it.pt, 1) : PITCH_HEAD.map(() => ''))]);
  }
  return rows;
}

/** 1年度の月別（年間で入れた過去成績は「月不明」） */
function personalMonthRows(p, season) {
  const rows = [['月', ...BAT_HEAD, ...PITCH_HEAD.map((h) => `投手_${h}`)]];
  const line = (label, agg) => [label, ...batCells(agg.bat, agg.games),
    ...(agg.pitchGames ? pitchCells(agg.pitch, agg.pitchGames) : PITCH_HEAD.map(() => ''))];
  const inMonth = (d, m) => seasonOf(d) === season && Number(String(d).slice(5, 7)) === m;
  for (let m = 1; m <= 12; m++) {
    const agg = linked()
      ? aggregatePlayerAll(p.id, {
        games: sideGames().filter((g) => inMonth(g.date, m)),
        personal: state.personal.filter((r) => inMonth(r.date, m)),
        players: state.players, includeLegacy: false
      })
      : aggregatePersonal(state.personal.filter((r) => r.playerId === p.id && inMonth(r.date, m)), {});
    if (agg.games > 0) rows.push(line(`${m}月`, agg));
  }
  if (linked()) {
    const leg = aggregatePlayerAll(p.id, { games: [], personal: [], players: state.players, season });
    if (leg.legacyGames + leg.pitchGames > 0) rows.push(line('月不明', leg));
  }
  rows.push(line('年間', playerAgg(p.id, season)));
  return rows;
}

export async function exportPersonalCSV(p, kind, season = null) {
  const rows = kind === 'year' ? personalYearRows(p)
    : kind === 'game' ? personalGameRows(p)
      : personalMonthRows(p, season);
  const label = kind === 'year' ? '年度別' : kind === 'game' ? '試合別' : `${season}年月別`;
  return { result: await save(rows, `個人成績-${safeName(p.name)}-${label}.csv`), count: rows.length - 1 };
}

/* ---------------- 1試合の結果表（HTML と同じ並び） ---------------- */

const BOX_BAT = [
  ['AB', '打数'], ['R', '得点'], ['H', '安打'], ['RBI', '打点'], ['SO', '三振'],
  ['BB', '四球'], ['HBP', '死球'], ['SH', '犠打'], ['SB', '盗塁'], ['E', '失策'], ['HR', '本塁打']
];

function boxBatRows(rows, innings, { showAvg, orderLabel }) {
  const out = [['位置', '選手名', ...(showAvg ? ['打率'] : []), ...BOX_BAT.map(([, l]) => l),
    ...Array.from({ length: innings }, (_, i) => `${i + 1}回`)]];
  for (const r of rows) {
    out.push([orderLabel ? `${r.order}番` : r.pos, r.name || '', ...(showAvg ? [r.avg] : []),
      ...BOX_BAT.map(([k]) => r.stats[k] || 0),
      ...r.cells.map((list) => list.map((c) => c.text).join(' / '))]);
  }
  out.push(['', '計', ...(showAvg ? [''] : []),
    ...BOX_BAT.map(([k]) => rows.reduce((s, r) => s + (r.stats[k] || 0), 0))]);
  return out;
}

/** 試合結果の CSV。上から スコアボード・打撃・投手・相手打撃 を空行で区切って並べる */
export function buildGameCSV(g) {
  const box = buildBox(g, { games: state.games, players: state.players, settings: state.settings });
  const oc = gameOutcome(g);
  const ls = box.linescore;
  const rows = [
    ['日付', g.date || '', '球場', g.venue || '', '結果',
      `${box.names.our} ${totalRuns(g, 'our')} - ${totalRuns(g, 'opp')} ${box.names.opp}${oc ? ` ${OUTCOME_LABEL[oc]}` : ''}`],
    [],
    ['', ...Array.from({ length: ls.innings }, (_, i) => i + 1), '計', '安', '失'],
    ...ls.rows.map((r) => [r.name, ...r.cells, r.R, r.H, r.E])
  ];
  if (box.our.length) rows.push([], [`${box.names.our} 打撃成績`], ...boxBatRows(box.our, box.innings, { showAvg: true }));
  if (box.pitchers.length) {
    rows.push([], [`${box.names.our} 投手成績`],
      ['投手', '勝敗', '防御率', '投球回', '投球数', '打者', '被安打', '被本塁打', '奪三振', '与四球', '与死球', '失点', '自責点'],
      ...box.pitchers.map((p) => [p.name, p.decision, p.era, p.ip, p.pitches, p.BF, p.H, p.HR, p.SO, p.BB, p.HBP, p.R, p.ER]));
  }
  if (box.opp.length) {
    rows.push([], [`${box.names.opp} 打撃成績`], ...boxBatRows(box.opp, box.innings, { showAvg: false, orderLabel: true }));
  }
  if (g.memo) rows.push([], ['メモ', g.memo]);
  return toCSV(rows);
}
