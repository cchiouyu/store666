// =========================================================================
// 共用工具：日期、C 班 28 天輪班、Toast、剪貼簿、iOS 行事曆 (.ics)
// 開店排班與預排加班兩個分頁共用這一份，班表只需要在這裡維護。
// =========================================================================
(function () {
  const MS_PER_DAY = 86400000;
  const ANCHOR_UTC_MS = Date.UTC(2026, 11, 14); // 2026-12-14 = C 班早班第 1 天（週期 index 0）

  // D=早班、N=夜班、O=休假
  const C_SHIFT_CYCLE_28 = [
    'D', 'D', 'O', 'O', 'D', 'D', 'D',
    'O', 'O', 'D', 'D', 'O', 'O', 'O',
    'N', 'N', 'O', 'O', 'N', 'N', 'N',
    'O', 'O', 'N', 'N', 'O', 'O', 'O',
  ];
  const SHIFT_ZH = { D: '早', N: '夜', O: '休' };

  const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDateKey(year, month, day) {
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  function formatMonthKey(year, month) {
    return `${year}-${pad2(month)}`;
  }

  function parseDateKey(key) {
    const [y, m, d] = key.split('-').map((v) => parseInt(v, 10));
    return { year: y, month: m, day: d };
  }

  function addMonths(year, month, delta) {
    const d = new Date(year, month - 1 + delta, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  }

  function utcMsToDateKey(utcMs) {
    const d = new Date(utcMs);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }

  /** 回傳 'D' | 'N' | 'O' */
  function shiftCodeByUTC(utcMs) {
    const diff = Math.round((utcMs - ANCHOR_UTC_MS) / MS_PER_DAY);
    const idx = ((diff % 28) + 28) % 28;
    return C_SHIFT_CYCLE_28[idx];
  }

  function shiftCode(year, month, day) {
    return shiftCodeByUTC(Date.UTC(year, month - 1, day));
  }

  /**
   * 各班相對 C 班的週期位移（天）：A 班 = C 班晚 7 天、B 班 = C 班早 7 天。
   * 以 2026-12-16（C 班休）A 班夜班、B 班早班校正。C 班休假日 A/B 必定一早一夜。
   */
  const TEAM_OFFSET = { C: 0, A: 21, B: 7 };

  /** 某班在某日的班別：'D' | 'N' | 'O' */
  function teamShiftCode(team, year, month, day) {
    const offset = TEAM_OFFSET[team] || 0;
    return shiftCodeByUTC(Date.UTC(year, month - 1, day) + offset * MS_PER_DAY);
  }

  /** 某班在某日的班別：'早' | '夜' | '休' */
  function teamShiftZh(team, year, month, day) {
    return SHIFT_ZH[teamShiftCode(team, year, month, day)];
  }

  /** 回傳 '早' | '夜' | '休' */
  function shiftZhByUTC(utcMs) {
    return SHIFT_ZH[shiftCodeByUTC(utcMs)];
  }

  function shiftZh(year, month, day) {
    return SHIFT_ZH[shiftCode(year, month, day)];
  }

  // ---------------- Toast / 剪貼簿 ----------------
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('opacity-0');
    el.classList.add('opacity-100');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('opacity-100');
      el.classList.add('opacity-0');
    }, 2800);
  }

  function copyText(text, successMsg) {
    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(successMsg);
      } catch (err) {
        showToast('複製失敗，請手動選取複製');
      }
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  // ---------------- iOS 行事曆 (.ics) ----------------
  function escapeICS(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  function utcStamp() {
    const d = new Date();
    return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
  }

  function compactDate(year, month, day) {
    const d = new Date(Date.UTC(year, month - 1, day));
    return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;
  }

  /**
   * events: [{ uid, dateKey, summary, description?, allDay: true }]
   *      或 [{ uid, dateKey, summary, description?, startHour, endHour }]
   */
  function buildICS(events) {
    const dtstamp = utcStamp();
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Shop Open Schedule//TW//ZH',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-TIMEZONE:Asia/Taipei',
      'BEGIN:VTIMEZONE',
      'TZID:Asia/Taipei',
      'BEGIN:STANDARD',
      'TZOFFSETFROM:+0800',
      'TZOFFSETTO:+0800',
      'TZNAME:CST',
      'DTSTART:19700101T000000',
      'END:STANDARD',
      'END:VTIMEZONE',
    ];

    events.forEach((ev) => {
      const { year, month, day } = parseDateKey(ev.dateKey);
      const compact = compactDate(year, month, day);
      lines.push('BEGIN:VEVENT', `UID:${ev.uid}`, `DTSTAMP:${dtstamp}`);
      if (ev.allDay) {
        lines.push(
          `DTSTART;VALUE=DATE:${compact}`,
          `DTEND;VALUE=DATE:${compactDate(year, month, day + 1)}`
        );
      } else {
        lines.push(
          `DTSTART;TZID=Asia/Taipei:${compact}T${pad2(ev.startHour)}0000`,
          `DTEND;TZID=Asia/Taipei:${compact}T${pad2(ev.endHour)}0000`
        );
      }
      lines.push(`SUMMARY:${escapeICS(ev.summary)}`);
      if (ev.description) lines.push(`DESCRIPTION:${escapeICS(ev.description)}`);
      lines.push('END:VEVENT');
    });

    lines.push('END:VCALENDAR', '');
    return lines.join('\r\n');
  }

  function downloadICS(events, filename) {
    if (!events.length) {
      showToast('沒有可匯出的行事曆事件');
      return;
    }
    try {
      const blob = new Blob([buildICS(events)], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast(`已產生 ${events.length} 筆行事曆！請點 Safari 網址旁「↓」下載項目開啟並點「全部加入」`);
    } catch (err) {
      console.error('匯出 ICS 失敗:', err);
      showToast('匯出失敗，請確認使用 Safari 瀏覽器開啟');
    }
  }

  // 版次：每次更新網站時 +1，並同步修改 version.json 與 index.html 的 ?v=
  const APP_VERSION = 9;

  window.Common = {
    APP_VERSION,
    MS_PER_DAY,
    WEEKDAY_NAMES,
    pad2,
    formatDateKey,
    formatMonthKey,
    parseDateKey,
    addMonths,
    utcMsToDateKey,
    shiftCode,
    shiftCodeByUTC,
    shiftZh,
    shiftZhByUTC,
    teamShiftCode,
    teamShiftZh,
    showToast,
    copyText,
    buildICS,
    downloadICS,
  };

  // 兩個分頁共用的目前檢視月份
  const now = new Date();
  window.App = {
    today: now,
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  };
})();
