// =========================================================================
// 預排加班（原 overtime repo）：C 班休假日支援 A/B 班的輪序加班計算
// 資料仍存在原本的 localStorage key，Safari 中舊資料會自動沿用。
// =========================================================================
(function () {
    const { MS_PER_DAY, WEEKDAY_NAMES, pad2, formatDateKey, formatMonthKey, utcMsToDateKey } = Common;
    const getCShift = Common.shiftZh;
    const getCShiftByUTC = Common.shiftZhByUTC;

    // =========================================================================
    // 1. 常數設定：人員輪序
    // =========================================================================
    const STORAGE_KEY = 'overtime_prescheduler_v1';
    const FOCUS_PERSON = '秋宇';

    const STAFF = [
      '明勳', '泉廩', '世德', '志偉', '柏誠', '志呈',
      '芳瑞', '秋宇', '育全', '美黛', '尚儒',
    ];

    // 預設：週一(1)、二(2)、五(5) 加 A 班；週三(3)、四(4)、六(6)、日(0) 加 B 班
    const DEFAULT_WEEKDAY_MAP = { 0: 'B', 1: 'A', 2: 'A', 3: 'B', 4: 'B', 5: 'A', 6: 'B' };

    // =========================================================================
    // 2. 狀態與 LocalStorage 持久化
    // =========================================================================
    const state = {
      activeTab: 'leaveCounts', // 'leaveCounts' | 'staffLeave'
      activeStaff: STAFF[0],
      settingsOpen: false,
      weekdayMap: { ...DEFAULT_WEEKDAY_MAP },
      leaveCounts: {},        // { 'YYYY-MM-DD': number }（當日加班需求人數）
      staffSpecialLeaves: {}, // { '明勳': ['YYYY-MM-DD', ...] }（預排特休，只影響 Pass 計算）
      staffOfficialDuties: {},// { '芳瑞': ['YYYY-MM-DD', ...] }
      monthStartPerson: {},   // { 'YYYY-MM': '明勳' }
      monthResults: {},       // { 'YYYY-MM': { ... } }
      substitutions: {},      // 代班 { 'YYYY-MM-DD': { 原加班人: 代班人 } }
      lastSavedAt: '',
    };

    function applyData(parsed) {
      if (!parsed || typeof parsed !== 'object') return;
      state.weekdayMap = { ...DEFAULT_WEEKDAY_MAP };
      if (parsed.weekdayMap && typeof parsed.weekdayMap === 'object') {
        for (let i = 0; i < 7; i++) {
          if (parsed.weekdayMap[i] === 'A' || parsed.weekdayMap[i] === 'B') {
            state.weekdayMap[i] = parsed.weekdayMap[i];
          }
        }
      }
      const obj = (v) => (v && typeof v === 'object' ? v : {});
      state.leaveCounts = obj(parsed.leaveCounts);
      state.staffSpecialLeaves = obj(parsed.staffSpecialLeaves);
      state.staffOfficialDuties = obj(parsed.staffOfficialDuties);
      state.monthStartPerson = obj(parsed.monthStartPerson);
      state.monthResults = obj(parsed.monthResults);
      state.substitutions = obj(parsed.substitutions);
      if (typeof parsed.lastSavedAt === 'string') state.lastSavedAt = parsed.lastSavedAt;
    }

    function loadPersistedData() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) applyData(JSON.parse(raw));
      } catch (err) {
        console.warn('讀取加班資料失敗:', err);
      }
    }

    function exportData() {
      return {
        weekdayMap: state.weekdayMap,
        leaveCounts: state.leaveCounts,
        staffSpecialLeaves: state.staffSpecialLeaves,
        staffOfficialDuties: state.staffOfficialDuties,
        monthStartPerson: state.monthStartPerson,
        monthResults: state.monthResults,
        substitutions: state.substitutions,
        lastSavedAt: state.lastSavedAt,
      };
    }

    function savePersistedData() {
      try {
        const now = new Date();
        state.lastSavedAt = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(exportData()));
      } catch (err) {
        console.warn('寫入加班資料失敗:', err);
      }
    }

    // =========================================================================
    // 3. 規則計算工具
    // =========================================================================
    function getPrevMonthKey(year, month) {
      return month === 1 ? formatMonthKey(year - 1, 12) : formatMonthKey(year, month - 1);
    }

    function getNextMonthKey(year, month) {
      return month === 12 ? formatMonthKey(year + 1, 1) : formatMonthKey(year, month + 1);
    }

    function getStaffLeaveSet(person) {
      const arr = state.staffSpecialLeaves[person];
      return new Set(Array.isArray(arr) ? arr : []);
    }

    function getStaffDutySet(person) {
      const arr = state.staffOfficialDuties[person];
      return new Set(Array.isArray(arr) ? arr : []);
    }

    function getRequiredOT(needCount) {
      return Math.max(0, needCount || 0);
    }

    function getEffectiveStartPerson(year, month) {
      const mKey = formatMonthKey(year, month);
      if (state.monthStartPerson[mKey] && STAFF.includes(state.monthStartPerson[mKey])) {
        return { person: state.monthStartPerson[mKey], source: '手動指定' };
      }
      const prevKey = getPrevMonthKey(year, month);
      const prevRes = state.monthResults[prevKey];
      if (prevRes && prevRes.nextStartPerson && STAFF.includes(prevRes.nextStartPerson)) {
        return { person: prevRes.nextStartPerson, source: '自動接續上月' };
      }
      return { person: STAFF[0], source: '預設從第一位開始' };
    }

    /**
     * 判斷某人員在某 UTC 日期是否為休假（原 C 班休假，或排了特休）
     */
    function isOffDayForStaffUTC(person, utcMs, leaveSet) {
      const shift = getCShiftByUTC(utcMs);
      if (shift === '休') return true;
      return leaveSet.has(utcMsToDateKey(utcMs));
    }

    /**
     * 計算指定人員在指定日期所屬的連續休假天數與特休天數（跨月無縫計算）
     * 規則：連休達 4 天（含）以上，且該段連休內包含 2 天（含）以上特休，才符合連休 Pass
     */
    function getConsecutiveOffInfo(person, year, month, day) {
      const leaveSet = getStaffLeaveSet(person);
      const targetUTC = Date.UTC(year, month - 1, day);
      if (!isOffDayForStaffUTC(person, targetUTC, leaveSet)) {
        return { totalDays: 0, specialLeaveDays: 0, isQualifyingPass: false };
      }

      let totalDays = 1;
      let specialLeaveDays = leaveSet.has(utcMsToDateKey(targetUTC)) ? 1 : 0;

      for (let i = 1; i <= 31; i++) {
        const curUTC = targetUTC - i * MS_PER_DAY;
        if (isOffDayForStaffUTC(person, curUTC, leaveSet)) {
          totalDays++;
          if (leaveSet.has(utcMsToDateKey(curUTC))) {
            specialLeaveDays++;
          }
        } else {
          break;
        }
      }
      for (let i = 1; i <= 31; i++) {
        const curUTC = targetUTC + i * MS_PER_DAY;
        if (isOffDayForStaffUTC(person, curUTC, leaveSet)) {
          totalDays++;
          if (leaveSet.has(utcMsToDateKey(curUTC))) {
            specialLeaveDays++;
          }
        } else {
          break;
        }
      }

      return {
        totalDays,
        specialLeaveDays,
        isQualifyingPass: totalDays >= 4 && specialLeaveDays >= 2,
      };
    }

    /**
     * 判斷某人員在某 UTC 日期是否有出勤（原早/夜班未請特休，或休假日有公差/已排加班）
     */
    function isWorkingDayForStaffUTC(person, utcMs, leaveSet, dutySet, assignedOTSet) {
      const key = utcMsToDateKey(utcMs);
      const shift = getCShiftByUTC(utcMs);
      if (shift === '休') {
        if (dutySet && dutySet.has(key)) return true;
        if (assignedOTSet && assignedOTSet.has(key)) return true;
        return false;
      }
      // 原早班或夜班：沒請特休就是上班日
      return !(leaveSet && leaveSet.has(key));
    }

    /**
     * 若該員在 (year, month, day) 排入加班，計算前後連在一起的連續上班天數
     * （用來防止連續上班達 7 天以上）
     */
    function getConsecutiveWorkStreakIfWorking(person, year, month, day, assignedOTSet) {
      const leaveSet = getStaffLeaveSet(person);
      const dutySet = getStaffDutySet(person);
      const targetUTC = Date.UTC(year, month - 1, day);

      let streak = 1; // 假設當天出勤
      for (let i = 1; i <= 14; i++) {
        if (isWorkingDayForStaffUTC(person, targetUTC - i * MS_PER_DAY, leaveSet, dutySet, assignedOTSet)) {
          streak++;
        } else {
          break;
        }
      }
      for (let i = 1; i <= 14; i++) {
        if (isWorkingDayForStaffUTC(person, targetUTC + i * MS_PER_DAY, leaveSet, dutySet, assignedOTSet)) {
          streak++;
        } else {
          break;
        }
      }
      return streak;
    }

    /**
     * 計算該人員在當月 1–15 號已累積的加班＋公差總次數
     */
    function getFirstHalfOTCount(person, year, month, assignedOTSet) {
      const dutySet = getStaffDutySet(person);
      const prefix = `${year}-${pad2(month)}-`;
      const countedDays = new Set();

      if (assignedOTSet) {
        assignedOTSet.forEach((k) => {
          if (k.startsWith(prefix)) {
            const d = parseInt(k.slice(8, 10), 10);
            if (d >= 1 && d <= 15) countedDays.add(k);
          }
        });
      }
      dutySet.forEach((k) => {
        if (k.startsWith(prefix)) {
          const d = parseInt(k.slice(8, 10), 10);
          if (d >= 1 && d <= 15) countedDays.add(k);
        }
      });

      return countedDays.size;
    }

    /** 該人員當月已累積的加班（含代班）＋公差總天數 */
    function getMonthOTCount(person, year, month, assignedOTSet) {
      const prefix = `${year}-${pad2(month)}-`;
      const countedDays = new Set();
      if (assignedOTSet) assignedOTSet.forEach((k) => { if (k.startsWith(prefix)) countedDays.add(k); });
      getStaffDutySet(person).forEach((k) => { if (k.startsWith(prefix)) countedDays.add(k); });
      return countedDays.size;
    }

    const MONTH_MAX_OT = 5;       // 每月最多 5 天（含公差、代班）
    const FIRST_HALF_MAX_OT = 3;  // 1–15 號最多 3 天（含公差、代班）


    // =========================================================================
    // 4. 預排加班核心演算法
    // =========================================================================
    function computeMonthSchedule(year, month) {
      const daysInMonth = new Date(year, month, 0).getDate();
      const mKey = formatMonthKey(year, month);
      const startInfo = getEffectiveStartPerson(year, month);

      // 上個月的出勤：actual = 實際有上班的日子（含代班）；own = 自己輪到且自己上的日子
      const prevActual = {};
      const prevOwn = {};
      STAFF.forEach((name) => { prevActual[name] = new Set(); prevOwn[name] = new Set(); });
      const prevRes = state.monthResults[getPrevMonthKey(year, month)];
      if (prevRes && Array.isArray(prevRes.days)) {
        prevRes.days.forEach((d) => {
          const subTos = new Set((d.subs || []).map((s) => s.to));
          (d.assigned || []).forEach((name) => {
            if (!prevActual[name]) return;
            prevActual[name].add(d.dateKey);
            if (!subTos.has(name)) prevOwn[name].add(d.dateKey);
          });
        });
      }

      // 本月的休假日（可加班日）
      const offDays = [];
      for (let day = 1; day <= daysInMonth; day++) {
        if (getCShift(year, month, day) === '休') offDays.push(day);
      }

      const isCountRule = (r) => r === '1-15滿3次' || r === '月滿5次';

      /**
       * 依時間順序排一次班：
       * - 代班一設定就先成立（前面排了就排了），代班也算進代班人的次數
       * - 次數規則（1–15 號最多 3、每月最多 5）照當下累積次數判斷，月底超過的直接 Pass
       * - 連上 7 天：輪序只看「自己的班」，不因為去代別人而跳過自己的順位
       */
      function runPass(disabled) {
        let pointer = STAFF.indexOf(startInfo.person);
        if (pointer < 0) pointer = 0;

        const stats = {};
        const actualOT = {};
        const ownOT = {};
        STAFF.forEach((name) => {
          stats[name] = { count: 0, dates: [], passCount: 0, passDates: [], subOutDates: [] };
          actualOT[name] = new Set(prevActual[name]);
          ownOT[name] = new Set(prevOwn[name]);
        });

        const ruleReason = (person, day, dateKey, streakSet, countSet) => {
          if (getStaffDutySet(person).has(dateKey)) return '公差';
          if (getConsecutiveOffInfo(person, year, month, day).isQualifyingPass) return '連休';
          if (getConsecutiveWorkStreakIfWorking(person, year, month, day, streakSet) >= 7) return '連上7天';
          if (day <= 15 && getFirstHalfOTCount(person, year, month, countSet) >= FIRST_HALF_MAX_OT) return '1-15滿3次';
          if (getMonthOTCount(person, year, month, countSet) >= MONTH_MAX_OT) return '月滿5次';
          return null;
        };

        const dayResults = [];
        offDays.forEach((day) => {
          const dateKey = formatDateKey(year, month, day);
          const wd = new Date(year, month - 1, day).getDay();
          const team = state.weekdayMap[wd] || 'A';
          const otShift = Common.teamShiftZh(team, year, month, day);
          const needCount = typeof state.leaveCounts[dateKey] === 'number' ? state.leaveCounts[dateKey] : 0;
          const requiredOT = getRequiredOT(needCount);
          const daySubs = (state.substitutions[dateKey] && typeof state.substitutions[dateKey] === 'object')
            ? state.substitutions[dateKey]
            : {};

          const baseAssigned = []; // 輪到的人（順位）
          const assigned = [];     // 實際上班的人（代班後）
          const passed = [];
          const subs = [];
          const subIssues = [];

          if (requiredOT > 0) {
            let attempts = 0;
            while (baseAssigned.length < requiredOT && attempts < STAFF.length) {
              const candidate = STAFF[pointer];
              pointer = (pointer + 1) % STAFF.length;
              attempts++;
              if (baseAssigned.includes(candidate) || assigned.includes(candidate)) continue;

              const reason = ruleReason(candidate, day, dateKey, ownOT[candidate], actualOT[candidate]);
              if (reason) {
                passed.push({ name: candidate, reason });
                stats[candidate].passCount += 1;
                stats[candidate].passDates.push(`${month}/${day}(${reason})`);
                continue;
              }
              baseAssigned.push(candidate);

              const subTo = daySubs[candidate];
              if (subTo && !disabled.has(`${dateKey}|${candidate}`)) {
                let subReason = null;
                if (!STAFF.includes(subTo) || subTo === candidate) subReason = '代班人不正確';
                else if (assigned.includes(subTo) || baseAssigned.includes(subTo)) subReason = '當天已在加班';
                else subReason = ruleReason(subTo, day, dateKey, actualOT[subTo], actualOT[subTo]);

                if (!subReason) {
                  subs.push({ from: candidate, to: subTo });
                  assigned.push(subTo);
                  actualOT[subTo].add(dateKey);
                  continue;
                }
                subIssues.push({ from: candidate, to: subTo, reason: subReason });
              } else if (subTo) {
                subIssues.push({ from: candidate, to: subTo, reason: disabled.get(`${dateKey}|${candidate}`) });
              }

              assigned.push(candidate);
              actualOT[candidate].add(dateKey);
              ownOT[candidate].add(dateKey);
            }

            // 整輪問完還是缺人：下一位從「最後一個有排到的人」的下一位開始，
            // 而不是繞回這天一開始的人
            if (baseAssigned.length < requiredOT && baseAssigned.length > 0) {
              pointer = (STAFF.indexOf(baseAssigned[baseAssigned.length - 1]) + 1) % STAFF.length;
            }
          }

          // 設定了代班，但原加班人這天沒輪到
          Object.keys(daySubs).forEach((from) => {
            if (!baseAssigned.includes(from)) {
              subIssues.push({ from, to: daySubs[from], reason: `${from}這天沒輪到加班` });
            }
          });

          dayResults.push({
            dateKey,
            day,
            weekday: WEEKDAY_NAMES[wd],
            team,
            otShift,
            requiredOT,
            baseAssigned,
            assigned,
            passed,
            subs,
            subIssues,
            shortage: Math.max(0, requiredOT - assigned.length),
          });
        });

        return { dayResults, stats, actualOT, pointer };
      }

      // -------------------------------------------------------------------
      // 連上 7 天要看前後實際出勤：代班人因多上一天，讓自己原本的班會連上 7 天，
      // 那天必須有人代；沒人代之前，他去代別人的那筆不成立，然後重排一次
      // -------------------------------------------------------------------
      const disabled = new Map(); // 'YYYY-MM-DD|原加班人' -> 原因
      const needCover = [];       // { dateKey, person, reason, forDay, forFrom }
      let result = runPass(disabled);

      for (let guard = 0; guard < 60; guard++) {
        const { dayResults, actualOT } = result;
        let fixed = false;

        for (const d of dayResults) {
          for (const worker of d.assigned) {
            const others = new Set(actualOT[worker]);
            others.delete(d.dateKey);
            if (getConsecutiveWorkStreakIfWorking(worker, year, month, d.day, others) < 7) continue;

            const subHere = d.subs.find((s) => s.to === worker);
            if (subHere) {
              const ownDays = dayResults.filter((od) => od !== d
                && od.assigned.includes(worker) && !od.subs.some((s) => s.to === worker));
              ownDays.sort((a, b) => Math.abs(a.day - d.day) - Math.abs(b.day - d.day));
              const culprit = ownDays.find((od) => {
                const without = new Set(others);
                without.delete(od.dateKey);
                return getConsecutiveWorkStreakIfWorking(worker, year, month, d.day, without) < 7;
              });
              if (culprit) {
                disabled.set(`${d.dateKey}|${subHere.from}`, `${worker} ${month}/${culprit.day} 自己的班會讓他「連上7天」，要先找人代${worker} ${month}/${culprit.day}`);
                needCover.push({ dateKey: culprit.dateKey, person: worker, reason: '連上7天', forDay: d.day, forFrom: subHere.from });
              } else {
                disabled.set(`${d.dateKey}|${subHere.from}`, '連上7天');
              }
              fixed = true;
              break;
            }

            // 自己的班：讓他這個月去代別人、離這天最近的那筆不成立
            const mySubDays = dayResults.filter((od) => od.subs.some((s) => s.to === worker));
            if (mySubDays.length > 0) {
              mySubDays.sort((a, b) => Math.abs(a.day - d.day) - Math.abs(b.day - d.day));
              const target = mySubDays[0];
              const sub = target.subs.find((s) => s.to === worker);
              disabled.set(`${target.dateKey}|${sub.from}`, `${worker} ${month}/${d.day} 自己的班會讓他「連上7天」，要先找人代${worker} ${month}/${d.day}`);
              needCover.push({ dateKey: d.dateKey, person: worker, reason: '連上7天', forDay: target.day, forFrom: sub.from });
              fixed = true;
              break;
            }
          }
          if (fixed) break;
        }

        if (!fixed) break;
        result = runPass(disabled);
      }

      const { dayResults, stats, pointer } = result;

      // 需要有人代的提示（若之後已經有人代、或他這天已不是自己上班，就不提示）
      needCover.forEach((n) => {
        const d = dayResults.find((x) => x.dateKey === n.dateKey);
        if (!d || !d.assigned.includes(n.person) || d.subs.some((s) => s.to === n.person)) return;
        if (d.needCover && d.needCover.some((c) => c.person === n.person)) return;
        d.needCover = (d.needCover || []).concat({ person: n.person, reason: n.reason, forDay: n.forDay, forFrom: n.forFrom });
      });

      dayResults.forEach((d) => {
        d.assigned.forEach((p) => {
          const sub = d.subs.find((s) => s.to === p);
          stats[p].count += 1;
          stats[p].dates.push(`${month}/${d.day}(${d.otShift}班${sub ? `・代${sub.from}` : ''})`);
        });
        d.subs.forEach((s) => stats[s.from].subOutDates.push(`${month}/${d.day}(由${s.to}代)`));
      });

      state.monthResults[mKey] = {
        year,
        month,
        generatedAt: new Date().toISOString(),
        startPerson: startInfo.person,
        nextStartPerson: STAFF[pointer],
        days: dayResults,
        stats,
      };
    }

    /**
     * 依時間順序重算「所有有資料的月份」到目前檢視月份，
     * 讓改了前面月份後，後面月份的輪序首位與結果自動跟著更新。
     */
    function recomputeAll() {
      const monthKeys = new Set([formatMonthKey(App.year, App.month)]);
      Object.keys(state.leaveCounts).forEach((k) => monthKeys.add(k.slice(0, 7)));
      Object.keys(state.monthStartPerson).forEach((k) => monthKeys.add(k));
      Object.keys(state.monthResults).forEach((k) => monthKeys.add(k));
      const sorted = Array.from(monthKeys).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort();
      if (sorted.length === 0) return;

      let [y, m] = sorted[0].split('-').map((v) => parseInt(v, 10));
      const lastKey = sorted[sorted.length - 1];
      for (let guard = 0; guard < 240; guard++) {
        computeMonthSchedule(y, m);
        if (formatMonthKey(y, m) >= lastKey) break;
        ({ year: y, month: m } = Common.addMonths(y, m, 1));
      }
    }

    /** 本月資料異動：清掉下個月的手動首位，讓它自動接續，然後重算並儲存 */
    function onDataChanged() {
      delete state.monthStartPerson[getNextMonthKey(App.year, App.month)];
      recomputeAll();
      savePersistedData();
      renderResultSection();
      updateSaveStatusUI();
      if (typeof window.onOvertimeChanged === 'function') window.onOvertimeChanged();
    }

    function updateSaveStatusUI() {
      const el = document.getElementById('otSaveStatusText');
      if (el) el.textContent = state.lastSavedAt ? `已自動儲存 ${state.lastSavedAt}` : '本機自動儲存';
    }

    // =========================================================================
    // 5. 畫面渲染
    // =========================================================================
    function renderSettings() {
      const startInfo = getEffectiveStartPerson(App.year, App.month);
      const selectEl = document.getElementById('selectStartPerson');
      if (selectEl) {
        selectEl.innerHTML = STAFF.map((name) => (
          `<option value="${name}" ${name === startInfo.person ? 'selected' : ''}>${name}</option>`
        )).join('');
      }

      const hintEl = document.getElementById('startPersonHint');
      if (hintEl) hintEl.textContent = startInfo.source;

      const briefEl = document.getElementById('settingsBrief');
      if (briefEl) briefEl.textContent = `首位：${startInfo.person}`;

      // 星期一(1) ~ 週日(0) 排列
      const order = [1, 2, 3, 4, 5, 6, 0];
      const container = document.getElementById('weekdayMapContainer');
      container.innerHTML = order.map((wd) => {
        const team = state.weekdayMap[wd] || 'A';
        const isA = team === 'A';
        const cls = isA
          ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
          : 'bg-purple-500/20 border-purple-400/50 text-purple-300';
        return `
          <button type="button" data-weekday="${wd}" class="py-2 rounded-xl border ${cls} flex flex-col items-center justify-center gap-0.5 active:scale-95 transition">
            <span class="text-[10px] opacity-80">週${WEEKDAY_NAMES[wd]}</span>
            <span class="text-xs font-extrabold">${team}班</span>
          </button>
        `;
      }).join('');
    }

    function renderTabsUI() {
      const btn1 = document.getElementById('tabBtnLeaveCounts');
      const btn2 = document.getElementById('tabBtnStaffLeave');
      const panel1 = document.getElementById('tabPanelLeaveCounts');
      const panel2 = document.getElementById('tabPanelStaffLeave');
      const resultSec = document.getElementById('resultSection');

      if (state.activeTab === 'leaveCounts') {
        btn1.className = 'py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold transition bg-amber-400 text-black shadow';
        btn2.className = 'py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold transition text-zinc-400 active:bg-white/5';
        panel1.classList.remove('hidden');
        panel2.classList.add('hidden');
        resultSec.classList.remove('hidden');
      } else {
        btn1.className = 'py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold transition text-zinc-400 active:bg-white/5';
        btn2.className = 'py-2.5 px-2 rounded-xl text-xs sm:text-sm font-extrabold transition bg-sky-400 text-black shadow';
        panel1.classList.add('hidden');
        panel2.classList.remove('hidden');
        resultSec.classList.add('hidden');
      }
    }

    function renderLeaveCountsList() {
      const { year, month } = App;
      const daysInMonth = new Date(year, month, 0).getDate();
      const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7; // 週一為 0
      const cells = [];
      let monthTotalDemand = 0;

      for (let i = 0; i < firstWeekday; i++) {
        cells.push('<div class="h-16 sm:h-[72px]"></div>');
      }

      for (let day = 1; day <= daysInMonth; day++) {
        const key = formatDateKey(year, month, day);
        const shift = getCShift(year, month, day);
        const wd = new Date(year, month - 1, day).getDay();

        let dayColor = 'text-zinc-100';
        if (wd === 0) dayColor = 'text-rose-400';
        else if (wd === 6) dayColor = 'text-sky-400';

        // 早／夜班為 C 班上班日，不可排加班，反灰顯示
        if (shift !== '休') {
          const shiftBadge = shift === '早'
            ? '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 leading-none">早</span>'
            : '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-400 leading-none">夜</span>';

          cells.push(`
            <div class="h-16 sm:h-[72px] rounded-xl border border-appBorder/40 bg-[#0b0d12]/40 opacity-35 flex flex-col items-center justify-between py-1.5 px-0.5 select-none">
              <span class="text-xs font-bold tabular-nums leading-none ${dayColor}">${day}</span>
              <span class="h-[11px]"></span>
              ${shiftBadge}
            </div>
          `);
          continue;
        }

        // C 班休假日：可點擊累加加班需求人數
        const team = state.weekdayMap[wd] || 'A';
        const needCount = typeof state.leaveCounts[key] === 'number' ? state.leaveCounts[key] : 0;
        monthTotalDemand += needCount;

        const teamCls = team === 'A'
          ? 'bg-sky-500/20 text-sky-300'
          : 'bg-purple-500/20 text-purple-300';

        const hasNeed = needCount > 0;
        const cellCls = hasNeed
          ? 'bg-amber-500/20 border-amber-400 shadow-sm shadow-amber-500/15'
          : 'bg-appCard/90 border-appBorder hover:border-zinc-500';

        const countTag = hasNeed
          ? `<span class="text-[11px] font-extrabold px-1.5 py-0.5 rounded-md bg-amber-400 text-black leading-none tabular-nums">${needCount}人</span>`
          : '<span class="text-[10px] text-zinc-500 leading-none">0人</span>';

        cells.push(`
          <button type="button" data-leave-date="${key}" class="relative h-16 sm:h-[72px] rounded-xl border ${cellCls} flex flex-col items-center justify-between py-1 px-0.5 active:scale-95 transition">
            <div class="w-full flex items-center justify-between px-1">
              <span class="text-xs font-bold tabular-nums leading-none ${dayColor}">${day}</span>
              <span class="text-[9px] font-extrabold px-1 rounded leading-tight ${teamCls}">${team}</span>
            </div>
            ${countTag}
            <span class="text-[9px] font-semibold text-zinc-400 leading-none">休</span>
          </button>
        `);
      }

      document.getElementById('leaveCountsCalendar').innerHTML = cells.join('');
      const totalEl = document.getElementById('monthDemandTotalText');
      if (totalEl) {
        totalEl.textContent = `本月總需求：${monthTotalDemand} 人次`;
      }
    }

    function renderStaffChipsAndCalendar() {
      const { year, month } = App;
      const { activeStaff } = state;
      const prefix = `${year}-${pad2(month)}-`;

      // 1. 人員 Chips
      const chipsHtml = STAFF.map((name) => {
        const leaveArr = Array.isArray(state.staffSpecialLeaves[name]) ? state.staffSpecialLeaves[name] : [];
        const dutyArr = Array.isArray(state.staffOfficialDuties[name]) ? state.staffOfficialDuties[name] : [];
        const mLeave = leaveArr.filter((k) => k.startsWith(prefix)).length;
        const mDuty = dutyArr.filter((k) => k.startsWith(prefix)).length;
        const isActive = name === activeStaff;

        const baseCls = isActive
          ? 'bg-sky-400 text-black border-sky-300 shadow'
          : 'bg-[#0b0d12] text-zinc-300 border-appBorder active:bg-white/5';

        const badges = [];
        if (mLeave > 0) badges.push(`<span class="text-[10px] px-1 rounded ${isActive ? 'bg-black/20 text-black' : 'bg-sky-500/20 text-sky-300'}">特${mLeave}</span>`);
        if (mDuty > 0) badges.push(`<span class="text-[10px] px-1 rounded ${isActive ? 'bg-black/20 text-black' : 'bg-fuchsia-500/20 text-fuchsia-300'}">公${mDuty}</span>`);

        return `
          <button type="button" data-staff="${name}" class="px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 transition ${baseCls}">
            <span>${name}</span>
            ${badges.join('')}
          </button>
        `;
      }).join('');
      document.getElementById('staffChipsContainer').innerHTML = chipsHtml;

      // 2. 選中人員的月曆
      const leaveSet = getStaffLeaveSet(activeStaff);
      const dutySet = getStaffDutySet(activeStaff);
      const mLeaveCount = Array.from(leaveSet).filter((k) => k.startsWith(prefix)).length;
      const mDutyCount = Array.from(dutySet).filter((k) => k.startsWith(prefix)).length;

      document.getElementById('activeStaffTitle').textContent = `${activeStaff} 的本月特休 / 公差`;
      document.getElementById('activeStaffStatus').textContent = `特休 ${mLeaveCount} 天｜公差 ${mDutyCount} 天`;

      const daysInMonth = new Date(year, month, 0).getDate();
      const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7; // 週一為 0
      const cells = [];

      for (let i = 0; i < firstWeekday; i++) {
        cells.push('<div class="h-16 sm:h-[72px]"></div>');
      }

      for (let day = 1; day <= daysInMonth; day++) {
        const key = formatDateKey(year, month, day);
        const shift = getCShift(year, month, day);
        const wd = new Date(year, month - 1, day).getDay();
        const isSpecialLeave = leaveSet.has(key);
        const isOfficialDuty = dutySet.has(key);
        const offInfo = getConsecutiveOffInfo(activeStaff, year, month, day);
        const isFourDayPass = shift === '休' && offInfo.isQualifyingPass && !isOfficialDuty;
        const workStreakIfOT = shift === '休' && !isOfficialDuty
          ? getConsecutiveWorkStreakIfWorking(activeStaff, year, month, day, null)
          : 0;
        const isSevenDayPass = shift === '休' && !isOfficialDuty && !isFourDayPass && workStreakIfOT >= 7;

        let dayColor = 'text-zinc-100';
        if (wd === 0) dayColor = 'text-rose-400';
        else if (wd === 6) dayColor = 'text-sky-400';

        let shiftBadge = '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-700/40 text-zinc-400 leading-none">休</span>';
        if (shift === '早') shiftBadge = '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 leading-none">早</span>';
        else if (shift === '夜') shiftBadge = '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-400 leading-none">夜</span>';

        let cellCls = 'bg-appCard/80 border-appBorder/80';
        let topTag = '';
        let subTag = '<span class="h-[11px]"></span>';

        if (isOfficialDuty) {
          cellCls = 'bg-fuchsia-500/20 border-fuchsia-400';
          topTag = '<span class="absolute top-0.5 right-0.5 text-[9px] font-extrabold px-1 rounded bg-fuchsia-400 text-black leading-tight">公</span>';
          subTag = '<span class="text-[9px] font-bold text-fuchsia-300 leading-none">公差Pass</span>';
        } else if (isSpecialLeave) {
          cellCls = 'bg-sky-500/20 border-sky-400';
          topTag = '<span class="absolute top-0.5 right-0.5 text-[9px] font-extrabold px-1 rounded bg-sky-400 text-black leading-tight">特</span>';
          if (offInfo.isQualifyingPass) {
            subTag = `<span class="text-[9px] font-bold text-amber-300 leading-none">連休${offInfo.totalDays}</span>`;
          }
        } else if (isFourDayPass) {
          cellCls = 'bg-amber-500/15 border-amber-400/60';
          subTag = '<span class="text-[9px] font-bold text-amber-300 leading-none">連休Pass</span>';
        } else if (isSevenDayPass) {
          cellCls = 'bg-orange-500/15 border-orange-400/60';
          subTag = '<span class="text-[9px] font-bold text-orange-300 leading-none">連7Pass</span>';
        }

        cells.push(`
          <button type="button" data-staff-date="${key}" class="relative h-16 sm:h-[72px] rounded-xl border ${cellCls} flex flex-col items-center justify-between py-1 px-0.5 active:scale-95 transition">
            ${topTag}
            <span class="text-xs font-bold tabular-nums leading-none ${dayColor}">${day}</span>
            ${subTag}
            ${shiftBadge}
          </button>
        `);
      }

      document.getElementById('staffCalendarGrid').innerHTML = cells.join('');
    }

    function renderResultSection() {
      const mKey = formatMonthKey(App.year, App.month);
      const res = state.monthResults[mKey];
      if (!res) return;

      const totalAssigned = res.days.reduce((sum, d) => sum + d.assigned.length, 0);
      const totalRequired = res.days.reduce((sum, d) => sum + d.requiredOT, 0);
      const totalShortage = res.days.reduce((sum, d) => sum + d.shortage, 0);

      document.getElementById('resultTitle').textContent = `${res.year}年${res.month}月 排班結果`;
      document.getElementById('resultSummarySub').textContent = totalShortage > 0
        ? `首位：${res.startPerson}｜已排 ${totalAssigned}/${totalRequired} 人次（尚缺 ${totalShortage} 人次）`
        : `首位：${res.startPerson}｜共排定 ${totalAssigned} 人次加班`;

      document.getElementById('nextMonthStartName').textContent = res.nextStartPerson;

      // 1. 秋宇專屬加班檢視卡片
      const qStats = res.stats[FOCUS_PERSON] || { count: 0, dates: [], passCount: 0, passDates: [] };
      document.getElementById('qiuyuTotalBadge').textContent = `${qStats.count} 天`;

      const qDatesEl = document.getElementById('qiuyuDatesList');
      if (qStats.dates.length === 0) {
        qDatesEl.innerHTML = '<span class="text-xs text-zinc-400">本月目前無輪到加班</span>';
      } else {
        qDatesEl.innerHTML = qStats.dates.map((dStr) => {
          const isDay = dStr.includes('(早班');
          const cls = isDay
            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
            : 'bg-purple-500/20 text-purple-200 border-purple-400/40';
          return `<span class="text-xs font-bold px-2.5 py-1 rounded-lg border tabular-nums ${cls}">${dStr}</span>`;
        }).join('');
      }

      const qPassEl = document.getElementById('qiuyuPassInfo');
      const qInfo = [];
      if (qStats.passDates.length > 0) qInfo.push(`本月 Pass 紀錄：${qStats.passDates.join('、')}`);
      if (qStats.subOutDates && qStats.subOutDates.length > 0) qInfo.push(`請人代班：${qStats.subOutDates.join('、')}`);
      if (qInfo.length > 0) {
        qPassEl.classList.remove('hidden');
        qPassEl.textContent = qInfo.join('｜');
      } else {
        qPassEl.classList.add('hidden');
      }

      // 2. 每日加班明細
      const dailyEl = document.getElementById('dailyResultsList');
      dailyEl.innerHTML = res.days.map((d) => {
        const teamCls = d.team === 'A'
          ? 'bg-sky-500/20 text-sky-300 border-sky-400/30'
          : 'bg-purple-500/20 text-purple-300 border-purple-400/30';

        const daySubsList = Array.isArray(d.subs) ? d.subs : [];
        const assignedHtml = d.assigned.length > 0
          ? d.assigned.map((name) => {
              const sub = daySubsList.find((s) => s.to === name);
              const from = sub ? sub.from : name; // 點代班人時，改的是原加班人的代班設定
              const isFocus = name === FOCUS_PERSON;
              const pillCls = isFocus
                ? 'bg-amber-400 text-black font-extrabold ring-2 ring-amber-300/60'
                : sub
                  ? 'bg-teal-500/20 text-teal-100 border border-dashed border-teal-300/60 font-bold'
                  : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35 font-bold';
              const subTag = sub ? `<span class="text-[10px] font-semibold opacity-80">代${sub.from}</span>` : '';
              return `<button type="button" data-sub-date="${d.dateKey}" data-sub-from="${from}" class="text-xs px-2.5 py-1 rounded-lg flex items-center gap-1 active:scale-95 transition ${pillCls}">${name}${subTag}</button>`;
            }).join('')
          : '<span class="text-xs text-zinc-500">無需加班</span>';

        const coverList = Array.isArray(d.needCover) ? d.needCover : [];
        const coverHtml = coverList.length > 0
          ? `<div class="pt-1.5 mt-1.5 border-t border-amber-400/30 flex flex-wrap gap-1.5 items-center text-[11px]">
               ${coverList.map((c) => `<button type="button" data-sub-date="${d.dateKey}" data-sub-from="${c.person}" class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-400/40 text-left">👉 ${c.person}這天要有人代（${c.reason}），${res.month}/${c.forDay} 代${c.forFrom}才會成立（點此找人）</button>`).join('')}
             </div>`
          : '';
        const issueList = Array.isArray(d.subIssues) ? d.subIssues : [];
        const issueHtml = issueList.length > 0
          ? `<div class="pt-1.5 mt-1.5 border-t border-rose-400/30 flex flex-wrap gap-1.5 items-center text-[11px]">
               ${issueList.map((s) => `<button type="button" data-sub-date="${d.dateKey}" data-sub-from="${s.from}" class="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-400/30 text-left">⚠️ ${s.to} 代 ${s.from} 無效：${s.reason}（點此修改）</button>`).join('')}
             </div>`
          : '';

        const shortageHtml = d.shortage > 0
          ? `<span class="text-xs font-bold px-2 py-0.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-400/40">缺 ${d.shortage} 人</span>`
          : '';

        const passHtml = d.passed.length > 0
          ? `<div class="pt-1.5 mt-1.5 border-t border-appBorder/60 flex flex-wrap gap-1.5 items-center text-[11px] text-zinc-400">
               <span class="text-zinc-500">Pass：</span>
               ${d.passed.map((p) => `<span class="px-1.5 py-0.5 rounded bg-white/5 text-zinc-300">${p.name} (${p.reason}Pass)</span>`).join('')}
             </div>`
          : '';

        return `
          <div class="rounded-xl bg-[#0b0d12]/80 border border-appBorder p-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="text-sm font-bold text-white tabular-nums">${res.month}/${pad2(d.day)} (${d.weekday})</span>
                <span class="text-[11px] font-bold px-1.5 py-0.5 rounded border ${teamCls}">${d.team}班・${d.otShift || ''}</span>
                <span class="text-[11px] text-zinc-400 tabular-nums">需求 ${d.requiredOT} 人</span>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                ${assignedHtml}
                ${shortageHtml}
              </div>
            </div>
            ${passHtml}
            ${issueHtml}
            ${coverHtml}
          </div>
        `;
      }).join('');

      // 3. 11 位人員統計
      const statsEl = document.getElementById('staffStatsList');
      statsEl.innerHTML = STAFF.map((name) => {
        const s = res.stats[name] || { count: 0, dates: [], passCount: 0, passDates: [] };
        const isFocus = name === FOCUS_PERSON;
        const borderCls = isFocus ? 'border-amber-400/50 bg-amber-500/10' : 'border-appBorder bg-[#0b0d12]/70';
        const datesText = s.dates.length > 0 ? s.dates.join('、') : '無';
        const passText = (s.passDates.length > 0 ? `<div class="text-[10px] text-zinc-400 mt-0.5">Pass：${s.passDates.join('、')}</div>` : '')
          + (s.subOutDates && s.subOutDates.length > 0 ? `<div class="text-[10px] text-teal-300/80 mt-0.5">請人代班：${s.subOutDates.join('、')}</div>` : '');

        return `
          <div class="rounded-xl border ${borderCls} p-2.5 flex flex-col justify-between gap-1">
            <div class="flex items-center justify-between">
              <span class="text-xs font-extrabold ${isFocus ? 'text-amber-300' : 'text-white'}">${name}</span>
              <span class="text-xs font-bold tabular-nums ${s.count > 0 ? 'text-emerald-300' : 'text-zinc-500'}">${s.count} 次</span>
            </div>
            <div class="text-[11px] text-zinc-300 tabular-nums leading-relaxed">${datesText}</div>
            ${passText}
          </div>
        `;
      }).join('');
    }

    function copyLineText() {
      const mKey = formatMonthKey(App.year, App.month);
      const res = state.monthResults[mKey];
      if (!res) return;

      const lines = [
        `【${res.year}年${res.month}月 C班預排加班表】`,
        `輪序首位：${res.startPerson}｜下月首位：${res.nextStartPerson}`,
        '----------------',
      ];

      res.days.forEach((d) => {
        if (d.requiredOT === 0 && d.passed.length === 0) return;
        const daySubsList = Array.isArray(d.subs) ? d.subs : [];
        const names = d.assigned.length > 0
          ? d.assigned.map((n) => {
              const sub = daySubsList.find((s) => s.to === n);
              return sub ? `${n}(代${sub.from})` : n;
            }).join('、')
          : '無';
        const shortStr = d.shortage > 0 ? `（缺${d.shortage}人）` : '';
        const passStr = d.passed.length > 0
          ? ` [${d.passed.map((p) => `${p.name}-${p.reason}Pass`).join('、')}]`
          : '';
        lines.push(`${res.month}/${pad2(d.day)}(${d.weekday}) ${d.team}班${d.otShift ? `(${d.otShift})` : ''}：${names}${shortStr}${passStr}`);
      });

      lines.push('----------------');
      lines.push('【個人次數統計】');
      STAFF.forEach((name) => {
        const s = res.stats[name];
        if (!s) return;
        const datePart = s.dates.length > 0 ? `（${s.dates.join('、')}）` : '';
        lines.push(`${name}：${s.count}次${datePart}`);
      });

      Common.copyText(lines.join('\n'), '已複製 LINE 文字版排班表！');
    }


    // =========================================================================
    // 代班設定視窗
    // =========================================================================
    let subPicker = null; // { dateKey, from }

    /** 用「試算」判斷每個人能不能幫 from 代這天：把代班套上去重算當月，看有沒有被規則擋下 */
    function getSubOptions(dateKey, from) {
      const { year, month } = Common.parseDateKey(dateKey);
      const original = state.substitutions[dateKey];
      const backup = original ? { ...original } : null;
      const options = [];

      STAFF.forEach((name) => {
        if (name === from) return;
        state.substitutions[dateKey] = { ...(backup || {}), [from]: name };
        computeMonthSchedule(year, month);
        const res = state.monthResults[formatMonthKey(year, month)];
        const dayRes = res && res.days.find((d) => d.dateKey === dateKey);
        const ok = dayRes && dayRes.subs.some((s) => s.from === from && s.to === name);
        const issue = dayRes && dayRes.subIssues.find((s) => s.from === from);
        options.push({ name, ok: Boolean(ok), reason: ok ? '' : (issue ? issue.reason : '無法代班') });
      });

      if (backup) state.substitutions[dateKey] = backup;
      else delete state.substitutions[dateKey];
      recomputeAll();
      return options;
    }

    function ensureSubPickerEl() {
      let el = document.getElementById('subPicker');
      if (el) return el;
      el = document.createElement('div');
      el.id = 'subPicker';
      el.className = 'hidden fixed inset-0 z-50 bg-black/60 flex items-end justify-center';
      el.innerHTML = `
        <div class="w-full max-w-md bg-appCard border-t border-appBorder rounded-t-3xl p-4 space-y-3 max-h-[80vh] overflow-y-auto" style="padding-bottom: calc(20px + env(safe-area-inset-bottom));">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h3 id="subPickerTitle" class="text-sm font-extrabold text-white"></h3>
              <p class="text-[11px] text-zinc-400 mt-0.5">代班人同樣受全部規則限制（公差、連休、連上 7 天、1–15 號最多 3 天、每月最多 5 天）</p>
            </div>
            <button type="button" data-sub-close class="w-8 h-8 shrink-0 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center">✕</button>
          </div>
          <div id="subPickerCurrent"></div>
          <div id="subPickerList" class="grid grid-cols-2 gap-1.5"></div>
        </div>`;
      document.body.appendChild(el);

      el.addEventListener('click', (e) => {
        if (e.target === el || e.target.closest('[data-sub-close]')) {
          closeSubPicker();
          return;
        }
        const pick = e.target.closest('button[data-sub-pick]');
        if (pick && subPicker) {
          setSubstitution(subPicker.dateKey, subPicker.from, pick.getAttribute('data-sub-pick'));
          return;
        }
        if (e.target.closest('[data-sub-clear]') && subPicker) {
          setSubstitution(subPicker.dateKey, subPicker.from, null);
        }
      });
      return el;
    }

    function openSubPicker(dateKey, from) {
      subPicker = { dateKey, from };
      const el = ensureSubPickerEl();
      const { month, day } = Common.parseDateKey(dateKey);
      const current = state.substitutions[dateKey] && state.substitutions[dateKey][from];

      document.getElementById('subPickerTitle').textContent = `${month}/${day} 找人幫「${from}」代班`;
      document.getElementById('subPickerCurrent').innerHTML = current
        ? `<div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-teal-500/10 border border-teal-400/30 text-xs">
             <span class="text-teal-200">目前：<b>${current}</b> 代 ${from}</span>
             <button type="button" data-sub-clear class="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 font-bold">取消代班</button>
           </div>`
        : '';

      const options = getSubOptions(dateKey, from);
      document.getElementById('subPickerList').innerHTML = options.map((o) => {
        const isCur = o.name === current;
        if (o.ok) {
          return `<button type="button" data-sub-pick="${o.name}" class="px-3 py-2.5 rounded-xl border text-left active:scale-95 transition ${isCur ? 'bg-teal-400 text-black border-teal-300' : 'bg-[#0b0d10] border-teal-400/40 text-white'}">
                    <span class="block text-sm font-extrabold">${o.name}</span>
                    <span class="block text-[10px] ${isCur ? 'text-black/70' : 'text-teal-300'}">${isCur ? '目前代班人' : '可以代班'}</span>
                  </button>`;
        }
        return `<div class="px-3 py-2.5 rounded-xl border border-appBorder/60 bg-[#0b0d10]/50 opacity-50">
                  <span class="block text-sm font-bold text-zinc-400">${o.name}</span>
                  <span class="block text-[10px] text-rose-300">${o.reason}</span>
                </div>`;
      }).join('');

      el.classList.remove('hidden');
    }

    function closeSubPicker() {
      subPicker = null;
      const el = document.getElementById('subPicker');
      if (el) el.classList.add('hidden');
    }

    function setSubstitution(dateKey, from, to) {
      if (to) {
        state.substitutions[dateKey] = { ...(state.substitutions[dateKey] || {}), [from]: to };
      } else if (state.substitutions[dateKey]) {
        delete state.substitutions[dateKey][from];
        if (Object.keys(state.substitutions[dateKey]).length === 0) delete state.substitutions[dateKey];
      }
      closeSubPicker();
      onDataChanged();
      renderStaffChipsAndCalendar();
      Common.showToast(to ? `已設定 ${to} 代 ${from}（${Common.parseDateKey(dateKey).month}/${Common.parseDateKey(dateKey).day}）` : `已取消 ${from} 的代班`);
    }

    /** 只把重算後的結果寫回本機（不更新「已自動儲存」時間），避免下個月輪序首位因結果沒存而跑掉 */
    function persistQuietly() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(exportData()));
      } catch (err) {
        // 忽略無痕模式儲存限制
      }
    }

    function render() {
      recomputeAll();
      persistQuietly();
      renderSettings();
      renderTabsUI();
      renderLeaveCountsList();
      renderStaffChipsAndCalendar();
      renderResultSection();
      updateSaveStatusUI();
    }

    // =========================================================================
    // 6. 事件綁定
    // =========================================================================
    function bindEvents() {
      document.getElementById('btnToggleSettings').addEventListener('click', () => {
        state.settingsOpen = !state.settingsOpen;
        document.getElementById('settingsBody').classList.toggle('hidden', !state.settingsOpen);
        document.getElementById('settingsChevron').classList.toggle('rotate-180', state.settingsOpen);
      });

      document.getElementById('selectStartPerson').addEventListener('change', (e) => {
        state.monthStartPerson[formatMonthKey(App.year, App.month)] = e.target.value;
        onDataChanged();
        renderSettings();
      });

      document.getElementById('weekdayMapContainer').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-weekday]');
        if (!btn) return;
        const wd = parseInt(btn.getAttribute('data-weekday'), 10);
        state.weekdayMap[wd] = state.weekdayMap[wd] === 'A' ? 'B' : 'A';
        renderSettings();
        renderLeaveCountsList();
        onDataChanged();
      });

      document.getElementById('tabBtnLeaveCounts').addEventListener('click', () => {
        state.activeTab = 'leaveCounts';
        renderTabsUI();
      });
      document.getElementById('tabBtnStaffLeave').addEventListener('click', () => {
        state.activeTab = 'staffLeave';
        renderTabsUI();
      });

      // 加班需求人數點擊累加（0 -> 1 -> ... -> 5 -> 0）
      document.getElementById('leaveCountsCalendar').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-leave-date]');
        if (!btn) return;
        const dateKey = btn.getAttribute('data-leave-date');
        if (!dateKey) return;
        const curr = typeof state.leaveCounts[dateKey] === 'number' ? state.leaveCounts[dateKey] : 0;
        const next = curr >= 5 ? 0 : curr + 1;
        if (next === 0) delete state.leaveCounts[dateKey];
        else state.leaveCounts[dateKey] = next;
        renderLeaveCountsList();
        onDataChanged();
        renderSettings();
      });

      document.getElementById('btnResetMonthLeaves').addEventListener('click', () => {
        const prefix = `${App.year}-${pad2(App.month)}-`;
        Object.keys(state.leaveCounts).forEach((k) => {
          if (k.startsWith(prefix)) delete state.leaveCounts[k];
        });
        Object.keys(state.substitutions).forEach((k) => {
          if (k.startsWith(prefix)) delete state.substitutions[k];
        });
        renderLeaveCountsList();
        onDataChanged();
        Common.showToast('已重置本月加班需求人數');
      });

      document.getElementById('staffChipsContainer').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-staff]');
        if (!btn) return;
        state.activeStaff = btn.getAttribute('data-staff');
        renderStaffChipsAndCalendar();
      });

      // 人員月曆點擊：早/夜切預排特休、休切公差
      document.getElementById('staffCalendarGrid').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-staff-date]');
        if (!btn) return;
        const dateKey = btn.getAttribute('data-staff-date');
        if (!dateKey) return;
        const { year, month, day } = Common.parseDateKey(dateKey);
        const person = state.activeStaff;

        if (getCShift(year, month, day) === '休') {
          const dutySet = getStaffDutySet(person);
          if (dutySet.has(dateKey)) dutySet.delete(dateKey);
          else dutySet.add(dateKey);
          state.staffOfficialDuties[person] = Array.from(dutySet).sort();
        } else {
          const leaveSet = getStaffLeaveSet(person);
          if (leaveSet.has(dateKey)) leaveSet.delete(dateKey);
          else leaveSet.add(dateKey);
          state.staffSpecialLeaves[person] = Array.from(leaveSet).sort();
        }
        onDataChanged();
        renderStaffChipsAndCalendar();
      });

      document.getElementById('btnClearStaffMonthLeave').addEventListener('click', () => {
        const person = state.activeStaff;
        const prefix = `${App.year}-${pad2(App.month)}-`;
        if (Array.isArray(state.staffSpecialLeaves[person])) {
          state.staffSpecialLeaves[person] = state.staffSpecialLeaves[person].filter((k) => !k.startsWith(prefix));
        }
        if (Array.isArray(state.staffOfficialDuties[person])) {
          state.staffOfficialDuties[person] = state.staffOfficialDuties[person].filter((k) => !k.startsWith(prefix));
        }
        onDataChanged();
        renderStaffChipsAndCalendar();
        Common.showToast(`已清除 ${person} 本月的預排特休與公差`);
      });

      document.getElementById('btnCopyLine').addEventListener('click', copyLineText);

      // 點每日明細的人名（或無效代班提示）→ 設定代班
      document.getElementById('dailyResultsList').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-sub-date]');
        if (!btn) return;
        openSubPicker(btn.getAttribute('data-sub-date'), btn.getAttribute('data-sub-from'));
      });
    }

    // =========================================================================
    // 7. 對外介面：給開店排班分頁匯出秋宇加班到 iOS 行事曆
    // =========================================================================
    /** 回傳秋宇所有已排加班 [{ dateKey, team, shift: '早' | '夜' }]，依日期排序 */
    function getFocusOvertimeDays() {
      recomputeAll();
      const out = [];
      Object.keys(state.monthResults).sort().forEach((mKey) => {
        const res = state.monthResults[mKey];
        if (!res || !Array.isArray(res.days)) return;
        res.days.forEach((d) => {
          if (Array.isArray(d.assigned) && d.assigned.includes(FOCUS_PERSON)) {
            out.push({ dateKey: d.dateKey, team: d.team, shift: d.otShift || Common.teamShiftZh(d.team, res.year, res.month, d.day) });
          }
        });
      });
      return out;
    }

    function init() {
      loadPersistedData();
      bindEvents();
    }

    window.Overtime = {
      FOCUS_PERSON,
      STORAGE_KEY,
      init,
      render,
      getFocusOvertimeDays,
      exportData,
      importData(data) {
        applyData(data);
        recomputeAll();
        savePersistedData();
      },
    };
})();
