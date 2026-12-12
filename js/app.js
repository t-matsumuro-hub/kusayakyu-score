/* 起動処理。データを読み込み、画面を登録してから最初の画面を描く。 */

import { loadAll, state } from './store.js';
import { requestPersistence } from './db.js';
import {
  registerScreens, go, initChrome, rerender, setTabResolver, setTabLabeler
} from './ui/router.js';
import { toast, keepAwake, reacquireWakeLock } from './ui/common.js';
import { backupWarning, exportAllFile } from './backup.js';

import playersScreen from './ui/players.js';
import { gamesScreen, gameDetailScreen } from './ui/games.js';
import lineupScreen from './ui/lineup.js';
import scoreScreen from './ui/score.js';
import statsScreen from './ui/stats.js';
import settingsScreen from './ui/settings.js';
import { personalScreen, personalGameScreen, personalStatsScreen, personalMonthlyScreen } from './ui/personal.js';
import helpScreen from './ui/help.js';

async function boot() {
  try {
    await loadAll();
  } catch (err) {
    document.getElementById('view').innerHTML =
      `<div class="empty">データベースを開けませんでした。<br>
       プライベートブラウズを解除するか、ブラウザを変えてお試しください。<br>
       <span class="tiny">${String(err && err.message || err)}</span></div>`;
    return;
  }

  registerScreens({
    games: gamesScreen,
    gameDetail: gameDetailScreen,
    lineup: lineupScreen,
    score: scoreScreen,
    players: playersScreen,
    stats: statsScreen,
    settings: settingsScreen,
    personal: personalScreen,
    personalGame: personalGameScreen,
    personalStats: personalStatsScreen,
    personalMonthly: personalMonthlyScreen,
    help: helpScreen
  });

  // モードによって「試合」タブと「成績」タブの中身を差し替える
  const isPersonal = () => state.settings.appMode === 'personal';
  setTabResolver((tab) => {
    if (tab === 'games') return isPersonal() ? 'personal' : 'games';
    if (tab === 'stats') return isPersonal() ? 'personalStats' : 'stats';
    return tab;
  });
  setTabLabeler((tab) => {
    if (tab === 'games') return isPersonal() ? '個人' : '試合';
    return null;
  });

  initChrome();
  await go(isPersonal() ? 'personal' : 'games', {}, { resetTo: true });

  // 記録があるのに永続化されていない場合だけ、そっと要求する
  if (state.games.length || state.players.length) requestPersistence();

  await refreshBackupBanner();
  registerSW();

  // アプリに戻ってきたら画面の常時点灯を取り直す
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      reacquireWakeLock(state.settings.keepAwake);
      refreshBackupBanner();
    } else {
      keepAwake(false);
    }
  });
}

/* ---------------- 未バックアップの警告バナー ---------------- */

export async function refreshBackupBanner() {
  const el = document.getElementById('backup-banner');
  const warn = await backupWarning();
  if (!warn) { el.hidden = true; el.innerHTML = ''; return; }

  el.hidden = false;
  el.innerHTML = `<span>⚠ ${warn.message}</span>
    <button class="btn" data-banner-export>書き出す</button>`;
  el.querySelector('[data-banner-export]').onclick = async () => {
    await exportAllFile();
    await refreshBackupBanner();
  };
}

/* ---------------- Service Worker ---------------- */

// sw.js の PREFIX と揃える
const CACHE_PREFIX = 'bbscore-';

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;

  // 開発時に ?nosw を付けると、オフライン用キャッシュを無効にして常に最新を読む
  if (new URLSearchParams(location.search).has('nosw')) {
    // 同じオリジンに他のPWAもあるため、自分の登録とキャッシュだけを対象にする
    const scope = new URL('./', location.href).href;
    navigator.serviceWorker.getRegistrations()
      .then((rs) => Promise.all(rs.filter((r) => r.scope === scope).map((r) => r.unregister())))
      .then(() => caches.keys())
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => caches.delete(k))))
      .catch(() => {});
    return;
  }

  // updateViaCache:'all' で sw.js 自体もブラウザのキャッシュに従わせる。
  // 起動のたびに sw.js を取りに行かなくなり、モバイル通信量を抑えられる。
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'all' }).catch(() => {
    // オフライン対応が効かないだけなので、失敗しても続行する
  });
  // キャッシュが欠けていれば補充させる（揃っていれば通信しない）
  navigator.serviceWorker.ready.then((reg) => reg.active.postMessage('refill')).catch(() => {});
}

/**
 * 手動で更新を確認する。
 * 通信量を抑えるため自動では取りに行かないので、
 * Wi-Fi のときに設定画面から実行してもらう想定。
 */
export async function checkForUpdate() {
  if (!('serviceWorker' in navigator)) return { supported: false };
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return { supported: false };
  await reg.update();
  // 新しい版が待機していれば、それに切り替えて再読み込みする
  const waiting = reg.waiting || reg.installing;
  if (!waiting) return { supported: true, updated: false };
  await new Promise((resolve) => {
    if (waiting.state === 'installed') return resolve();
    waiting.addEventListener('statechange', () => {
      if (waiting.state === 'installed' || waiting.state === 'activated') resolve();
    });
    setTimeout(resolve, 8000);
  });
  waiting.postMessage('skipWaiting');
  return { supported: true, updated: true };
}

/* ---------------- 想定外のエラーを握りつぶさず知らせる ---------------- */

window.addEventListener('error', (e) => {
  console.error(e.error || e.message);
  toast('エラーが発生しました', { danger: true });
});
window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  toast('処理に失敗しました', { danger: true });
});

boot();
