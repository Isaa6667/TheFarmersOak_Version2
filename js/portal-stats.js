/*
 * Statistics for the staff portal: adds up the game activity for any period and draws the heatmaps.
 * Used by portal.js (pages) and portal-pdf.js (reports) through window.PortalStats.
 */
(() => {
  "use strict";

  const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  // One green, light to dark. The first step means nothing was recorded.
  const RAMP = ["#edf2eb", "#cbe2ce", "#93c5a0", "#55a070", "#2f7d4f", "#1a4a30"];
  const DAY = 86400000;

  const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

  /* ---------- Dates are "YYYY-MM-DD" strings in UK time, as the game records them ---------- */
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const addDays = (day, count) => new Date(Date.parse(day) + count * DAY).toISOString().slice(0, 10);
  const weekday = day => (new Date(day).getUTCDay() + 6) % 7;
  /** Days from one date to another, counting both. */
  const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  const formatDay = (day, options) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...options });
  const longDate = day => formatDay(String(day).slice(0, 10), { day: "numeric", month: "short", year: "numeric" });
  const shortDay = day => formatDay(day, { day: "numeric", month: "short" });
  const hourLabel = hour => `${String(hour).padStart(2, "0")}:00`;

  const hm = seconds => {
    const minutes = Math.round((seconds || 0) / 60);
    const hours = Math.floor(minutes / 60);
    return hours ? `${hours}h ${String(minutes % 60).padStart(2, "0")}m` : `${minutes}m`;
  };

  /** 0 for nothing, otherwise 1 to 5 against the highest value. */
  const heatLevel = (value, max) => value > 0 && max > 0 ? Math.min(5, Math.max(1, Math.ceil(value / max * 5))) : 0;

  /** The change from the period before. */
  function change(now, before) {
    if (!before && !now) return { tone: "flat", text: "Same as the period before" };
    if (!before) return { tone: "up", text: "None in the period before" };
    const percent = Math.round((now - before) / before * 100);
    if (!percent) return { tone: "flat", text: "Same as the period before" };
    return { tone: percent > 0 ? "up" : "down", text: `${percent > 0 ? "Up" : "Down"} ${Math.abs(percent)}% on the period before` };
  }

  /* ---------- Adding up ---------- */
  const emptyGrid = () => Array.from({ length: 7 }, () => new Array(24).fill(0));

  function addHours(grid, day, hours) {
    const row = grid[weekday(day)];
    for (const [hour, secs] of Object.entries(hours || {})) row[hour] += secs;
  }

  function peakOf(grid) {
    let peak = null;
    grid.forEach((row, day) => row.forEach((secs, hour) => {
      if (secs > 0 && (!peak || secs > peak.secs)) peak = { day, hour, secs };
    }));
    return peak;
  }

  /** The team's weekday and hour totals, from the daily list everyone can see. */
  function teamGrid(daily, from, to) {
    const grid = emptyGrid();
    for (const item of daily) if (item.day >= from && item.day <= to) addHours(grid, item.day, item.h);
    return grid;
  }

  /** Bars for a trend chart: one a day up to about a month, one a week for longer periods. */
  function columnsFor(byDay, from, to) {
    const size = daysBetween(from, to) > 45 ? 7 : 1;
    const columns = [];
    // Weeks are counted back from the last day, so the newest bar is always a full week.
    let start = size === 1 ? from : addDays(to, -(Math.ceil(daysBetween(from, to) / 7) * 7 - 1));
    for (; start <= to; start = addDays(start, size)) {
      const first = start < from ? from : start;
      const column = { day: first, end: addDays(start, size - 1), label: shortDay(first), game: 0, duty: 0 };
      for (let i = 0; i < size; i++) {
        const item = byDay[addDays(start, i)];
        if (item) { column.game += item.game; column.duty += item.duty; }
      }
      columns.push(column);
    }
    return columns;
  }

  /** Everything about these people between two dates. Each needs `days`, which only management gets for others. */
  function analyse(people, from, to) {
    const grid = emptyGrid();
    const byDay = {};
    const totals = { game: 0, duty: 0, shifts: 0, sessions: 0 };
    const rows = people.map(person => {
      const row = { ...person, game: 0, duty: 0, shifts: 0, sessions: 0, daysActive: 0, byDay: {} };
      for (const [day, item] of Object.entries(person.days || {})) {
        if (day < from || day > to) continue;
        row.game += item.g;
        row.duty += item.d;
        row.shifts += item.sh;
        row.sessions += item.s;
        if (item.g > 0) { row.daysActive++; row.byDay[day] = item.g; }
        const team = byDay[day] ||= { game: 0, duty: 0 };
        team.game += item.g;
        team.duty += item.d;
        addHours(grid, day, item.h);
      }
      for (const key of Object.keys(totals)) totals[key] += row[key];
      return row;
    }).sort((a, b) => b.game - a.game || b.rank - a.rank);
    return {
      ...totals, people: rows, active: rows.filter(row => row.game > 0).length,
      byDay, grid, peak: peakOf(grid), columns: columnsFor(byDay, from, to)
    };
  }

  /* ---------- Drawing ---------- */
  const cellStyle = (value, max) => `style="background:${RAMP[heatLevel(value, max)]}"`;
  const legend = max => `<div class="heat-legend" aria-hidden="true"><span>None</span>${RAMP.map(color => `<i style="background:${color}"></i>`).join("")}<span>up to ${hm(max)}</span></div>`;

  /** Weekday by hour. A real table, so screen readers can read every value. */
  function weekHeatmap(grid, { weeks = 0, caption = "Time in game by weekday and hour" } = {}) {
    const max = Math.max(0, ...grid.flat());
    const peak = peakOf(grid);
    if (!peak) return '<p class="portal-muted">No time in game recorded for this period.</p>';
    const head = Array.from({ length: 24 }, (_, hour) => `<th scope="col"><span class="sr">${hourLabel(hour)}</span>${hour % 3 ? "" : `<span aria-hidden="true">${hourLabel(hour)}</span>`}</th>`).join("");
    const body = grid.map((row, day) => `<tr><th scope="row">${WEEKDAYS[day].slice(0, 3)}</th>${row.map((secs, hour) => {
      const tip = `${WEEKDAYS[day]}, ${hourLabel(hour)} to ${hourLabel((hour + 1) % 24)}|${secs ? hm(secs) : "Nobody in game"}${secs && weeks > 1.5 ? `|about ${hm(secs / weeks)} a week` : ""}`;
      return `<td ${cellStyle(secs, max)} data-tip="${esc(tip)}"><span class="sr">${secs ? hm(secs) : "none"}</span></td>`;
    }).join("")}<td class="heat-total">${hm(row.reduce((sum, secs) => sum + secs, 0))}</td></tr>`).join("");
    return `<div class="heat-scroll" tabindex="0" role="group" aria-label="${esc(caption)}"><table class="heat heat-week"><caption class="sr">${esc(caption)}</caption>
        <thead><tr><td></td>${head}<th scope="col" class="heat-total">Total</th></tr></thead><tbody>${body}</tbody></table></div>
      <div class="heat-foot"><p class="portal-muted">Busiest: ${WEEKDAYS[peak.day]}, ${hourLabel(peak.hour)} to ${hourLabel((peak.hour + 1) % 24)}</p>${legend(max)}</div>`;
  }

  /** One person's days: a square a day, a column a week. byDay is { day: seconds }. */
  function calendarHeatmap(byDay, from, to) {
    const start = addDays(from, -weekday(from));
    const weeks = Math.ceil(daysBetween(start, to) / 7);
    const max = Math.max(0, ...Object.values(byDay));
    const active = Object.keys(byDay).length;
    let lastMonth = "";
    const months = Array.from({ length: weeks }, (_, week) => {
      const month = formatDay(addDays(start, week * 7), { month: "short" });
      const shown = month === lastMonth ? "" : month;
      lastMonth = month;
      return `<span style="grid-column:${week + 2};grid-row:1">${shown}</span>`;
    }).join("");
    const labels = [0, 2, 4, 6].map(row => `<span style="grid-column:1;grid-row:${row + 2}">${WEEKDAYS[row].slice(0, 3)}</span>`).join("");
    let cells = "";
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const at = daysBetween(start, day) - 1;
      const tip = `${formatDay(day, { weekday: "long", day: "numeric", month: "long" })}|${byDay[day] ? hm(byDay[day]) : "Not in game"}`;
      cells += `<i style="grid-column:${Math.floor(at / 7) + 2};grid-row:${at % 7 + 2};background:${RAMP[heatLevel(byDay[day] || 0, max)]}" data-tip="${esc(tip)}"></i>`;
    }
    return `<div class="heat-scroll"><div class="heat-calendar" role="img" aria-label="In game on ${active} of ${daysBetween(from, to)} days">${months}${labels}${cells}</div></div>
      <div class="heat-foot"><p class="portal-muted">In game on ${active} of ${daysBetween(from, to)} days</p>${max ? legend(max) : ""}</div>`;
  }

  /** Staff down the side, days (or weeks, for long periods) across. nameCell(person) returns the first cell's HTML. */
  function peopleHeatmap(people, columns, nameCell) {
    const sum = (person, column) => {
      let total = 0;
      for (let day = column.day; day <= column.end; day = addDays(day, 1)) total += person.byDay[day] || 0;
      return total;
    };
    const rows = people.map(person => ({ person, values: columns.map(column => sum(person, column)) }));
    const max = Math.max(0, ...rows.flatMap(row => row.values));
    const weekly = columns.length > 0 && columns[0].day !== columns[0].end;
    const every = weekly ? 4 : columns.length > 14 ? 7 : 1;
    return `<div class="heat-scroll" tabindex="0" role="group" aria-label="Time in game for each staff member"><table class="heat heat-people"><caption class="sr">Time in game for each staff member</caption>
        <thead><tr><th scope="col">Staff member</th>${columns.map((column, index) => `<th scope="col"><span class="sr">${longDate(column.day)}</span>${index % every ? "" : `<span aria-hidden="true">${esc(shortDay(column.day))}</span>`}</th>`).join("")}<th scope="col" class="heat-total">Total</th></tr></thead>
        <tbody>${rows.map(({ person, values }) => `<tr><th scope="row">${nameCell(person)}</th>${values.map((secs, index) => {
          const column = columns[index];
          const when = weekly ? `${shortDay(column.day)} to ${shortDay(column.end)}` : formatDay(column.day, { weekday: "long", day: "numeric", month: "long" });
          return `<td ${cellStyle(secs, max)} data-tip="${esc(`${person.name}, ${when}|${secs ? hm(secs) : "Not in game"}`)}"><span class="sr">${secs ? hm(secs) : "none"}</span></td>`;
        }).join("")}<td class="heat-total">${hm(person.game)}</td></tr>`).join("")}</tbody></table></div>
      <div class="heat-foot"><p class="portal-muted">Each square is one ${weekly ? "week" : "day"}</p>${max ? legend(max) : ""}</div>`;
  }

  /** Time in game, with the part spent on duty at the bottom of each bar. */
  function trendChart(columns, { people } = {}) {
    const max = Math.max(1, ...columns.map(column => column.game));
    const every = Math.ceil(columns.length / 8);
    return `<div class="day-chart" role="img" aria-label="Time in game from ${esc(longDate(columns[0].day))} to ${esc(longDate(columns.at(-1).end))}">${columns.map((column, index) => {
      const when = column.day === column.end ? formatDay(column.day, { weekday: "long", day: "numeric", month: "long" }) : `${shortDay(column.day)} to ${shortDay(column.end)}`;
      const tip = `${when}|${hm(column.game)} in game|${hm(column.duty)} on duty${people?.[column.day] === undefined ? "" : `|${people[column.day]} staff`}`;
      return `<div class="day-col" data-tip="${esc(tip)}">
        <div class="day-bar" style="height:calc((100% - 1.5rem) * ${(column.game / max).toFixed(4)})"><span style="height:${column.game ? Math.min(100, column.duty / column.game * 100) : 0}%"></span></div>
        <small>${index % every ? "" : esc(column.label)}</small></div>`;
    }).join("")}</div>`;
  }

  /* ---------- Tooltip: any element with data-tip="Title|line|line" ---------- */
  const tip = document.createElement("div");
  tip.className = "portal-tip";
  tip.hidden = true;
  tip.setAttribute("aria-hidden", "true");

  document.addEventListener("pointerover", event => {
    const target = event.target.closest?.("[data-tip]");
    if (!target) { tip.hidden = true; return; }
    const [title, ...lines] = target.dataset.tip.split("|");
    tip.innerHTML = `<strong>${esc(title)}</strong>${lines.map(line => `<span>${esc(line)}</span>`).join("")}`;
    // An open dialog covers the page, so the tooltip has to live inside it.
    const host = target.closest("dialog") || document.body;
    if (tip.parentNode !== host) host.append(tip);
    tip.hidden = false;
    const box = target.getBoundingClientRect();
    const left = Math.min(Math.max(8, box.left + box.width / 2 - tip.offsetWidth / 2), document.documentElement.clientWidth - tip.offsetWidth - 8);
    const above = box.top - tip.offsetHeight - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above < 8 ? box.bottom + 8 : above}px`;
  });
  document.addEventListener("scroll", () => { tip.hidden = true; }, true);

  window.PortalStats = {
    WEEKDAYS, RAMP, hm, heatLevel, change, today, addDays, weekday, daysBetween, longDate, shortDay, hourLabel,
    analyse, teamGrid, columnsFor, weekHeatmap, calendarHeatmap, peopleHeatmap, trendChart
  };
})();
