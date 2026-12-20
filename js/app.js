// =========================================================================
// App 外殼：分頁切換、共用月份切換、備份還原、初始化
// =========================================================================
(function () {
  const VIEW_KEY = 'shop_active_view_v1';
  const VIEWS = {
    store: { panel: 'viewStore', btn: 'navBtnStore', title: '開店排班', activeCls: 'bg-amber-400 text-black shadow' },
    ot: { panel: 'viewOT', btn: 'navBtnOT', title: '預排加班', activeCls: 'bg-orange-400 text-black shadow' },
  };
  const INACTIVE_CLS = 'text-zinc-400 active:bg-white/5';
  let activeView = 'store';

  function renderHeader() {
    document.getElementById('headerMonthText').textContent = `${App.year}年${App.month}月`;
    const isCur = App.year === App.today.getFullYear() && App.month === App.today.getMonth() + 1;
    document.getElementById('btnToday').classList.toggle('hidden', isCur);
    document.getElementById('appTitle').textContent = VIEWS[activeView].title;
  }

  function renderActiveView() {
    renderHeader();
    if (activeView === 'ot') Overtime.render();
    else Store.render();
  }

  function switchView(view) {
    activeView = VIEWS[view] ? view : 'store';
    try { localStorage.setItem(VIEW_KEY, activeView); } catch (err) { /* ignore */ }
    Object.entries(VIEWS).forEach(([key, v]) => {
      const isActive = key === activeView;
      document.getElementById(v.panel).classList.toggle('hidden', !isActive);
      document.getElementById(v.btn).className =
        `py-2 rounded-lg text-xs font-extrabold transition ${isActive ? v.activeCls : INACTIVE_CLS}`;
    });
    renderActiveView();
    window.scrollTo(0, 0);
  }
  window.switchView = switchView;

  function shiftMonth(delta) {
    const next = Common.addMonths(App.year, App.month, delta);
    App.year = next.year;
    App.month = next.month;
    renderActiveView();
  }

  function syncHeaderOffset() {
    const header = document.getElementById('appHeader');
    const main = document.getElementById('appMain');
    if (header && main) main.style.paddingTop = `${header.offsetHeight + 14}px`;
  }

  // ---------------- 備份 / 還原（開店 + 加班 一起） ----------------
  function bindBackup() {
    document.getElementById('btnCopyBackup').addEventListener('click', () => {
      const payload = { app: 'shop-schedule', v: 2, store: Store.exportData(), overtime: Overtime.exportData() };
      Common.copyText(JSON.stringify(payload), '已複製備份碼！可貼到其他裝置或主畫面 App 還原');
    });
    document.getElementById('btnToggleRestore').addEventListener('click', () => {
      document.getElementById('restoreBox').classList.toggle('hidden');
    });
    document.getElementById('btnCancelRestore').addEventListener('click', () => {
      document.getElementById('restoreBox').classList.add('hidden');
      document.getElementById('restoreInput').value = '';
    });
    document.getElementById('btnConfirmRestore').addEventListener('click', () => {
      const raw = (document.getElementById('restoreInput').value || '').trim();
      if (!raw) {
        Common.showToast('請先貼上備份碼');
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') throw new Error('Invalid JSON');
        let msg;
        if (parsed.store || parsed.overtime) {
          if (parsed.store) Store.importData(parsed.store);
          if (parsed.overtime) Overtime.importData(parsed.overtime);
          msg = '已還原開店與加班資料！';
        } else if (parsed.leaveCounts || parsed.weekdayMap || parsed.monthResults) {
          // 舊版「預排加班工具」複製的備份碼
          Overtime.importData(parsed);
          msg = '已匯入舊版預排加班資料！';
        } else {
          throw new Error('Unknown backup');
        }
        document.getElementById('restoreBox').classList.add('hidden');
        document.getElementById('restoreInput').value = '';
        renderActiveView();
        Common.showToast(msg);
      } catch (err) {
        Common.showToast('備份碼格式不正確，請重新複製貼上');
      }
    });
  }

  function init() {
    try {
      Overtime.init();
      Store.init();
      window.onOvertimeChanged = () => {}; // 加班變動時，開店分頁切回來會重新計算

      document.getElementById('btnPrevMonth').addEventListener('click', () => shiftMonth(-1));
      document.getElementById('btnNextMonth').addEventListener('click', () => shiftMonth(1));
      document.getElementById('btnToday').addEventListener('click', () => {
        App.year = App.today.getFullYear();
        App.month = App.today.getMonth() + 1;
        renderActiveView();
      });
      document.getElementById('navBtnStore').addEventListener('click', () => switchView('store'));
      document.getElementById('navBtnOT').addEventListener('click', () => switchView('ot'));
      bindBackup();

      let saved = 'store';
      try { saved = localStorage.getItem(VIEW_KEY) || 'store'; } catch (err) { /* ignore */ }
      switchView(saved);
      syncHeaderOffset();
      window.addEventListener('resize', syncHeaderOffset);
    } catch (err) {
      console.error('排班 App 初始化失敗:', err);
    }
  }

  // ---------------- 版次顯示與新版偵測 ----------------
  function showVersion() {
    const el = document.getElementById('appVersion');
    if (el) el.textContent = `v${Common.APP_VERSION}`;
  }

  function checkForUpdate() {
    fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const latest = data && Number(data.version);
        if (!latest || latest <= Common.APP_VERSION) return;
        const banner = document.getElementById('updateBanner');
        if (!banner) return;
        banner.textContent = `有新版本 v${latest}（目前 v${Common.APP_VERSION}），點此更新`;
        banner.classList.remove('hidden');
        banner.onclick = () => {
          // 換一個網址強制重新抓，避開 iPhone 的快取
          window.location.replace(`${window.location.pathname}?v=${latest}&t=${Date.now()}`);
        };
      })
      .catch(() => {});
  }

  document.addEventListener('DOMContentLoaded', () => { showVersion(); checkForUpdate(); });
  if (document.readyState !== 'loading') { showVersion(); checkForUpdate(); }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

// 舊版 iOS 不吃 touch-action 時的保險：攔掉「點兩下放大」與雙指縮放手勢
(function () {
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    if (now - lastTouchEnd <= 350) {
      e.preventDefault();
      if (e.target && typeof e.target.click === 'function') e.target.click();
    }
    lastTouchEnd = now;
  }, { passive: false });
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
})();
