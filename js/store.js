// =========================================================================
// 開店排班（原 store666）：開店日、真的特休，以及匯出到 iOS 行事曆
// 匯出時可一併帶入「預排加班」分頁算出來的秋宇加班（整天事件）。
// =========================================================================
(function () {
    const { WEEKDAY_NAMES, pad2, formatDateKey, parseDateKey } = Common;
    const getCShift = Common.shiftCode; // 'D' | 'N' | 'O'

    const STORAGE_KEYS = {
      SELECTED_DATES: 'shop_open_selected_dates_v1',
      SELECTED_LEAVE_DATES: 'shop_leave_selected_dates_v1',
      EVENT_TITLE: 'shop_open_event_title_v1',
      LEAVE_TITLE: 'shop_leave_event_title_v1',
      OT_TITLE: 'shop_ot_event_title_v1',
      INCLUDE_OT: 'shop_include_ot_v1',
    };

    const TW_HOLIDAYS = {
      '2025-01-01': '元旦',
      '2025-01-27': '小年夜',
      '2025-01-28': '除夕',
      '2025-01-29': '春節初一',
      '2025-01-30': '春節初二',
      '2025-01-31': '春節初三',
      '2025-02-28': '和平紀念日',
      '2025-04-04': '兒童節/清明節',
      '2025-05-01': '勞動節',
      '2025-05-31': '端午節',
      '2025-09-28': '教師節',
      '2025-10-06': '中秋節',
      '2025-10-10': '國慶日',
      '2025-10-25': '光復節',
      '2025-12-25': '行憲紀念日',
      '2026-01-01': '元旦',
      '2026-02-15': '小年夜',
      '2026-02-16': '除夕',
      '2026-02-17': '春節初一',
      '2026-02-18': '春節初二',
      '2026-02-19': '春節初三',
      '2026-02-28': '和平紀念日',
      '2026-04-04': '兒童節',
      '2026-04-05': '清明節',
      '2026-05-01': '勞動節',
      '2026-06-19': '端午節',
      '2026-09-25': '中秋節',
      '2026-09-28': '教師節',
      '2026-10-10': '國慶日',
      '2026-10-25': '光復節',
      '2026-12-25': '行憲紀念日',
      '2027-01-01': '元旦',
      '2027-02-04': '小年夜',
      '2027-02-05': '除夕',
      '2027-02-06': '春節初一',
      '2027-02-07': '春節初二',
      '2027-02-08': '春節初三',
      '2027-02-28': '和平紀念日',
      '2027-04-04': '兒童節',
      '2027-04-05': '清明節',
      '2027-05-01': '勞動節',
      '2027-06-09': '端午節',
      '2027-09-15': '中秋節',
      '2027-09-28': '教師節',
      '2027-10-10': '國慶日',
      '2027-10-25': '光復節',
      '2027-12-25': '行憲紀念日',
      '2028-01-01': '元旦',
      '2028-01-24': '小年夜',
      '2028-01-25': '除夕',
      '2028-01-26': '春節初一',
      '2028-01-27': '春節初二',
      '2028-01-28': '春節初三',
      '2028-02-28': '和平紀念日',
      '2028-04-04': '兒童節/清明節',
      '2028-05-01': '勞動節',
      '2028-05-28': '端午節',
      '2028-09-28': '教師節',
      '2028-10-03': '中秋節',
      '2028-10-10': '國慶日',
      '2028-10-25': '光復節',
      '2028-12-25': '行憲紀念日',
    };

    const FIXED_SOLAR_HOLIDAYS = {
      '01-01': '元旦',
      '02-28': '和平紀念日',
      '04-04': '兒童節',
      '04-05': '清明節',
      '05-01': '勞動節',
      '09-28': '教師節',
      '10-10': '國慶日',
      '10-25': '光復節',
      '12-25': '行憲紀念日',
    };

    const SHORT_HOLIDAY_MAP = {
      '和平紀念日': '228',
      '兒童節/清明節': '清明',
      '兒童節': '兒童',
      '清明節': '清明',
      '勞動節': '勞動',
      '端午節': '端午',
      '中秋節': '中秋',
      '教師節': '教師',
      '國慶日': '國慶',
      '光復節': '光復',
      '行憲紀念日': '行憲',
      '春節初一': '初一',
      '春節初二': '初二',
      '春節初三': '初三',
    };

    // =========================================================================
    // 狀態與 LocalStorage
    // =========================================================================
    const state = {
      activeMode: 'open', // 'open' | 'leave'
      selectedDates: loadDateSet(STORAGE_KEYS.SELECTED_DATES), // 開店日
      selectedLeaveDates: loadDateSet(STORAGE_KEYS.SELECTED_LEAVE_DATES), // 真的特休
      eventTitle: loadTextSetting(STORAGE_KEYS.EVENT_TITLE, '開店'),
      leaveTitle: loadTextSetting(STORAGE_KEYS.LEAVE_TITLE, '特休'),
      otTitle: loadTextSetting(STORAGE_KEYS.OT_TITLE, '加班'),
      includeOT: loadTextSetting(STORAGE_KEYS.INCLUDE_OT, '1') !== '0',
      guideOpen: false,
    };

    function loadDateSet(storageKey) {
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return new Set();
        return toDateSet(JSON.parse(raw));
      } catch (err) {
        return new Set();
      }
    }

    function toDateSet(arr) {
      if (!Array.isArray(arr)) return new Set();
      return new Set(arr.filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s))));
    }

    function saveDateSet(storageKey, setObj) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(Array.from(setObj).sort()));
      } catch (err) {
        // 忽略無痕模式儲存限制
      }
    }

    function loadTextSetting(storageKey, fallback) {
      try {
        const val = localStorage.getItem(storageKey);
        return val !== null ? val : fallback;
      } catch (err) {
        return fallback;
      }
    }

    function saveTextSetting(storageKey, val) {
      try {
        localStorage.setItem(storageKey, val);
      } catch (err) {
        // 忽略無痕模式儲存限制
      }
    }

    // =========================================================================
    // 班表、國定假日與營業時間
    // =========================================================================
    function getShiftMeta(shiftCode) {
      if (shiftCode === 'D') {
        return { short: '早', full: '早班', badgeClass: 'bg-emerald-500/20 text-emerald-400' };
      }
      if (shiftCode === 'N') {
        return { short: '夜', full: '夜班', badgeClass: 'bg-purple-500/20 text-purple-400' };
      }
      return { short: '休', full: '休假', badgeClass: 'bg-zinc-700/40 text-zinc-400' };
    }

    function getHolidayName(year, month, day) {
      const fullKey = formatDateKey(year, month, day);
      if (Object.prototype.hasOwnProperty.call(TW_HOLIDAYS, fullKey)) return TW_HOLIDAYS[fullKey];
      if (year > 2028) return FIXED_SOLAR_HOLIDAYS[`${pad2(month)}-${pad2(day)}`] || '';
      return '';
    }

    function getShortHolidayName(fullName) {
      if (!fullName) return '';
      return SHORT_HOLIDAY_MAP[fullName] || fullName;
    }

    // 週日 13:00–18:00；週一～六 13:00–19:00
    function getOpenHours(year, month, day) {
      const wd = new Date(year, month - 1, day).getDay();
      const isSunday = wd === 0;
      return {
        weekdayLabel: WEEKDAY_NAMES[wd],
        startHour: 13,
        endHour: isSunday ? 18 : 19,
        label: isSunday ? '13:00–18:00' : '13:00–19:00',
      };
    }

    // =========================================================================
    // 秋宇加班（來自預排加班分頁）
    // =========================================================================
    function getOTMap() {
      const map = new Map(); // dateKey -> { team, shift }
      if (window.Overtime) {
        Overtime.getFocusOvertimeDays().forEach((d) => map.set(d.dateKey, { team: d.team, shift: d.shift }));
      }
      return map;
    }

    // =========================================================================
    // 匯出 .ics
    // =========================================================================
    function buildEvents(openKeys, leaveKeys, otEntries) {
      const openSummary = (state.eventTitle || '').trim() || '開店';
      const leaveSummary = (state.leaveTitle || '').trim() || '特休';
      const otSummary = (state.otTitle || '').trim() || '加班';
      const events = [];

      openKeys.forEach((key) => {
        const { year, month, day } = parseDateKey(key);
        const hours = getOpenHours(year, month, day);
        events.push({
          uid: `shop-open-${key.replace(/-/g, '')}@shop-schedule.local`,
          dateKey: key,
          startHour: hours.startHour,
          endHour: hours.endHour,
          summary: openSummary,
          description: `營業時間 ${hours.label}`,
        });
      });

      leaveKeys.forEach((key) => {
        events.push({
          uid: `shop-leave-${key.replace(/-/g, '')}@shop-schedule.local`,
          dateKey: key,
          allDay: true,
          summary: leaveSummary,
        });
      });

      otEntries.forEach(([key, { team, shift }]) => {
        events.push({
          uid: `shop-ot-${key.replace(/-/g, '')}@shop-schedule.local`,
          dateKey: key,
          allDay: true,
          summary: `${otSummary}（${shift}班）`,
          description: `預排加班：支援 ${team} 班${shift}班`,
        });
      });

      return events;
    }

    function getMonthPrefix(year, month) {
      return `${year}-${pad2(month)}-`;
    }

    function getMonthSelectedKeys(setObj, year, month) {
      const prefix = getMonthPrefix(year, month);
      return Array.from(setObj).filter((k) => k.startsWith(prefix)).sort();
    }

    function getOTEntries(otMap, prefix) {
      if (!state.includeOT) return [];
      return Array.from(otMap.entries())
        .filter(([k]) => !prefix || k.startsWith(prefix))
        .sort((a, b) => a[0].localeCompare(b[0]));
    }

    // =========================================================================
    // 畫面渲染
    // =========================================================================
    function renderModeUI() {
      const btnOpen = document.getElementById('btnModeOpen');
      const btnLeave = document.getElementById('btnModeLeave');
      const hintEl = document.getElementById('calendarHintText');
      const cardOpen = document.getElementById('cardStatOpen');
      const cardLeave = document.getElementById('cardStatLeave');

      if (state.activeMode === 'open') {
        btnOpen.className = 'py-2 rounded-lg text-xs font-bold transition bg-amber-400 text-black shadow';
        btnLeave.className = 'py-2 rounded-lg text-xs font-bold transition text-zinc-400 active:bg-white/5';
        hintEl.textContent = '點擊日期即可多選「開店日」';
        cardOpen.classList.add('ring-2', 'ring-amber-400/60');
        cardLeave.classList.remove('ring-2', 'ring-sky-400/60');
      } else {
        btnOpen.className = 'py-2 rounded-lg text-xs font-bold transition text-zinc-400 active:bg-white/5';
        btnLeave.className = 'py-2 rounded-lg text-xs font-bold transition bg-sky-400 text-black shadow';
        hintEl.textContent = '點擊早班或夜班日期多選「特休」（休假日不可選）';
        cardOpen.classList.remove('ring-2', 'ring-amber-400/60');
        cardLeave.classList.add('ring-2', 'ring-sky-400/60');
      }
    }

    function renderCalendar() {
      const { year, month } = App;
      const today = App.today;
      const daysInMonth = new Date(year, month, 0).getDate();
      const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7; // 週一為 0
      const todayKey = formatDateKey(today.getFullYear(), today.getMonth() + 1, today.getDate());

      const otMap = getOTMap();
      const monthOpenKeys = getMonthSelectedKeys(state.selectedDates, year, month);
      const monthLeaveKeys = getMonthSelectedKeys(state.selectedLeaveDates, year, month);
      const monthOT = Array.from(otMap.entries())
        .filter(([k]) => k.startsWith(getMonthPrefix(year, month)))
        .sort((a, b) => a[0].localeCompare(b[0]));

      document.getElementById('statOpen').textContent = `${monthOpenKeys.length} 天`;
      document.getElementById('statLeave').textContent = `${monthLeaveKeys.length} 天`;
      document.getElementById('statOT').textContent = `${monthOT.length} 天`;

      const monthHolidays = [];
      const cells = [];

      for (let i = 0; i < firstWeekday; i++) {
        cells.push('<div class="h-16"></div>');
      }

      for (let day = 1; day <= daysInMonth; day++) {
        const key = formatDateKey(year, month, day);
        const shift = getCShift(year, month, day);
        const shiftMeta = getShiftMeta(shift);
        const holidayName = getHolidayName(year, month, day);
        const shortHoliday = getShortHolidayName(holidayName);
        const isHoliday = Boolean(holidayName);
        const isOpen = state.selectedDates.has(key);
        const isLeave = state.selectedLeaveDates.has(key);
        const isOT = otMap.has(key);
        const isToday = key === todayKey;
        const isLeaveDisabled = state.activeMode === 'leave' && shift === 'O';

        if (isHoliday) monthHolidays.push({ day, name: holidayName, shiftMeta });

        let cellStyle = 'bg-[#0b0d10]/70 border-appBorder';
        if (isLeaveDisabled) {
          cellStyle = 'bg-[#0b0d10]/35 border-appBorder/40 opacity-35 cursor-not-allowed';
        } else if (isOpen && isLeave) {
          cellStyle = 'bg-gradient-to-br from-amber-500/20 to-sky-500/20 border-amber-400/80 ring-1 ring-sky-400/60';
        } else if (isOpen) {
          cellStyle = 'bg-amber-500/15 border-amber-400 ring-1 ring-amber-400/50';
        } else if (isLeave) {
          cellStyle = 'bg-sky-500/15 border-sky-400 ring-1 ring-sky-400/50';
        } else if (isOT) {
          cellStyle = 'bg-orange-500/10 border-orange-400/70';
        } else if (isToday) {
          cellStyle = 'bg-white/10 border-white/40';
        }

        const wd = new Date(year, month - 1, day).getDay();
        let dayNumColor = 'text-zinc-200';
        if (isLeaveDisabled) dayNumColor = 'text-zinc-500';
        else if (isHoliday || wd === 0) dayNumColor = 'text-[#f87171]';
        else if (wd === 6) dayNumColor = 'text-[#60a5fa]';

        const cornerTags = [];
        if (isOT) cornerTags.push('<span class="px-1 py-[1px] rounded text-[8px] font-black leading-none bg-orange-400 text-black">加</span>');
        if (isLeave) cornerTags.push('<span class="px-1 py-[1px] rounded text-[8px] font-black leading-none bg-sky-400 text-black">特</span>');
        if (isOpen) cornerTags.push('<span class="px-1 py-[1px] rounded text-[8px] font-black leading-none bg-amber-400 text-black">開</span>');
        if (isHoliday && !isOpen && !isLeave && !isOT) cornerTags.push('<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>');

        const cornerBadgesHtml = cornerTags.length > 0
          ? `<span class="absolute top-1 right-1 flex items-center gap-0.5">${cornerTags.join('')}</span>`
          : '';

        const shortHolidayHtml = shortHoliday
          ? `<span class="text-[9px] font-semibold leading-none truncate max-w-full ${isLeaveDisabled ? 'text-rose-400/50' : 'text-rose-300'}">${shortHoliday}</span>`
          : '';

        cells.push(`
          <button type="button" data-date="${key}" ${isLeaveDisabled ? 'disabled' : ''} class="relative h-16 rounded-xl border ${cellStyle} flex flex-col items-center justify-between py-1.5 px-0.5 ${isLeaveDisabled ? '' : 'active:scale-95'} transition">
            ${cornerBadgesHtml}
            <span class="text-xs font-bold tabular-nums leading-none ${dayNumColor}">${day}</span>
            ${shortHolidayHtml}
            <span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md leading-none ${shiftMeta.badgeClass}">${shiftMeta.short}</span>
          </button>
        `);
      }

      document.getElementById('calendarGrid').innerHTML = cells.join('');

      const holidayCard = document.getElementById('holidayCard');
      if (monthHolidays.length > 0) {
        document.getElementById('holidayCardTitle').textContent = `${month}月國定假日（紅字）`;
        document.getElementById('holidayList').innerHTML = monthHolidays
          .map((h) => `
            <div class="flex items-center justify-between py-1 border-b border-white/5 last:border-0">
              <span>${month}/${h.day} ${h.name}</span>
              <span class="text-[11px] font-semibold px-2 py-0.5 rounded-md ${h.shiftMeta.badgeClass}">${h.shiftMeta.full}</span>
            </div>
          `)
          .join('');
        holidayCard.classList.remove('hidden');
      } else {
        holidayCard.classList.add('hidden');
      }

      renderSelectedList(monthOpenKeys, monthLeaveKeys, otMap);
    }

    function renderSelectedList(monthOpenKeys, monthLeaveKeys, otMap) {
      const { year, month } = App;
      const listEl = document.getElementById('selectedDatesList');
      const monthOTEntries = getOTEntries(otMap, getMonthPrefix(year, month));
      const monthTotal = monthOpenKeys.length + monthLeaveKeys.length + monthOTEntries.length;
      const allOpenKeys = Array.from(state.selectedDates).sort();
      const allLeaveKeys = Array.from(state.selectedLeaveDates).sort();
      const allOTEntries = getOTEntries(otMap, '');
      const allTotal = allOpenKeys.length + allLeaveKeys.length + allOTEntries.length;
      const allMonthsSet = new Set([...allOpenKeys, ...allLeaveKeys, ...allOTEntries.map((e) => e[0])].map((k) => k.slice(0, 7)));

      document.getElementById('selectedListTitle').textContent = `${month}月已選排程（${monthTotal} 筆）`;
      // 只要清單有東西就可以按；只剩加班時按下會說明加班要到哪裡調整（不再整顆變灰沒反應）
      document.getElementById('btnClearMonth').disabled = monthTotal === 0;
      document.getElementById('includeOTToggle').checked = state.includeOT;
      document.getElementById('includeOTCount').textContent = `全部 ${otMap.size} 天`;

      const hintEl = document.getElementById('otherMonthsHint');
      if (allMonthsSet.size > 1) {
        const otPart = state.includeOT ? ` ／ 加班 ${allOTEntries.length} 筆` : '';
        hintEl.textContent = `已跨 ${allMonthsSet.size} 個月份：開店 ${allOpenKeys.length} 筆 ／ 特休 ${allLeaveKeys.length} 筆${otPart}（按下保存將全部匯出）`;
        hintEl.classList.remove('hidden');
      } else {
        hintEl.classList.add('hidden');
      }

      const btnExportAll = document.getElementById('btnExportAll');
      btnExportAll.disabled = allTotal === 0;
      document.getElementById('btnExportAllText').textContent =
        allMonthsSet.size > 1
          ? `保存並匯入全部月份（共 ${allTotal} 筆）`
          : `保存並匯入 iOS 行事曆（共 ${allTotal} 筆）`;

      const btnExportMonth = document.getElementById('btnExportMonth');
      if (allTotal > monthTotal && monthTotal > 0) {
        btnExportMonth.classList.remove('hidden');
        btnExportMonth.textContent = `僅匯出 ${month} 月（${monthTotal} 筆）`;
      } else {
        btnExportMonth.classList.add('hidden');
      }

      if (monthTotal === 0) {
        listEl.innerHTML = '<div class="text-center text-xs text-zinc-500 py-4 bg-[#0b0d10]/60 rounded-xl border border-appBorder">點擊上方月曆即可加入開店日或特休</div>';
        return;
      }

      const typeOrder = { leave: 0, ot: 1, open: 2 };
      const entries = [
        ...monthOpenKeys.map((key) => ({ key, type: 'open' })),
        ...monthLeaveKeys.map((key) => ({ key, type: 'leave' })),
        ...monthOTEntries.map(([key, ot]) => ({ key, type: 'ot', shift: ot.shift })),
      ].sort((a, b) => (a.key !== b.key ? a.key.localeCompare(b.key) : typeOrder[a.type] - typeOrder[b.type]));

      const removeBtn = (type, key, label) => `
        <button type="button" data-remove-type="${type}" data-remove-date="${key}" aria-label="${label}" class="w-7 h-7 rounded-lg bg-white/5 text-zinc-400 active:bg-rose-500/20 active:text-rose-400 flex items-center justify-center shrink-0 transition">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
        </button>`;

      listEl.innerHTML = entries
        .map((item) => {
          const { year: y, month: m, day } = parseDateKey(item.key);
          const hours = getOpenHours(y, m, day);
          const shiftMeta = getShiftMeta(getCShift(y, m, day));
          const dateHtml = `<span class="text-xs font-bold text-white tabular-nums shrink-0">${m}/${pad2(day)} (${hours.weekdayLabel})</span>
                  <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded ${shiftMeta.badgeClass} shrink-0">${shiftMeta.short}</span>`;

          if (item.type === 'open') {
            return `
              <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0b0d10]/80 border border-amber-400/25">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="px-1.5 py-0.5 rounded text-[10px] font-black bg-amber-400 text-black shrink-0">開</span>
                  ${dateHtml}
                  <span class="text-[11px] text-amber-300 font-semibold tabular-nums truncate">${hours.label}</span>
                </div>
                ${removeBtn('open', item.key, '移除開店日')}
              </div>`;
          }
          if (item.type === 'leave') {
            return `
              <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0b0d10]/80 border border-sky-400/25">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="px-1.5 py-0.5 rounded text-[10px] font-black bg-sky-400 text-black shrink-0">特</span>
                  ${dateHtml}
                  <span class="text-[11px] text-sky-300 font-semibold truncate">整天</span>
                </div>
                ${removeBtn('leave', item.key, '移除特休')}
              </div>`;
          }
          return `
            <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#0b0d10]/80 border border-orange-400/25">
              <div class="flex items-center gap-2 min-w-0">
                <span class="px-1.5 py-0.5 rounded text-[10px] font-black bg-orange-400 text-black shrink-0">加</span>
                ${dateHtml}
                <span class="text-[11px] text-orange-300 font-semibold truncate">${item.shift}班・整天</span>
              </div>
              <span class="text-[10px] text-zinc-500 shrink-0 pr-1">預排加班</span>
            </div>`;
        })
        .join('');
    }

    function render() {
      renderModeUI();
      renderCalendar();
    }

    // =========================================================================
    // 事件綁定
    // =========================================================================
    function setMode(mode) {
      state.activeMode = mode === 'leave' ? 'leave' : 'open';
      render();
    }

    function bindEvents() {
      document.getElementById('btnModeOpen').addEventListener('click', () => setMode('open'));
      document.getElementById('btnModeLeave').addEventListener('click', () => setMode('leave'));
      document.getElementById('cardStatOpen').addEventListener('click', () => setMode('open'));
      document.getElementById('cardStatLeave').addEventListener('click', () => setMode('leave'));
      document.getElementById('cardStatOT').addEventListener('click', () => {
        if (typeof window.switchView === 'function') window.switchView('ot');
      });

      document.getElementById('calendarGrid').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-date]');
        if (!btn || btn.disabled) return;
        const key = btn.dataset.date;
        if (!key) return;

        if (state.activeMode === 'open') {
          if (state.selectedDates.has(key)) state.selectedDates.delete(key);
          else state.selectedDates.add(key);
          saveDateSet(STORAGE_KEYS.SELECTED_DATES, state.selectedDates);
        } else {
          const { year, month, day } = parseDateKey(key);
          if (getCShift(year, month, day) === 'O') return;
          if (state.selectedLeaveDates.has(key)) state.selectedLeaveDates.delete(key);
          else state.selectedLeaveDates.add(key);
          saveDateSet(STORAGE_KEYS.SELECTED_LEAVE_DATES, state.selectedLeaveDates);
        }
        renderCalendar();
      });

      const bindTitle = (id, field, key) => {
        const input = document.getElementById(id);
        input.value = state[field];
        input.addEventListener('input', (e) => {
          state[field] = e.target.value;
          saveTextSetting(key, state[field]);
        });
      };
      bindTitle('eventTitleInput', 'eventTitle', STORAGE_KEYS.EVENT_TITLE);
      bindTitle('leaveTitleInput', 'leaveTitle', STORAGE_KEYS.LEAVE_TITLE);
      bindTitle('otTitleInput', 'otTitle', STORAGE_KEYS.OT_TITLE);

      document.getElementById('includeOTToggle').addEventListener('change', (e) => {
        state.includeOT = e.target.checked;
        saveTextSetting(STORAGE_KEYS.INCLUDE_OT, state.includeOT ? '1' : '0');
        renderCalendar();
      });

      document.getElementById('selectedDatesList').addEventListener('click', (e) => {
        const delBtn = e.target.closest('button[data-remove-date]');
        if (!delBtn) return;
        const key = delBtn.dataset.removeDate;
        if (delBtn.dataset.removeType === 'leave') {
          state.selectedLeaveDates.delete(key);
          saveDateSet(STORAGE_KEYS.SELECTED_LEAVE_DATES, state.selectedLeaveDates);
        } else {
          state.selectedDates.delete(key);
          saveDateSet(STORAGE_KEYS.SELECTED_DATES, state.selectedDates);
        }
        renderCalendar();
      });

      document.getElementById('btnClearMonth').addEventListener('click', () => {
        const prefix = getMonthPrefix(App.year, App.month);
        const hasOwn = [...state.selectedDates, ...state.selectedLeaveDates].some((k) => k.startsWith(prefix));
        if (!hasOwn) {
          Common.showToast('本月只有秋宇加班：加班是「預排加班」算出來的，請到該分頁調整；不想匯入可取消下方「一起匯入秋宇預排加班」');
          return;
        }
        Array.from(state.selectedDates).forEach((k) => { if (k.startsWith(prefix)) state.selectedDates.delete(k); });
        Array.from(state.selectedLeaveDates).forEach((k) => { if (k.startsWith(prefix)) state.selectedLeaveDates.delete(k); });
        saveDateSet(STORAGE_KEYS.SELECTED_DATES, state.selectedDates);
        saveDateSet(STORAGE_KEYS.SELECTED_LEAVE_DATES, state.selectedLeaveDates);
        renderCalendar();
        Common.showToast('已清除本月開店與特休（加班請到預排加班分頁調整）');
      });

      document.getElementById('btnExportMonth').addEventListener('click', () => {
        const prefix = getMonthPrefix(App.year, App.month);
        const events = buildEvents(
          getMonthSelectedKeys(state.selectedDates, App.year, App.month),
          getMonthSelectedKeys(state.selectedLeaveDates, App.year, App.month),
          getOTEntries(getOTMap(), prefix)
        );
        Common.downloadICS(events, `shop-schedule-${App.year}-${pad2(App.month)}.ics`);
      });

      document.getElementById('btnExportAll').addEventListener('click', () => {
        const events = buildEvents(
          Array.from(state.selectedDates).sort(),
          Array.from(state.selectedLeaveDates).sort(),
          getOTEntries(getOTMap(), '')
        );
        const monthsSet = new Set(events.map((ev) => ev.dateKey.slice(0, 7)));
        const filename = monthsSet.size === 1 ? `shop-schedule-${Array.from(monthsSet)[0]}.ics` : 'shop-schedule-all.ics';
        Common.downloadICS(events, filename);
      });

      document.getElementById('btnToggleGuide').addEventListener('click', () => {
        state.guideOpen = !state.guideOpen;
        document.getElementById('guideBody').classList.toggle('hidden', !state.guideOpen);
        document.getElementById('guideChevron').classList.toggle('rotate-180', state.guideOpen);
      });
    }

    window.Store = {
      init: bindEvents,
      render,
      exportData() {
        return {
          selectedDates: Array.from(state.selectedDates).sort(),
          selectedLeaveDates: Array.from(state.selectedLeaveDates).sort(),
          eventTitle: state.eventTitle,
          leaveTitle: state.leaveTitle,
          otTitle: state.otTitle,
          includeOT: state.includeOT,
        };
      },
      importData(data) {
        if (!data || typeof data !== 'object') return;
        state.selectedDates = toDateSet(data.selectedDates);
        state.selectedLeaveDates = toDateSet(data.selectedLeaveDates);
        if (typeof data.eventTitle === 'string') state.eventTitle = data.eventTitle;
        if (typeof data.leaveTitle === 'string') state.leaveTitle = data.leaveTitle;
        if (typeof data.otTitle === 'string') state.otTitle = data.otTitle;
        if (typeof data.includeOT === 'boolean') state.includeOT = data.includeOT;
        saveDateSet(STORAGE_KEYS.SELECTED_DATES, state.selectedDates);
        saveDateSet(STORAGE_KEYS.SELECTED_LEAVE_DATES, state.selectedLeaveDates);
        saveTextSetting(STORAGE_KEYS.EVENT_TITLE, state.eventTitle);
        saveTextSetting(STORAGE_KEYS.LEAVE_TITLE, state.leaveTitle);
        saveTextSetting(STORAGE_KEYS.OT_TITLE, state.otTitle);
        saveTextSetting(STORAGE_KEYS.INCLUDE_OT, state.includeOT ? '1' : '0');
        ['eventTitleInput', 'leaveTitleInput', 'otTitleInput'].forEach((id, i) => {
          document.getElementById(id).value = [state.eventTitle, state.leaveTitle, state.otTitle][i];
        });
      },
    };
})();
