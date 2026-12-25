(() => {
  "use strict";

  /* ------------------------------------------------------------------
     Constants
     ------------------------------------------------------------------ */
  const STATUS_LABELS = {
    active: "Active",
    loa: "Leave of absence",
    suspended: "Suspended",
    inactive: "Inactive",
    terminated: "Terminated"
  };

  // Mirrors ACTION_TYPES in functions/_shared/staff.js
  const ACTION_TYPES = {
    promotion: { label: "Promotion", tone: "good", changesRole: true },
    demotion: { label: "Demotion", tone: "warn", changesRole: true },
    transfer: { label: "Department transfer", tone: "neutral", changesRole: true },
    commendation: { label: "Commendation", tone: "good" },
    training: { label: "Training completed", tone: "good" },
    verbal_warning: { label: "Verbal warning", tone: "warn" },
    warning: { label: "Written warning", tone: "bad" },
    strike: { label: "Strike", tone: "bad" },
    loa: { label: "Leave of absence", tone: "neutral", hasEnd: true },
    suspension: { label: "Suspension", tone: "bad", hasEnd: true },
    reinstatement: { label: "Reinstatement", tone: "good" },
    termination: { label: "Termination", tone: "bad" },
    other: { label: "Other", tone: "neutral" }
  };

  const VIEWS = {
    overview: ["Staff portal", "Overview"],
    directory: ["People", "Staff directory"],
    departments: ["People", "Departments"],
    applications: ["Recruitment", "Applications"],
    record: ["You", "My record"],
    activity: ["People", "Activity"],
    rota: ["Workspace", "Shift rota"],
    documents: ["Workspace", "Documents"],
    affiliates: ["Workspace", "Affiliates"],
    bookings: ["Website", "Booking requests"],
    website: ["Website", "Reviews, gallery and staff of the month"],
    leave: ["You", "Leave requests"],
    settings: ["You", "Settings"],
    moderation: ["Moderation", "Game bans"],
    statistics: ["Management", "Statistics"],
    reports: ["Management", "Reports"],
    audit: ["Management", "Audit log"]
  };
  const MANAGEMENT_VIEWS = new Set(["audit", "reports", "statistics"]);
  const MANAGEMENT_RANK = 180;

  const state = {
    me: null,
    canManage: false,
    members: [],
    departments: [],
    directoryError: "",
    applications: null,
    applicationError: "",
    appFilter: "pending",
    member: null,
    drawerTab: "profile",
    loaded: new Set()
  };

  /* ------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------ */
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

  async function api(path, { method = "GET", body } = {}) {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    let data = {};
    try { data = await response.json(); } catch { /* non-JSON error page */ }
    if (!response.ok || data.ok === false) {
      const error = new Error(data.error || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const dateTimeFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

  function formatDate(value) {
    if (!value) return "";
    const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
    return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
  }

  function formatDateTime(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : dateTimeFormat.format(date);
  }

  function timeAgo(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const seconds = Math.round((Date.now() - date.getTime()) / 1000);
    if (seconds < 60) return "just now";
    const steps = [[60, "minute"], [24, "hour"], [7, "day"], [4.35, "week"], [12, "month"], [Infinity, "year"]];
    let amount = seconds / 60;
    for (const [size, unit] of steps) {
      if (amount < size) {
        const whole = Math.floor(amount);
        return `${whole} ${unit}${whole === 1 ? "" : "s"} ago`;
      }
      amount /= size;
    }
    return formatDate(value);
  }

  const today = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };

  const memberName = member => member?.display_name || member?.roblox_username || "Unknown";
  const avatar = (member, className = "portal-avatar") =>
    `<img class="${className}" src="${esc(member.avatar_url || `/api/avatar?user=${encodeURIComponent(member.roblox_user_id)}`)}" alt="" loading="lazy" width="40" height="40">`;
  const statusPill = status => `<span class="pill pill-${esc(status)}">${esc(STATUS_LABELS[status] || status)}</span>`;
  const deptTag = (name, color) => name
    ? `<span class="dept-tag" style="--dept:${esc(color || "#23422f")}"><i></i>${esc(name)}</span>`
    : `<span class="portal-muted">Unassigned</span>`;
  const actionLabel = type => ACTION_TYPES[type]?.label || type;

  let toastTimer;
  function toast(message, isError = false) {
    const element = $("#portal-toast");
    element.textContent = message;
    element.classList.toggle("error", isError);
    element.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { element.hidden = true; }, isError ? 6000 : 3500);
  }

  async function withBusy(button, task) {
    if (button) button.disabled = true;
    try { return await task(); }
    catch (error) { toast(error.message, true); return undefined; }
    finally { if (button) button.disabled = false; }
  }

  function departmentOptions(selected, { blank = "No department" } = {}) {
    return `<option value="">${esc(blank)}</option>` + state.departments.map(department =>
      `<option value="${esc(department.id)}" ${department.id === selected ? "selected" : ""}>${esc(department.name)}</option>`).join("");
  }

  /* ------------------------------------------------------------------
     Navigation
     ------------------------------------------------------------------ */
  const sidebar = $("#portal-sidebar");
  const menuButton = $(".portal-menu");
  const scrim = $(".portal-scrim");

  function setSidebar(open) {
    sidebar.classList.toggle("open", open);
    scrim.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
  }

  menuButton.addEventListener("click", () => setSidebar(!sidebar.classList.contains("open")));
  scrim.addEventListener("click", () => setSidebar(false));

  function currentView() {
    const name = location.hash.replace("#", "");
    if (!VIEWS[name]) return "overview";
    if (MANAGEMENT_VIEWS.has(name) && !state.canManage) return "overview";
    if (name === "affiliates" && state.affiliatesChecked && !state.canEditAffiliates) return "overview";
    // Until the permissions have loaded these pages show "Loading"; loadWebsite() moves anyone without access.
    if (name === "website" && state.website && !state.website.can?.website) return "overview";
    if (name === "bookings" && state.website && !state.website.can?.bookings) return "overview";
    if (name === "moderation" && state.settings && !canModerate()) return "overview";
    return name;
  }

  function showView() {
    const name = currentView();
    $$(".portal-view").forEach(view => view.classList.toggle("active", view.dataset.view === name));
    $$(".portal-nav-item[data-view]").forEach(link => {
      if (link.dataset.view === name) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const [eyebrow, title] = VIEWS[name];
    $("#portal-eyebrow").textContent = eyebrow;
    $("#portal-title").textContent = title;
    document.title = `${title} | Staff Portal | The Farmers Oak`;
    setSidebar(false);
    loadView(name);
  }

  window.addEventListener("hashchange", showView);

  function loadView(name) {
    if (name === "record" && !state.loaded.has("record")) loadRecord();
    if (name === "activity" && !state.loaded.has("activity")) loadActivity();
    if (name === "audit") loadAudit();
    if (name === "rota") loadRota();
    if (name === "documents" && !state.loaded.has("documents")) loadDocuments();
    if (name === "affiliates" && !state.loaded.has("affiliates")) loadAffiliates();
    if (name === "leave") loadLeave();
    if (name === "settings") renderSettings();
    if (name === "moderation") loadModeration();
    if (name === "statistics") loadStatistics();
    if (name === "reports") loadReports();
    if ((name === "website" || name === "bookings") && state.website) loadWebsite();
  }

  /* ------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------ */
  document.addEventListener("DOMContentLoaded", boot);

  async function boot() {
    const params = new URLSearchParams(location.search);
    const loginErrors = {
      oauth: "Roblox sign-in was cancelled or expired. Please try again.",
      token: "Roblox did not accept the sign-in. Please try again.",
      user: "Your Roblox profile could not be read. Please try again.",
      config: "The staff portal is not fully configured yet. Contact management."
    };

    try {
      state.me = await api("/api/staff/me");
    } catch (error) {
      $("#portal-login").hidden = false;
      $("#portal-user").innerHTML = "<span>Not signed in</span>";
      const message = loginErrors[params.get("error")] || (error.status === 403 ? error.message : "");
      if (message) $("#portal-login-message").textContent = message;
      return;
    }

    state.canManage = Boolean(state.me.canManage);
    $$("[data-management]").forEach(element => { element.hidden = !state.canManage; });
    $$("[data-staff-only]").forEach(element => { element.hidden = state.canManage; });
    renderUser();
    $("#portal-content").hidden = false;
    state.settingsReady = loadSettings();
    state.directoryReady = loadDirectory();
    state.affiliatesReady = loadAffiliates();
    state.websiteReady = loadWebsite();
    showView();

    await Promise.all([state.directoryReady, loadApplications(), state.settingsReady, state.affiliatesReady]);
    if (currentView() === "settings") renderSettings();
    renderOverview();
    loadLeaveCount();
    if (state.canManage) loadRecentActions();
    if (!state.canManage) loadOverviewRecord();
    // Background load for the directory's game activity column and profiles; cached server-side for a minute.
    if (!state.loaded.has("activity")) loadActivity();
  }

  function renderUser() {
    const user = state.me.user || {};
    const role = state.me.groupRole || (state.canManage ? "Management" : "Staff");
    $("#portal-user").innerHTML = `${user.picture ? `<img src="${esc(user.picture)}" alt="">` : ""}
      <span class="portal-user-text"><strong>${esc(user.name || user.username)}</strong><small>${esc(role)}</small></span>`;
  }

  /* ------------------------------------------------------------------
     Directory
     ------------------------------------------------------------------ */
  async function loadDirectory() {
    try {
      const data = await api("/api/staff/directory");
      state.members = data.members || [];
      state.departments = data.departments || [];
      state.directoryError = "";
      state.sync = data.sync || null;
      // A background sync started: fetch again once it has had time to finish.
      if (state.sync?.running && !state.syncRecheck) {
        state.syncRecheck = setTimeout(async () => {
          state.syncRecheck = null;
          await loadDirectory();
          renderOverview();
        }, 6000);
      }
    } catch (error) {
      state.directoryError = error.message;
    }
    renderSyncStatus();
    const filter = $("#directory-department");
    const previous = filter.value;
    filter.innerHTML = departmentOptions("", { blank: "All departments" }) + `<option value="__none">No department</option>`;
    filter.value = previous;
    if (filter.value !== previous) filter.value = "";
    renderDirectory();
    renderDepartments();
  }

  async function refreshAll() {
    await loadDirectory();
    renderOverview();
    if (state.canManage) loadRecentActions();
  }

  const inactiveDays = () => state.settings?.inactiveDays || 7;

  /**
   * How recently someone was in game, from the Activity data:
   * state "active" | "inactive" (no game time for inactiveDays()+ days, or never tracked) | "unknown" (no data).
   */
  function gameActivity(member) {
    const data = state.activity;
    if (!data?.ok || !Array.isArray(data.people)) return { state: "unknown" };
    const person = data.people.find(item => item.userId === String(member.roblox_user_id));
    if (!person) {
      // Beyond the tracked list the page reads, absence proves nothing.
      return data.truncated ? { state: "unknown" } : { state: "inactive", lastSeen: null };
    }
    const cutoff = Date.now() / 1000 - inactiveDays() * 86400;
    return { state: (person.lastSeen || 0) >= cutoff ? "active" : "inactive", lastSeen: person.lastSeen || null };
  }

  function gameActivityCell(member) {
    const activity = gameActivity(member);
    if (activity.state === "unknown") {
      return state.activity ? '<span class="portal-muted">–</span>' : '<span class="portal-muted">Loading…</span>';
    }
    const when = activity.lastSeen ? timeAgo(fromUnix(activity.lastSeen)) : "Never in game";
    const title = activity.lastSeen ? `Last in game ${formatDateTime(fromUnix(activity.lastSeen))}` : "The game has never tracked this account";
    return activity.state === "inactive"
      ? `<span class="game-activity" title="${esc(title)}"><span class="pill pill-suspended">Inactive</span><small>${esc(when)}</small></span>`
      : `<span class="game-activity" title="${esc(title)}"><span>${esc(when)}</span></span>`;
  }

  function filteredMembers() {
    const query = $("#directory-search").value.trim().toLowerCase();
    const department = $("#directory-department").value;
    const status = $("#directory-status").value;
    return state.members.filter(member => {
      if (department === "__none" ? member.department_id : department && member.department_id !== department) return false;
      if (status === "game-inactive") { if (gameActivity(member).state !== "inactive") return false; }
      else if (status && member.status !== status) return false;
      if (!query) return true;
      return [member.display_name, member.roblox_username, member.position, member.group_role, member.discord_username, member.department_name]
        .some(value => String(value || "").toLowerCase().includes(query));
    });
  }

  function renderDirectory() {
    const body = $("#directory-body");
    const empty = $("#directory-empty");
    const table = $("#directory-table");

    if (state.directoryError) {
      body.innerHTML = "";
      table.hidden = true;
      empty.hidden = false;
      empty.textContent = state.directoryError;
      $("#directory-count").textContent = "";
      return;
    }

    const members = filteredMembers();
    $("#directory-count").textContent = members.length === state.members.length
      ? `${state.members.length} staff`
      : `${members.length} of ${state.members.length} shown`;

    if (!members.length) {
      table.hidden = true;
      empty.hidden = false;
      empty.textContent = state.members.length
        ? "No staff match those filters."
        : state.canManage
          ? "No one is in the directory yet. Everyone ranked 10 or above (trainees included) is imported automatically once Roblox sync is set up (see the note above), or add someone by hand."
          : "The directory is empty for now.";
      body.innerHTML = "";
      return;
    }

    table.hidden = false;
    empty.hidden = true;
    body.innerHTML = members.map(member => {
      const rank = member.group_rank === 0
        ? `<span class="rank-low">${esc(member.group_role || "Below staff rank")}</span>`
        : member.group_role ? `${esc(member.group_role)} <span class="portal-muted">(${esc(member.group_rank)})</span>` : `<span class="portal-muted">Not synced</span>`;
      const flags = [];
      if (member.active_warnings) flags.push(`<span class="flag flag-warn">${member.active_warnings} warning${member.active_warnings === 1 ? "" : "s"}</span>`);
      if (member.disciplinary_notes) flags.push(`<span class="flag flag-warn">${member.disciplinary_notes} disciplinary note${member.disciplinary_notes === 1 ? "" : "s"}</span>`);
      if (member.note_count) flags.push(`<span class="flag">${member.note_count} note${member.note_count === 1 ? "" : "s"}</span>`);
      return `<tr data-user="${esc(member.roblox_user_id)}">
        <td><button type="button" class="member-open" data-open="${esc(member.roblox_user_id)}"><span class="member-cell">${avatar(member)}<span><strong>${esc(memberName(member))}</strong><small>@${esc(member.roblox_username)}</small></span></span></button></td>
        <td>${member.position ? esc(member.position) : '<span class="portal-muted">&ndash;</span>'}</td>
        <td>${deptTag(member.department_name, member.department_color)}</td>
        <td>${rank}</td>
        <td>${statusPill(member.status)}</td>
        <td>${gameActivityCell(member)}</td>
        ${state.canManage ? `<td><div class="record-flags">${flags.join("") || '<span class="portal-muted">&ndash;</span>'}</div></td>` : ""}
      </tr>`;
    }).join("");
  }

  ["input", "change"].forEach(type => {
    $("#directory-search").addEventListener(type, renderDirectory);
    $("#directory-department").addEventListener(type, renderDirectory);
    $("#directory-status").addEventListener(type, renderDirectory);
  });

  $("#directory-body").addEventListener("click", event => {
    const row = event.target.closest("tr[data-user]");
    if (row) openMember(row.dataset.user);
  });

  // Any [data-open] button elsewhere in the page (feeds, audit log, department leads) opens that member.
  document.addEventListener("click", event => {
    const opener = event.target.closest("[data-open]");
    if (opener && !opener.closest("#directory-body")) openMember(opener.dataset.open, { tab: opener.dataset.openTab });
  });

  function renderSyncStatus() {
    const status = $("#directory-sync");
    const sync = state.sync;
    if (!sync) { status.hidden = true; return; }
    status.hidden = false;
    status.classList.remove("is-error");
    if (!sync.configured) {
      status.classList.add("is-error");
      status.innerHTML = state.canManage
        ? "<strong>Roblox sync is off.</strong> Add a secret named <code>ROBLOX_API_KEY</code> in Cloudflare (Workers &amp; Pages → thefarmersoak-version2 → Settings → Variables and Secrets), then redeploy."
        : "Roblox sync is not set up yet. Ask management.";
    } else if (sync.running) {
      status.textContent = "Syncing with the Roblox group…";
    } else if (sync.last && !sync.last.ok) {
      status.classList.add("is-error");
      status.innerHTML = `<strong>Last Roblox sync failed</strong> (${esc(timeAgo(sync.last.at))}): ${esc(sync.last.error)}`;
    } else if (sync.last) {
      status.textContent = `Synced with the Roblox group ${timeAgo(sync.last.at)} · updates automatically every ${sync.everyMinutes} minutes`;
    } else {
      status.textContent = `Syncs with the Roblox group automatically every ${sync.everyMinutes} minutes.`;
    }
  }

  $("#sync-button").addEventListener("click", event => withBusy(event.currentTarget, async () => {
    event.currentTarget.textContent = "Syncing…";
    try {
      const result = await api("/api/staff/sync", { method: "POST", body: {} });
      toast(result.summary);
      await refreshAll();
    } finally {
      $("#sync-button").textContent = "Sync now";
    }
  }));

  /* Look up / add member dialog */
  const memberDialog = $("#member-dialog");
  let lookedUp = null;

  function resetLookup() {
    lookedUp = null;
    $("#lookup-result").hidden = true;
    $("#lookup-result").innerHTML = "";
    $("#member-add-fields").hidden = false;
    $("#member-submit").hidden = false;
  }

  $("#add-member-button").addEventListener("click", () => {
    const form = $("#member-form");
    form.reset();
    resetLookup();
    form.joinedAt.value = today();
    $("[data-department-select]", form).innerHTML = departmentOptions("");
    $(".portal-form-error", form).hidden = true;
    memberDialog.showModal();
    form.username.focus();
  });

  $("#member-form").username.addEventListener("input", () => { if (lookedUp) resetLookup(); });
  $("#member-form").username.addEventListener("keydown", event => {
    if (event.key === "Enter" && !lookedUp) { event.preventDefault(); $("#lookup-button").click(); }
  });

  $("#lookup-button").addEventListener("click", event => withBusy(event.currentTarget, async () => {
    const form = $("#member-form");
    const error = $(".portal-form-error", form);
    const username = form.username.value.trim();
    error.hidden = true;
    if (!form.username.checkValidity()) { form.username.reportValidity(); return; }
    try {
      lookedUp = await api(`/api/staff/lookup?username=${encodeURIComponent(username)}`);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
      return;
    }
    const { roblox, group, discord, inDirectory } = lookedUp;
    const rankText = group == null ? "Group rank unavailable"
      : group.rank ? `${group.name} (rank ${group.rank})` : "Not in The Farmers Oak group";
    const discordText = !discord.configured ? '<span class="portal-muted">Bloxlink not set up</span>'
      : discord.error ? `<span class="portal-muted">${esc(discord.error)}</span>`
      : discord.found ? (discord.username
          ? `<strong>${esc(discord.username)}</strong> <span class="portal-muted">(${esc(discord.discordId)})</span>`
          : `<strong>Linked</strong> <span class="portal-muted">ID ${esc(discord.discordId)}</span>`)
      : '<span class="portal-muted">No Discord linked in Bloxlink</span>';

    $("#lookup-result").innerHTML = `<div class="lookup-card">
      <img class="portal-avatar" src="${esc(roblox.avatarUrl)}" alt="" width="64" height="64">
      <div>
        <strong>${esc(roblox.displayName)}</strong> <span class="portal-muted">@${esc(roblox.username)}</span>
        <dl>
          <div><dt>Group</dt><dd>${esc(rankText)}</dd></div>
          <div><dt>Discord</dt><dd>${discordText}</dd></div>
          <div><dt>Directory</dt><dd>${inDirectory ? statusPill(lookedUp.profile.status) : '<span class="portal-muted">Not added yet</span>'}</dd></div>
        </dl>
        <p class="drawer-links"><a href="${esc(roblox.profileUrl)}" target="_blank" rel="noopener">Roblox profile ↗</a>
          ${discord.found ? `<a href="https://discord.com/users/${esc(discord.discordId)}" target="_blank" rel="noopener">Discord profile ↗</a>` : ""}
          ${inDirectory ? `<button type="button" class="link-button" data-open="${esc(roblox.id)}" data-close>Open their record</button>` : ""}</p>
      </div>
    </div>`;
    $("#lookup-result").hidden = false;
    $("#member-add-fields").hidden = inDirectory;
    $("#member-submit").hidden = inDirectory;
    if (discord.found) {
      if (!form.discordId.value) form.discordId.value = discord.discordId;
      if (!form.discordUsername.value && discord.username) form.discordUsername.value = discord.username;
    }
    if (!form.position.value && group?.rank) form.position.placeholder = group.name;
  }));

  $("#member-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const error = $(".portal-form-error", form);
    const submit = $("button[type=submit]", form);
    const body = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    error.hidden = true;
    try {
      const result = await api("/api/staff/directory", { method: "POST", body });
      memberDialog.close();
      toast(`${body.username} added to the directory.`);
      await refreshAll();
      openMember(result.userId);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });

  /* ------------------------------------------------------------------
     Member drawer
     ------------------------------------------------------------------ */
  const drawer = $("#member-drawer");

  async function openMember(userId, { tab } = {}) {
    if (!userId) return;
    if (!state.canManage && userId !== String(state.me.user.sub)) return;
    if (state.member?.userId !== userId) state.noteFilter = "all";
    state.drawerTab = tab || (state.member?.userId === userId ? state.drawerTab : "profile");
    if (!drawer.open) drawer.showModal();
    if (state.member?.userId !== userId) {
      $("#drawer-head-content").innerHTML = '<p class="portal-muted" style="color:var(--sage)">Loading staff record…</p>';
      $("#drawer-body").innerHTML = "";
    }
    try {
      state.member = await api(`/api/staff/member?user=${encodeURIComponent(userId)}`);
      renderDrawer();
    } catch (error) {
      $("#drawer-body").innerHTML = `<p class="portal-form-error">${esc(error.message)}</p>`;
    }
  }

  drawer.addEventListener("close", () => { state.member = null; });

  $$(".drawer-tabs [data-tab]").forEach(button => button.addEventListener("click", () => {
    state.drawerTab = button.dataset.tab;
    renderDrawer();
  }));

  function renderDrawer() {
    const data = state.member;
    if (!data) return;
    const profile = data.profile;
    if (!state.canManage && state.drawerTab === "notes") state.drawerTab = "profile";

    $$(".drawer-tabs [data-tab]").forEach(button => {
      button.setAttribute("aria-selected", String(button.dataset.tab === state.drawerTab));
      if (button.dataset.tab === "notes") button.hidden = !state.canManage || !profile;
    });
    $("#tab-count-notes").textContent = data.notes.length ? `(${data.notes.length})` : "";
    $("#tab-count-actions").textContent = data.actions.length ? `(${data.actions.length})` : "";

    if (!profile) {
      $("#drawer-head-content").innerHTML = `<div class="drawer-identity"><div><h2 id="drawer-name">Not in the directory</h2><p>Roblox user ${esc(data.userId)}</p></div></div>`;
      $("#drawer-body").innerHTML = '<p class="portal-empty">This account has no directory profile. Management can add it from the Staff directory.</p>';
      return;
    }

    $("#drawer-head-content").innerHTML = `<div class="drawer-identity">
      ${avatar(profile)}
      <div>
        <h2 id="drawer-name">${esc(memberName(profile))}</h2>
        <p>@${esc(profile.roblox_username)}${profile.position ? ` · ${esc(profile.position)}` : ""}</p>
        ${statusPill(profile.status)}
      </div>
    </div>`;

    const body = $("#drawer-body");
    if (state.drawerTab === "notes") body.innerHTML = renderNotesTab(data);
    else if (state.drawerTab === "actions") body.innerHTML = renderActionsTab(data);
    else if (state.drawerTab === "activity") body.innerHTML = renderPersonActivity(profile.roblox_user_id);
    else body.innerHTML = renderProfileTab(data);
    body.scrollTop = 0;
    if (state.drawerTab === "actions") syncActionFields();
  }

  function renderProfileTab({ profile }) {
    const isSelf = profile.roblox_user_id === String(state.me.user.sub);
    const isAbove = Number(profile.group_rank || 0) > Number(state.me.rank || 0);
    const facts = [
      ["Department", deptTag(profile.department_name, profile.department_color)],
      ["Position", esc(profile.position || "–")],
      ["Roblox group role", profile.group_role ? `${esc(profile.group_role)}${profile.group_rank != null ? ` (rank ${esc(profile.group_rank)})` : ""}` : "Not synced"],
      ["Status", statusPill(profile.status)],
      ["Discord", profile.discord_username || profile.discord_id
        ? `${profile.discord_username ? esc(profile.discord_username) : `<span title="Discord ID: add the username by hand, or it fills in with DISCORD_BOT_TOKEN set">ID ${esc(profile.discord_id)}</span>`}${profile.discord_source === "bloxlink" ? ' <span class="pill pill-active" title="Filled in automatically from Bloxlink">Bloxlink</span>' : ""}`
        : "–"],
      ["Timezone", esc(profile.timezone || "–")],
      ["Joined", esc(formatDate(profile.joined_at) || "–")],
      ["Last synced", esc(profile.last_synced_at ? timeAgo(profile.last_synced_at) : "Never")]
    ];
    if (state.canManage) facts.splice(5, 0, ["Discord ID", esc(profile.discord_id || "–")]);
    const played = state.activity?.people?.find(person => person.userId === String(profile.roblox_user_id));
    if (played) {
      facts.push(
        ["In game (7 days)", `${hm(played.week.game)} <span class="portal-muted">· ${hm(played.week.duty)} on duty</span>`],
        ["Last in game", esc(played.lastSeen ? timeAgo(fromUnix(played.lastSeen)) : "Never")]
      );
    }

    const summary = `<section class="drawer-section">
      <h3>Summary</h3>
      <dl class="drawer-facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
      ${profile.bio && !state.canManage ? `<p style="white-space:pre-wrap;margin-top:1rem">${esc(profile.bio)}</p>` : ""}
      <p class="drawer-links">
        <a href="https://www.roblox.com/users/${encodeURIComponent(profile.roblox_user_id)}/profile" target="_blank" rel="noopener">Roblox profile ↗</a>
        ${profile.discord_id ? `<a href="https://discord.com/users/${encodeURIComponent(profile.discord_id)}" target="_blank" rel="noopener">Discord profile ↗</a>` : ""}
        ${state.canManage && !isSelf ? `<button type="button" class="link-button" data-find-discord>${profile.discord_id ? "Refresh Discord from Bloxlink" : "Find Discord via Bloxlink"}</button>` : ""}
      </p>
    </section>`;

    if (!state.canManage) return summary;
    if (isSelf || isAbove) return `${summary}
    <section class="drawer-section">
      <p class="portal-muted" style="font-size:.85rem">${isSelf ? "You cannot edit or remove your own staff profile." : "You cannot manage staff ranked above you."}</p>
    </section>`;

    const statusOptions = Object.entries(STATUS_LABELS).map(([value, label]) =>
      `<option value="${value}" ${profile.status === value ? "selected" : ""}>${label}</option>`).join("");

    return `${summary}
    <section class="drawer-section">
      <h3>Edit profile</h3>
      <form class="portal-form" id="profile-form">
        <div class="portal-form-grid">
          <label>Display name<input name="displayName" maxlength="50" value="${esc(profile.display_name || "")}"></label>
          <label>Position<input name="position" maxlength="60" value="${esc(profile.position || "")}"></label>
          <label>Department<select name="departmentId">${departmentOptions(profile.department_id)}</select></label>
          <label>Status<select name="status">${statusOptions}</select></label>
          <label>Discord username<input name="discordUsername" maxlength="50" value="${esc(profile.discord_username || "")}"></label>
          <label>Discord ID<input name="discordId" maxlength="20" inputmode="numeric" value="${esc(profile.discord_id || "")}"></label>
          <label>Timezone<input name="timezone" maxlength="50" placeholder="e.g. GMT, EST" value="${esc(profile.timezone || "")}"></label>
          <label>Joined<input name="joinedAt" type="date" value="${esc(profile.joined_at || "")}"></label>
        </div>
        <label>Bio / responsibilities<textarea name="bio" rows="3" maxlength="1000">${esc(profile.bio || "")}</textarea></label>
        <p class="portal-muted" style="font-size:.85rem">Status changes made here are not logged as HR actions. Use the Actions tab for leave, suspensions and other formal changes.</p>
        <div class="portal-form-actions"><button class="btn" type="submit">Save profile</button></div>
      </form>
    </section>
    <section class="drawer-section">
      <h3>Remove from directory</h3>
      <div class="danger-zone">
        <p>Removes ${esc(memberName(profile))} from the directory. Their notes and HR actions are kept and reappear if they are added again. A Roblox sync will re-add them while they hold a staff rank.</p>
        <button class="btn danger small" type="button" data-remove-member>Remove from directory</button>
      </div>
    </section>`;
  }

  const NOTE_CATEGORIES = {
    general: "General",
    disciplinary: "Disciplinary",
    performance: "Performance",
    commendation: "Commendation",
    follow_up: "Follow-up"
  };
  state.noteFilter = "all";
  const noteBadge = category => `<span class="note-cat note-cat-${esc(category || "general")}">${esc(NOTE_CATEGORIES[category] || "General")}</span>`;

  /** Active warnings, strikes and suspensions, plus disciplinary notes, at a glance. */
  function conductSummary(actions, notes) {
    const active = actions.filter(action => action.status === "active");
    const count = type => active.filter(action => action.action_type === type).length;
    const items = [
      ["Verbal warnings", count("verbal_warning")],
      ["Written warnings", count("warning")],
      ["Strikes", count("strike")],
      ["Suspensions", count("suspension")],
      ["Disciplinary notes", notes.filter(note => note.category === "disciplinary").length]
    ];
    const total = items.reduce((sum, [, value]) => sum + value, 0);
    return `<div class="conduct ${total ? "has-issues" : ""}">
      <strong>${total ? "Conduct record" : "Clean conduct record"}</strong>
      <div class="conduct-items">${items.map(([label, value]) =>
        `<span class="${value ? "is-set" : ""}"><b>${value}</b> ${label}</span>`).join("")}</div>
    </div>`;
  }

  function renderNotesTab({ notes, actions }) {
    const myId = String(state.me.user.sub);
    const isSelf = state.member?.profile?.roblox_user_id === myId;
    const isAbove = Number(state.member?.profile?.group_rank || 0) > Number(state.me.rank || 0);
    const shown = state.noteFilter === "all" ? notes : notes.filter(note => (note.category || "general") === state.noteFilter);
    const counts = notes.reduce((map, note) => ({ ...map, [note.category || "general"]: (map[note.category || "general"] || 0) + 1 }), {});
    const filters = `<div class="portal-tabs note-filters" role="tablist" aria-label="Filter notes">
      <button type="button" role="tab" data-note-filter="all" aria-selected="${state.noteFilter === "all"}">All (${notes.length})</button>
      ${Object.entries(NOTE_CATEGORIES).filter(([key]) => counts[key]).map(([key, label]) =>
        `<button type="button" role="tab" data-note-filter="${key}" aria-selected="${state.noteFilter === key}">${esc(label)} (${counts[key]})</button>`).join("")}
    </div>`;
    const list = shown.length ? shown.map(note => `
      <article class="note-card ${note.pinned ? "pinned" : ""} note-${esc(note.category || "general")}" data-note="${esc(note.id)}">
        <div class="note-meta">
          ${noteBadge(note.category)}
          ${note.pinned ? '<span class="note-pin">📌 Pinned</span>' : ""}
          <span>${esc(note.created_by_name || "Unknown")}</span>
          <time datetime="${esc(note.created_at)}" title="${esc(formatDateTime(note.created_at))}">${esc(timeAgo(note.created_at))}</time>
          ${note.updated_at && note.updated_at !== note.created_at ? "<span>· edited</span>" : ""}
          <span class="spacer"></span>
          ${!isSelf && !isAbove ? `<button type="button" class="link-button" data-pin-note="${note.pinned ? 0 : 1}">${note.pinned ? "Unpin" : "Pin"}</button>` : ""}
          ${!isSelf && !isAbove && note.created_by === myId ? '<button type="button" class="link-button" data-edit-note>Edit</button>' : ""}
          ${!isSelf && !isAbove ? '<button type="button" class="link-button danger" data-delete-note>Delete</button>' : ""}
        </div>
        <p data-note-body>${esc(note.body)}</p>
      </article>`).join("") : `<p class="portal-empty">${notes.length ? "No notes in this category." : "No notes yet. Notes are visible to management only."}</p>`;

    const categoryOptions = Object.entries(NOTE_CATEGORIES).map(([key, label]) => `<option value="${key}">${esc(label)}</option>`).join("");
    const compose = isSelf || isAbove ? `<section class="drawer-section"><p class="portal-muted" style="font-size:.85rem">${isSelf ? "You cannot add or manage notes on your own record." : "You cannot manage notes for staff ranked above you."}</p></section>` : `<section class="drawer-section">
      <form class="drawer-compose portal-form" id="note-form">
        <div class="portal-form-grid">
          <label>Type of note<select name="category">${categoryOptions}</select></label>
          <span></span>
        </div>
        <label>Note<textarea name="body" rows="3" maxlength="4000" required placeholder="What happened, feedback, follow-ups… only management can see notes."></textarea></label>
        <p class="portal-muted note-hint" data-note-hint hidden>Disciplinary notes are informal records. For a formal warning, strike or suspension, log it in the Actions tab.</p>
        <div class="portal-form-actions">
          <label class="portal-check"><input type="checkbox" name="pinned"> Pin to top</label>
          <button class="btn" type="submit">Add note</button>
        </div>
      </form>
    </section>`;
    return `<section class="drawer-section">${conductSummary(actions, notes)}</section>
    ${compose}
    <section class="drawer-section"><h3>Notes</h3>${notes.length ? filters : ""}${list}</section>`;
  }

  function renderTimeline(actions, { allowRevoke, canApprove = false }) {
    if (!actions.length) return '<p class="portal-empty">No HR actions on record.</p>';
    return `<div class="timeline">${actions.map(action => {
      const type = ACTION_TYPES[action.action_type] || { label: action.action_type, tone: "neutral" };
      const revoked = action.status === "revoked";
      const pending = action.status === "pending_approval";
      const rejected = action.status === "rejected";
      const range = action.expires_at
        ? `${formatDate(action.effective_at)} – ${formatDate(action.expires_at)}`
        : formatDate(action.effective_at || action.created_at);
      return `<article class="timeline-item tone-${type.tone} ${revoked ? "revoked" : ""}" data-action="${esc(action.id)}">
        <header><strong>${esc(type.label)}</strong><span class="portal-muted">${esc(range)}</span></header>
        <p>${esc(action.details)}</p>
        <div class="note-meta">
          <span>Logged by ${esc(action.created_by_name || "Unknown")} · ${esc(formatDate(action.created_at))}</span>
          ${revoked ? `<span class="pill pill-revoked">Revoked${action.revoked_by_name ? ` by ${esc(action.revoked_by_name)}` : ""}</span>` : ""}
          ${pending ? '<span class="pill">Awaiting Landlord approval</span>' : ""}
          ${rejected ? `<span class="pill pill-revoked">Rejected${action.reviewed_by_name ? ` by ${esc(action.reviewed_by_name)}` : ""}</span>` : ""}
          <span class="spacer"></span>
          ${allowRevoke && !revoked && !rejected && !pending ? '<button type="button" class="link-button danger" data-revoke-action>Revoke</button>' : ""}
          ${allowRevoke && (revoked || rejected) ? '<button type="button" class="link-button danger" data-delete-action>Delete permanently</button>' : ""}
          ${canApprove && pending ? '<button type="button" class="link-button" data-approve-action>Approve</button><button type="button" class="link-button danger" data-reject-action>Reject</button>' : ""}
        </div>
        ${revoked && action.revoke_reason ? `<p class="portal-muted" style="font-size:.88rem">Reason: ${esc(action.revoke_reason)}</p>` : ""}
      </article>`;
    }).join("")}</div>`;
  }

  function renderHrRecords(records) {
    if (!records?.length) return "";
    return `<section class="drawer-section"><h3>Earlier HR records</h3>${records.map(record => `
      <article class="note-card"><div class="note-meta"><strong>${esc(record.record_type)}</strong><span>${esc(formatDate(record.created_at))}</span></div><p>${esc(record.details)}</p></article>`).join("")}</section>`;
  }

  function renderActionsTab({ profile, actions, hrRecords }) {
    const isSelf = profile.roblox_user_id === String(state.me.user.sub);
    const isAbove = Number(profile.group_rank || 0) > Number(state.me.rank || 0);
    const typeOptions = Object.entries(ACTION_TYPES).map(([value, type]) => `<option value="${value}">${esc(type.label)}</option>`).join("");
    const compose = state.canManage && !isSelf && !isAbove ? `<section class="drawer-section">
      <form class="drawer-compose portal-form" id="action-form">
        <div class="portal-form-grid">
          <label>Action<select name="type" required>${typeOptions}</select></label>
          <label>Effective from<input name="effectiveAt" type="date" value="${today()}"></label>
        </div>
        <div class="portal-form-grid" data-for="end">
          <label>Ends on<input name="expiresAt" type="date"></label>
        </div>
        <div class="portal-form-grid" data-for="role">
          <label>New position<input name="position" maxlength="60" placeholder="${esc(profile.position || "Leave blank to keep")}"></label>
          <label>New department<select name="departmentId">${departmentOptions("", { blank: "Keep current" })}</select></label>
        </div>
        <label>Reason / details<textarea name="details" rows="3" maxlength="2000" required></textarea></label>
        <p class="portal-muted" style="font-size:.85rem" data-status-hint></p>
        <div class="portal-form-actions"><button class="btn" type="submit">Log action</button></div>
      </form>
    </section>` : (isSelf
      ? '<section class="drawer-section"><p class="portal-muted" style="font-size:.85rem">You cannot log or revoke staff actions on your own record.</p></section>'
      : (isAbove ? '<section class="drawer-section"><p class="portal-muted" style="font-size:.85rem">You cannot manage staff ranked above you.</p></section>' : ""));

    const canApprove = Number(state.me.rank || 0) >= 255;
    return `<section class="drawer-section">${conductSummary(actions, state.member?.notes || [])}</section>${compose}<section class="drawer-section"><h3>HR history</h3>${renderTimeline(actions, { allowRevoke: state.canManage && !isSelf && !isAbove, canApprove })}</section>${renderHrRecords(hrRecords)}`;
  }

  function syncActionFields() {
    const form = $("#action-form");
    if (!form) return;
    const type = ACTION_TYPES[form.type.value] || {};
    $("[data-for=end]", form).hidden = !type.hasEnd;
    $("[data-for=role]", form).hidden = !type.changesRole;
    const hints = {
      loa: "Sets their status to Leave of absence. Revoking this action returns them to Active.",
      suspension: "Sets their status to Suspended. Revoking this action returns them to Active.",
      termination: "Sets their status to Terminated and hides them from non-management staff.",
      reinstatement: "Sets their status back to Active."
    };
    $("[data-status-hint]", form).textContent = hints[form.type.value] || "";
  }

  drawer.addEventListener("change", event => {
    if (event.target.matches("#action-form [name=type]")) syncActionFields();
    if (event.target.matches("#note-form [name=category]")) {
      $("[data-note-hint]", drawer).hidden = event.target.value !== "disciplinary";
    }
  });

  drawer.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target;
    const submit = $("button[type=submit]", form);
    const userId = state.member?.profile?.roblox_user_id;
    if (!userId) return;
    const values = Object.fromEntries(new FormData(form));

    await withBusy(submit, async () => {
      if (form.id === "profile-form") {
        const result = await api("/api/staff/directory", { method: "PATCH", body: { userId, ...values } });
        toast(result.changed?.length ? "Profile saved." : "No changes to save.");
      } else if (form.id === "note-form") {
        await api("/api/staff/notes", { method: "POST", body: { userId, body: values.body, category: values.category, pinned: Boolean(values.pinned) } });
        toast("Note added.");
      } else if (form.id === "action-form") {
        const type = ACTION_TYPES[values.type] || {};
        const body = { userId, type: values.type, details: values.details, effectiveAt: values.effectiveAt };
        if (type.hasEnd && values.expiresAt) body.expiresAt = values.expiresAt;
        if (type.changesRole) { body.position = values.position; body.departmentId = values.departmentId; }
        const result = await api("/api/staff/actions", { method: "POST", body });
        toast(result.pendingApproval
          ? `${type.label || "Action"} submitted for Landlord approval.`
          : `${type.label || "Action"} logged.`);
      } else if (form.id === "note-edit-form") {
        await api("/api/staff/notes", { method: "PATCH", body: { id: form.dataset.note, body: values.body, category: values.category } });
        toast("Note updated.");
      } else {
        return;
      }
      await openMember(userId);
      await refreshAll();
    });
  });

  drawer.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button) {
      // Clicking the dimmed backdrop (outside the panel) closes the drawer.
      if (event.target === drawer) drawer.close();
      return;
    }
    if (button.matches("[data-close]")) { drawer.close(); return; }
    const userId = state.member?.profile?.roblox_user_id;
    const noteId = button.closest("[data-note]")?.dataset.note;
    const actionId = button.closest("[data-action]")?.dataset.action;

    if (button.matches("[data-note-filter]")) {
      state.noteFilter = button.dataset.noteFilter;
      renderDrawer();
    } else if (button.matches("[data-find-discord]")) {
      await withBusy(button, async () => {
        const { discord } = await api("/api/staff/lookup", { method: "POST", body: { userId } });
        toast(discord.found
          ? `Discord linked: ${discord.username || discord.discordId}`
          : "Bloxlink has no Discord account linked to this Roblox user.", !discord.found);
        await openMember(userId);
        await refreshAll();
      });
    } else if (button.matches("[data-pin-note]")) {
      await withBusy(button, async () => {
        await api("/api/staff/notes", { method: "PATCH", body: { id: noteId, pinned: button.dataset.pinNote === "1" } });
        await openMember(userId);
      });
    } else if (button.matches("[data-edit-note]")) {
      const card = button.closest("[data-note]");
      const note = state.member.notes.find(item => item.id === noteId);
      card.innerHTML = `<form class="portal-form" id="note-edit-form" data-note="${esc(noteId)}">
        <label>Type of note<select name="category">${Object.entries(NOTE_CATEGORIES).map(([key, label]) =>
          `<option value="${key}" ${key === (note?.category || "general") ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></label>
        <label><span class="sr">Edit note</span><textarea name="body" rows="4" maxlength="4000" required>${esc(note?.body)}</textarea></label>
        <div class="portal-form-actions"><button class="btn ghost small" type="button" data-cancel-edit>Cancel</button><button class="btn small" type="submit">Save note</button></div>
      </form>`;
      $("textarea", card).focus();
    } else if (button.matches("[data-cancel-edit]")) {
      renderDrawer();
    } else if (button.matches("[data-delete-note]")) {
      if (!confirm("Delete this note? This cannot be undone.")) return;
      await withBusy(button, async () => {
        await api(`/api/staff/notes?id=${encodeURIComponent(noteId)}`, { method: "DELETE" });
        toast("Note deleted.");
        await openMember(userId);
        await refreshAll();
      });
    } else if (button.matches("[data-revoke-action]")) {
      // Inline choice: revoke (kept on record, crossed out) or revoke and delete permanently.
      const item = button.closest("[data-action]");
      $$(".revoke-panel", drawer).forEach(panel => panel.replaceWith());
      item.insertAdjacentHTML("beforeend", `<div class="revoke-panel">
        <label>Reason for revoking <span class="portal-muted">(optional)</span><input name="revokeReason" maxlength="500"></label>
        <div class="revoke-choices">
          <button type="button" class="btn small" data-confirm-revoke="keep">Revoke</button>
          <button type="button" class="btn danger small" data-confirm-revoke="delete">Revoke and delete permanently</button>
          <button type="button" class="link-button" data-cancel-revoke>Cancel</button>
        </div>
        <p class="portal-muted">Revoking keeps it on their record, crossed out. Deleting removes it completely; only an audit log line remains.</p>
      </div>`);
      $("[name=revokeReason]", item).focus();
    } else if (button.matches("[data-cancel-revoke]")) {
      button.closest(".revoke-panel").replaceWith();
    } else if (button.matches("[data-confirm-revoke]")) {
      const andDelete = button.dataset.confirmRevoke === "delete";
      if (andDelete && !confirm("Revoke and permanently delete this action? It cannot be recovered.")) return;
      const reason = $("[name=revokeReason]", button.closest(".revoke-panel")).value;
      await withBusy(button, async () => {
        await api("/api/staff/actions", { method: "PATCH", body: { id: actionId, status: "revoked", reason } });
        if (andDelete) await api(`/api/staff/actions?id=${encodeURIComponent(actionId)}`, { method: "DELETE" });
        toast(andDelete ? "Action revoked and deleted." : "Action revoked.");
        await openMember(userId);
        await refreshAll();
      });
    } else if (button.matches("[data-delete-action]")) {
      if (!confirm("Permanently delete this action from their record? It cannot be recovered.")) return;
      await withBusy(button, async () => {
        await api(`/api/staff/actions?id=${encodeURIComponent(actionId)}`, { method: "DELETE" });
        toast("Action deleted permanently.");
        await openMember(userId);
        await refreshAll();
      });
    } else if (button.matches("[data-approve-action]")) {
      const reason = prompt("Approval note (optional):", "");
      if (reason === null) return;
      await withBusy(button, async () => {
        await api("/api/staff/actions", { method: "PATCH", body: { id: actionId, status: "approved", reason } });
        toast("Action approved.");
        await openMember(userId);
        await refreshAll();
      });
    } else if (button.matches("[data-reject-action]")) {
      const reason = prompt("Reason for rejecting this action:", "");
      if (reason === null) return;
      await withBusy(button, async () => {
        await api("/api/staff/actions", { method: "PATCH", body: { id: actionId, status: "rejected", reason } });
        toast("Action rejected.");
        await openMember(userId);
        await refreshAll();
      });
    } else if (button.matches("[data-remove-member]")) {
      const name = memberName(state.member.profile);
      if (!confirm(`Remove ${name} from the staff directory?`)) return;
      await withBusy(button, async () => {
        await api(`/api/staff/directory?user=${encodeURIComponent(userId)}`, { method: "DELETE" });
        drawer.close();
        toast(`${name} removed from the directory.`);
        await refreshAll();
      });
    }
  });

  /* ------------------------------------------------------------------
     Departments
     ------------------------------------------------------------------ */
  function renderDepartments() {
    const grid = $("#department-grid");
    if (state.directoryError) {
      grid.innerHTML = `<p class="portal-empty">${esc(state.directoryError)}</p>`;
      return;
    }
    const roster = state.members.filter(member => member.status !== "terminated");
    const cards = state.departments.map(department => {
      const members = roster.filter(member => member.department_id === department.id);
      const lead = state.members.find(member => member.roblox_user_id === department.lead_user_id);
      const faces = members.slice(0, 7).map(member => avatar(member)).join("")
        + (members.length > 7 ? `<span>+${members.length - 7}</span>` : "");
      return `<article class="dept-card" style="--dept:${esc(department.color)}" data-department="${esc(department.id)}">
        <h3>${esc(department.name)}</h3>
        <p>${esc(department.description || "No description yet.")}</p>
        ${members.length ? `<div class="dept-avatars">${faces}</div>` : ""}
        <div class="dept-meta">
          ${lead ? `<button type="button" class="member-open dept-lead" data-open="${esc(lead.roblox_user_id)}">${avatar(lead)}<span><small class="portal-muted">Lead</small><br><strong>${esc(memberName(lead))}</strong></span></button>` : '<span class="portal-muted">No lead set</span>'}
          <strong>${members.length} staff</strong>
        </div>
        <div class="dept-actions">
          <button type="button" class="link-button" data-view-department>View staff</button>
          ${state.canManage ? '<button type="button" class="link-button" data-edit-department>Edit</button><button type="button" class="link-button danger" data-delete-department>Delete</button>' : ""}
        </div>
      </article>`;
    });

    const unassigned = roster.filter(member => !member.department_id).length;
    if (unassigned) {
      cards.push(`<article class="dept-card" style="--dept:#9aa79b" data-department="__none">
        <h3>Unassigned</h3><p>Staff without a department yet.</p>
        <div class="dept-meta"><span class="portal-muted">Assign from each profile</span><strong>${unassigned} staff</strong></div>
        <div class="dept-actions"><button type="button" class="link-button" data-view-department>View staff</button></div>
      </article>`);
    }
    grid.innerHTML = cards.join("") || '<p class="portal-empty">No departments yet.</p>';
  }

  $("#department-grid").addEventListener("click", async event => {
    const button = event.target.closest("button");
    const card = event.target.closest("[data-department]");
    if (!button || !card) return;
    const id = card.dataset.department;
    if (button.matches("[data-view-department]")) {
      $("#directory-department").value = id;
      $("#directory-search").value = "";
      $("#directory-status").value = "";
      renderDirectory();
      location.hash = "#directory";
    } else if (button.matches("[data-edit-department]")) {
      openDepartmentDialog(state.departments.find(department => department.id === id));
    } else if (button.matches("[data-delete-department]")) {
      const department = state.departments.find(item => item.id === id);
      if (!confirm(`Delete the ${department?.name} department? Its staff become unassigned.`)) return;
      await withBusy(button, async () => {
        await api(`/api/staff/departments?id=${encodeURIComponent(id)}`, { method: "DELETE" });
        toast("Department deleted.");
        await refreshAll();
      });
    }
  });

  const departmentDialog = $("#department-dialog");
  $("#add-department-button").addEventListener("click", () => openDepartmentDialog(null));

  function openDepartmentDialog(department) {
    const form = $("#department-form");
    form.reset();
    $("#department-dialog-title").textContent = department ? `Edit ${department.name}` : "New department";
    form.id.value = department?.id || "";
    form.name.value = department?.name || "";
    form.color.value = department?.color || "#23422f";
    form.description.value = department?.description || "";
    form.sortOrder.value = department?.sort_order ?? (state.departments.length + 1) * 10;
    const candidates = state.members.filter(member =>
      member.status !== "terminated"
      && member.roblox_user_id !== String(state.me.user.sub)
      && Number(member.group_rank || 0) <= Number(state.me.rank || 0)
    )
      .sort((a, b) => memberName(a).localeCompare(memberName(b)));
    $("[data-lead-select]", form).innerHTML = '<option value="">No lead</option>' + candidates.map(member =>
      `<option value="${esc(member.roblox_user_id)}" ${member.roblox_user_id === department?.lead_user_id ? "selected" : ""}>${esc(memberName(member))} (@${esc(member.roblox_username)})</option>`).join("");
    $(".portal-form-error", form).hidden = true;
    departmentDialog.showModal();
    form.name.focus();
  }

  $("#department-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const error = $(".portal-form-error", form);
    const submit = $("button[type=submit]", form);
    const values = Object.fromEntries(new FormData(form));
    submit.disabled = true;
    error.hidden = true;
    try {
      await api("/api/staff/departments", { method: values.id ? "PATCH" : "POST", body: values });
      departmentDialog.close();
      toast(values.id ? "Department updated." : "Department created.");
      await refreshAll();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });

  // Shared modal behaviour: [data-close] buttons and clicking outside the box.
  $$(".portal-modal").forEach(dialog => dialog.addEventListener("click", event => {
    if (event.target.closest("[data-close]")) { dialog.close(); return; }
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  }));

  /* ------------------------------------------------------------------
     Applications
     ------------------------------------------------------------------ */
  const ANSWER_LABELS = {
    robloxUsername: "Roblox username", discordUsername: "Discord username", discordId: "Discord ID",
    applicationType: "Application type", timezone: "Timezone", activityScore: "Activity score",
    ageConfirmed: "Age confirmed", whyJoin: "Why join", experience: "Experience"
  };
  const humanise = key => ANSWER_LABELS[key] || key.replace(/^mg_/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^./, char => char.toUpperCase());

  async function loadApplications() {
    try {
      const data = await api("/api/staff/applications");
      state.applications = data.applications || [];
      state.applicationError = "";
    } catch (error) {
      state.applications = null;
      state.applicationError = error.message;
    }
    const pending = (state.applications || []).filter(application => application.status === "pending").length;
    const badge = $("#nav-pending");
    badge.textContent = pending;
    badge.hidden = !pending;
    renderApplications();
  }

  function renderApplications() {
    const list = $("#application-list");
    const status = $("#application-status");
    $$("#application-filters [data-filter]").forEach(button =>
      button.setAttribute("aria-selected", String(button.dataset.filter === state.appFilter)));

    if (!state.applications) {
      status.textContent = "";
      list.innerHTML = `<p class="portal-empty">${esc(state.applicationError || "Applications are unavailable.")}</p>`;
      return;
    }

    const shown = state.appFilter === "all" ? state.applications : state.applications.filter(application => application.status === state.appFilter);
    status.textContent = `${shown.length} shown · ${state.applications.length} total`;
    list.innerHTML = shown.length ? shown.map(application => {
      let answers = {};
      try { answers = JSON.parse(application.answers || "{}"); } catch { /* malformed answers */ }
      const answerList = Object.entries(answers).filter(([, value]) => String(value ?? "").trim())
        .map(([key, value]) => `<div><strong>${esc(humanise(key))}</strong><p>${esc(value)}</p></div>`).join("");
      return `<article class="app-card" data-id="${esc(application.id)}" data-status="${esc(application.status)}">
        <header>
          <h3>${esc(application.roblox_username)} <span class="portal-muted">· ${esc(application.application_type === "management" ? "Management" : "Trainee")}</span></h3>
          <span class="pill pill-${esc(application.status)}">${esc(application.status.replace(/^./, char => char.toUpperCase()))}</span>
        </header>
        <dl>
          <div><dt>Discord</dt><dd>${esc(application.discord_username)}${application.discord_id ? ` <span class="portal-muted">(${esc(application.discord_id)})</span>` : ""}</dd></div>
          <div><dt>Timezone</dt><dd>${esc(application.timezone || "Not supplied")}</dd></div>
          <div><dt>Activity score</dt><dd>${esc(application.activity_score ?? application.availability ?? "–")}</dd></div>
          <div><dt>Submitted</dt><dd title="${esc(formatDateTime(application.created_at))}">${esc(timeAgo(application.created_at))}</dd></div>
        </dl>
        <blockquote>${esc(application.motivation)}</blockquote>
        <details><summary>All submitted answers</summary><div class="app-answers">${answerList || "<p>No extra answers.</p>"}</div></details>
        <form class="app-review">
          <label>Decision<select name="status">
            ${["pending", "accepted", "rejected"].map(value => `<option value="${value}" ${application.status === value ? "selected" : ""}>${value[0].toUpperCase() + value.slice(1)}</option>`).join("")}
          </select></label>
          <label>Review note<input name="note" maxlength="1000" value="${esc(application.review_note || "")}" placeholder="Visible to staff only"></label>
          <button class="btn" type="submit">Save</button>
        </form>
        ${application.updated_at ? `<p class="portal-muted" style="font-size:.82rem;margin:.5rem 0 0">Last reviewed ${esc(timeAgo(application.updated_at))}</p>` : ""}
      </article>`;
    }).join("") : `<p class="portal-empty">No ${state.appFilter === "all" ? "" : `${state.appFilter} `}applications.</p>`;
  }

  $("#application-filters").addEventListener("click", event => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    state.appFilter = button.dataset.filter;
    renderApplications();
  });

  $("#application-list").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target;
    const id = form.closest("[data-id]").dataset.id;
    await withBusy($("button", form), async () => {
      await api("/api/staff/applications", { method: "PATCH", body: { id, status: form.status.value, note: form.note.value } });
      toast("Application updated.");
      await loadApplications();
      renderOverview();
    });
  });

  /* ------------------------------------------------------------------
     Overview
     ------------------------------------------------------------------ */
  function renderOverview() {
    const hour = new Date().getHours();
    const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
    const name = state.me.user.name || state.me.user.username || "";
    $("#welcome-title").textContent = `${greeting}, ${name}`;
    $("#welcome-date").textContent = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
    $("#welcome-sub").textContent = state.canManage
      ? "You have management access: the directory, notes and HR actions are all editable."
      : `Signed in as ${state.me.groupRole || "staff"}. Here is what is happening across the team.`;

    const roster = state.members.filter(member => member.status !== "terminated");
    const active = roster.filter(member => member.status === "active").length;
    const loa = roster.filter(member => member.status === "loa").length;
    const suspended = roster.filter(member => member.status === "suspended").length;
    const management = roster.filter(member => Number(member.group_rank) >= MANAGEMENT_RANK).length;

    const set = (id, value) => { $(id).textContent = value; };
    if (state.directoryError) {
      ["#stat-total", "#stat-active", "#stat-away"].forEach(id => set(id, "–"));
      set("#stat-total-sub", "Directory unavailable");
    } else {
      set("#stat-total", roster.length);
      set("#stat-total-sub", `${management} in management`);
      set("#stat-active", active);
      set("#stat-active-sub", roster.length ? `${Math.round((active / roster.length) * 100)}% of the roster` : " ");
      set("#stat-away", loa + suspended);
      set("#stat-away-sub", `${loa} on leave · ${suspended} suspended`);
    }
    if (state.applications) {
      set("#stat-pending", state.applications.filter(application => application.status === "pending").length);
      set("#stat-pending-sub", `${state.applications.length} received in total`);
    } else {
      set("#stat-pending", "–");
      set("#stat-pending-sub", "Unavailable");
    }

    const bars = $("#overview-departments");
    if (state.directoryError) {
      bars.innerHTML = `<p class="portal-muted">${esc(state.directoryError)}</p>`;
      return;
    }
    const rows = state.departments.map(department => ({
      name: department.name,
      color: department.color,
      count: roster.filter(member => member.department_id === department.id).length
    }));
    const unassigned = roster.filter(member => !member.department_id).length;
    if (unassigned) rows.push({ name: "Unassigned", color: "#9aa79b", count: unassigned });
    const max = Math.max(1, ...rows.map(row => row.count));
    bars.innerHTML = rows.length ? rows.map(row => `<div class="portal-bar-row">
      <header><span class="dept-tag" style="--dept:${esc(row.color)}"><i></i>${esc(row.name)}</span><strong>${row.count}</strong></header>
      <div class="portal-bar-track"><span style="--dept:${esc(row.color)};width:${(row.count / max) * 100}%"></span></div>
    </div>`).join("") : '<p class="portal-muted">No departments yet.</p>';
  }

  async function loadRecentActions() {
    const list = $("#overview-actions");
    try {
      const { actions } = await api("/api/staff/actions?limit=8");
      list.innerHTML = actions.length ? actions.map(action => `<li>
        <time datetime="${esc(action.created_at)}" title="${esc(formatDateTime(action.created_at))}">${esc(timeAgo(action.created_at))}</time>
        <span><strong>${esc(actionLabel(action.action_type))}</strong> for
          <button type="button" class="link-button" data-open="${esc(action.roblox_user_id)}">${esc(action.display_name || action.roblox_username || "a removed member")}</button>
          ${action.status === "revoked" ? '<span class="pill pill-revoked">Revoked</span>' : ""}
          <br><small>by ${esc(action.created_by_name || "Unknown")}</small></span>
      </li>`).join("") : '<li><span class="portal-muted">No HR actions logged yet. Open a staff member to log one.</span></li>';
    } catch (error) {
      list.innerHTML = `<li><span class="portal-muted">${esc(error.message)}</span></li>`;
    }
  }

  async function loadOverviewRecord() {
    const target = $("#overview-record");
    try {
      const data = await api("/api/staff/member?user=me");
      const profile = data.profile;
      target.innerHTML = profile ? `<div class="member-cell" style="margin-bottom:.9rem">${avatar(profile)}<span><strong>${esc(memberName(profile))}</strong><small>${esc(profile.position || profile.group_role || "Staff")}</small></span></div>
        <dl class="drawer-facts">
          <div><dt>Department</dt><dd>${deptTag(profile.department_name, profile.department_color)}</dd></div>
          <div><dt>Status</dt><dd>${statusPill(profile.status)}</dd></div>
          <div><dt>HR actions</dt><dd>${data.actions.filter(action => action.status === "active").length} active</dd></div>
          <div><dt>Joined</dt><dd>${esc(formatDate(profile.joined_at) || "–")}</dd></div>
        </dl>` : '<p class="portal-muted">You are not in the staff directory yet. Management can add you with a Roblox sync.</p>';
    } catch (error) {
      target.innerHTML = `<p class="portal-muted">${esc(error.message)}</p>`;
    }
  }

  /* ------------------------------------------------------------------
     My record, activity, audit
     ------------------------------------------------------------------ */
  async function loadRecord() {
    const target = $("#record-content");
    target.innerHTML = '<article class="portal-panel"><p class="portal-muted">Loading your record…</p></article>';
    try {
      const data = await api("/api/staff/member?user=me");
      state.loaded.add("record");
      const profile = data.profile;
      const header = profile ? `<article class="portal-panel">
          <div class="record-hero">${avatar(profile)}<div><h2>${esc(memberName(profile))}</h2><p>@${esc(profile.roblox_username)} · ${esc(profile.position || profile.group_role || "Staff")}</p></div>
          <span style="margin-left:auto">${statusPill(profile.status)}</span></div>
          <dl class="drawer-facts" style="margin-top:1.2rem">
            <div><dt>Department</dt><dd>${deptTag(profile.department_name, profile.department_color)}</dd></div>
            <div><dt>Roblox group role</dt><dd>${esc(profile.group_role || "Not synced")}</dd></div>
            <div><dt>Discord</dt><dd>${esc(profile.discord_username || "–")}</dd></div>
            <div><dt>Joined</dt><dd>${esc(formatDate(profile.joined_at) || "–")}</dd></div>
          </dl>
          ${profile.bio ? `<p style="white-space:pre-wrap;margin:1rem 0 0">${esc(profile.bio)}</p>` : ""}
        </article>`
        : `<article class="portal-panel"><h2>Not in the directory yet</h2><p class="portal-muted">You have portal access, but management has not added you to the staff directory. A Roblox group sync will add you automatically.</p></article>`;
      state.ownRecord = data;
      target.innerHTML = `${header}
        <article class="portal-panel"><div class="portal-panel-heading"><h2>Your activity</h2><a href="#activity">Team activity</a></div>
          <div id="record-activity">${renderPersonActivity(data.userId, { own: Boolean(profile) })}</div>
        </article>
        <article class="portal-panel"><div class="portal-panel-heading"><h2>Your HR history</h2><span class="portal-muted">Promotions, training, leave and conduct</span></div>
          ${renderTimeline(data.actions, { allowRevoke: false })}
        </article>
        ${data.hrRecords?.length ? `<article class="portal-panel">${renderHrRecords(data.hrRecords)}</article>` : ""}`;
    } catch (error) {
      target.innerHTML = `<article class="portal-panel"><p class="portal-muted">${esc(error.message)}</p></article>`;
    }
  }

  /* Activity: read from the game's Roblox data stores by /api/staff/activity */
  const { hm, change, addDays, daysBetween, weekHeatmap, calendarHeatmap, peopleHeatmap, trendChart, columnsFor, analyse, teamGrid } = window.PortalStats;
  const PERIOD_LABELS = { week: "last 7 days", month: "last 30 days", quarter: "last 90 days", all: "all time" };
  const PERIOD_DAYS = { week: 7, month: 30, quarter: 90 };
  const PREVIOUS_PERIOD = { week: "prevWeek", month: "prevMonth", quarter: "prevQuarter" };
  state.activity = null;
  state.activityPeriod = "week";

  const fromUnix = seconds => seconds ? new Date(seconds * 1000).toISOString() : "";

  /** The last day of data and the first, going back this many days. */
  const rangeOf = days => { const to = state.activity.daily.at(-1).day; return { from: addDays(to, 1 - days), to }; };
  /** Whether the game was already recording this many days before today, so a comparison is fair. */
  const recordedFor = days => Boolean(state.activity.trackingSince) && state.activity.trackingSince <= addDays(state.activity.daily.at(-1).day, 1 - days);
  const deltaLine = (now, before) => {
    const { tone, text } = change(now, before);
    return `<small class="delta delta-${tone}">${esc(text)}</small>`;
  };
  const CHART_KEY = '<span class="chart-key"><span><i class="key-duty"></i>On duty</span> <span><i class="key-game"></i>In game, off duty</span></span>';

  /** One request at a time: pages that open while activity is loading wait for the same one. */
  function loadActivity({ fresh = false } = {}) {
    if (state.activityRequest && !fresh) return state.activityRequest;
    const request = fetchActivity(fresh).finally(() => { if (state.activityRequest === request) state.activityRequest = null; });
    state.activityRequest = request;
    return request;
  }

  async function fetchActivity(fresh) {
    const label = $("#activity-status-label");
    if (!state.activity) $("#activity-content").innerHTML = '<article class="portal-panel"><p class="portal-muted">Loading activity from the game…</p></article>';
    label.textContent = "Loading…";
    try {
      state.activity = await api(`/api/staff/activity${fresh ? "?fresh=1" : ""}`);
      state.loaded.add("activity");
    } catch (error) {
      state.activity = { ok: false, configured: true, error: error.message };
    }
    renderActivity();
    renderDirectory();
    if (currentView() === "statistics") renderStatistics();
    const own = $("#record-activity");
    if (own && state.ownRecord) own.innerHTML = renderPersonActivity(state.ownRecord.userId, { own: Boolean(state.ownRecord.profile) });
    if (drawer.open && state.drawerTab === "activity" && state.member) renderDrawer();
  }

  function activitySetup(message) {
    return `<article class="portal-panel">
      <h2>Connect activity tracking</h2>
      <p>${esc(message || "Activity is read straight from the game's Roblox data stores, the same data the Discord bot's /activity command uses.")}</p>
      <ol class="setup-steps">
        <li>In the <a href="https://create.roblox.com/dashboard/credentials" target="_blank" rel="noopener">Roblox Creator Hub → Open Cloud → API Keys</a>, open the key the bot uses (or make a new one).</li>
        <li>Make sure it has <strong>universe-datastores.objects:read</strong> for The Farmers Oak experience and <strong>group:read</strong> for the group.</li>
        <li>In Cloudflare → Workers &amp; Pages → <em>thefarmersoak-version2</em> → Settings → Variables and Secrets, add a <strong>Secret</strong> named <code>ROBLOX_API_KEY</code> with the key.</li>
        <li>Redeploy (or push any change), then press Refresh here.</li>
      </ol>
    </article>`;
  }

  function renderActivity() {
    const data = state.activity;
    const label = $("#activity-status-label");
    const target = $("#activity-content");
    $$("#activity-periods [data-period]").forEach(button =>
      button.setAttribute("aria-selected", String(button.dataset.period === state.activityPeriod)));
    if (!data) return;

    if (!data.configured || data.ok === false) {
      label.textContent = data.configured ? "Could not reach Roblox" : "Not connected";
      target.innerHTML = activitySetup(data.error);
      return;
    }

    const period = state.activityPeriod;
    const people = [...data.people].sort((a, b) => b[period].game - a[period].game || b.rank - a.rank);
    const active = people.filter(person => person[period].game > 0);
    const totals = people.reduce((sum, person) => ({
      game: sum.game + person[period].game,
      duty: sum.duty + person[period].duty,
      shifts: sum.shifts + person[period].shifts
    }), { game: 0, duty: 0, shifts: 0 });

    label.textContent = `Updated ${timeAgo(data.generatedAt)}${data.truncated ? ` · showing ${data.people.length} of ${data.tracked} tracked` : ""}`;

    const live = data.live.length ? data.live.map(player => `<li>
        <button type="button" class="member-open member-cell" data-open="${esc(player.userId)}">
          ${avatar({ roblox_user_id: player.userId, avatar_url: player.avatarUrl })}
          <span><strong>${esc(player.name)}</strong><small>${esc(player.role)}</small></span>
        </button>
        ${player.duty ? '<span class="pill pill-active">On duty</span>' : player.team ? '<span class="pill pill-loa">Staff team</span>' : '<span class="pill pill-inactive">In game</span>'}
      </li>`).join("") : '<li class="portal-muted">No staff in game right now.</li>';

    const { from, to } = period === "all" ? { from: data.daily[0].day, to: data.daily.at(-1).day } : rangeOf(PERIOD_DAYS[period]);
    const shownLabel = period === "all" ? "last 26 weeks" : PERIOD_LABELS[period];
    const columns = columnsFor(Object.fromEntries(data.daily.map(day => [day.day, day])), from, to);
    const peopleByDay = PERIOD_DAYS[period] <= 30 ? Object.fromEntries(data.daily.map(day => [day.day, day.people])) : null;

    const previousKey = PREVIOUS_PERIOD[period];
    const comparable = previousKey && recordedFor(PERIOD_DAYS[period] * 2);
    const before = comparable ? people.reduce((sum, person) => ({
      game: sum.game + person[previousKey].game, duty: sum.duty + person[previousKey].duty
    }), { game: 0, duty: 0 }) : null;

    const rows = people.length ? people.map((person, index) => {
      const stats = person[period];
      return `<tr>
        <td class="portal-muted">${index + 1}</td>
        <td><button type="button" class="member-open" data-open="${esc(person.userId)}"><span class="member-cell">${avatar({ roblox_user_id: person.userId, avatar_url: person.avatarUrl })}<span><strong>${esc(person.name)}</strong><small>${esc(person.role)}</small></span></span></button></td>
        <td><strong>${hm(stats.game)}</strong></td>
        <td>${hm(stats.duty)}</td>
        <td>${stats.shifts}</td>
        <td>${stats.sessions}</td>
        <td>${stats.daysActive}</td>
        <td>${person.lastSeen ? `<span title="${esc(formatDateTime(fromUnix(person.lastSeen)))}">${esc(timeAgo(fromUnix(person.lastSeen)))}</span>` : "–"}</td>
      </tr>`;
    }).join("") : '<tr><td colspan="8" class="portal-muted">The game has not tracked anyone yet.</td></tr>';

    const quietCutoff = Date.now() / 1000 - inactiveDays() * 86400;
    const quiet = data.people.filter(person => (person.lastSeen || 0) < quietCutoff)
      .sort((a, b) => (a.lastSeen || 0) - (b.lastSeen || 0));

    target.innerHTML = `
      <div class="portal-stats">
        <article class="portal-stat"><span>Staff in game now</span><strong>${data.live.length}</strong><small>${data.live.filter(player => player.duty).length} on duty</small></article>
        <article class="portal-stat"><span>Active staff</span><strong>${active.length}</strong><small>of ${people.length} tracked, ${PERIOD_LABELS[period]}</small></article>
        <article class="portal-stat"><span>Time in game</span><strong>${hm(totals.game)}</strong><small>${active.length ? `${hm(totals.game / active.length)} per active member` : "&nbsp;"}</small>${before ? deltaLine(totals.game, before.game) : ""}</article>
        <article class="portal-stat"><span>Time on duty</span><strong>${hm(totals.duty)}</strong><small>${totals.shifts} shifts · ${totals.game ? Math.round((totals.duty / totals.game) * 100) : 0}% of time in game</small>${before ? deltaLine(totals.duty, before.duty) : ""}</article>
      </div>
      <div class="portal-columns">
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Time in game, ${esc(shownLabel)}</h2>${CHART_KEY}</div>
          ${trendChart(columns, { people: peopleByDay })}
        </article>
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>In game now</h2><span class="portal-muted">Live from game servers</span></div>
          <ul class="live-list">${live}</ul>
        </article>
      </div>
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>Busiest times</h2><span class="portal-muted">UK time, ${esc(shownLabel)}</span></div>
        ${weekHeatmap(teamGrid(data.daily, from, to), { weeks: daysBetween(data.trackingSince > from ? data.trackingSince : from, to) / 7 })}
      </article>
      <article class="portal-panel portal-panel-flush">
        <div class="portal-panel-heading portal-panel-pad"><h2>Leaderboard</h2><span class="portal-muted">${esc(PERIOD_LABELS[period])}</span></div>
        <div class="portal-table-wrap"><table class="portal-table">
          <thead><tr><th scope="col">#</th><th scope="col">Staff member</th><th scope="col">In game</th><th scope="col">On duty</th><th scope="col">Shifts</th><th scope="col">Sessions</th><th scope="col">Days active</th><th scope="col">Last seen</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </article>
      <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Not seen for ${inactiveDays()}+ days</h2><span class="portal-muted">${quiet.length} staff</span></div>
          <ul class="live-list">${quiet.length ? quiet.map(person => `<li>
            <button type="button" class="member-open member-cell" data-open="${esc(person.userId)}">${avatar({ roblox_user_id: person.userId, avatar_url: person.avatarUrl })}<span><strong>${esc(person.name)}</strong><small>${esc(person.role)}</small></span></button>
            <span class="portal-muted">${person.lastSeen ? esc(timeAgo(fromUnix(person.lastSeen))) : "never"}</span></li>`).join("") : '<li class="portal-muted">Everyone has been in game recently.</li>'}</ul>
      </article>`;
  }

  $("#activity-periods").addEventListener("click", event => {
    const button = event.target.closest("[data-period]");
    if (!button) return;
    state.activityPeriod = button.dataset.period;
    renderActivity();
  });

  $("#activity-refresh").addEventListener("click", event => withBusy(event.currentTarget, () => loadActivity({ fresh: true })));

  /** One person's heatmaps and figures: the drawer's Activity tab and "My record". */
  function renderPersonActivity(userId, { own = false } = {}) {
    const data = state.activity;
    if (!data) return '<p class="portal-muted">Loading activity from the game…</p>';
    if (!data.configured || data.ok === false) return `<p class="portal-muted">${esc(data.error || "Activity tracking is not connected yet.")}</p>`;
    const person = data.people.find(item => item.userId === String(userId));
    if (!person?.days) return '<p class="portal-muted">The game has not recorded any activity for this person.</p>';

    const to = data.daily.at(-1).day;
    const from = data.daily[0].day;
    const { people: [totals], grid } = analyse([person], from, to);
    const { byDay, duty, game, sessions, shifts, daysActive } = totals;
    const tile = (label, value, note, delta = "") => `<article class="portal-stat"><span>${label}</span><strong>${value}</strong><small>${note}</small>${delta}</article>`;
    return `<div class="person-activity">
      <div class="portal-stats">
        ${tile("Last 7 days", hm(person.week.game), `${hm(person.week.duty)} on duty`, recordedFor(14) ? deltaLine(person.week.game, person.prevWeek.game) : "")}
        ${tile("Last 30 days", hm(person.month.game), `${hm(person.month.duty)} on duty`, recordedFor(60) ? deltaLine(person.month.game, person.prevMonth.game) : "")}
        ${tile("All time", hm(person.all.game), `${person.all.shifts} shift${person.all.shifts === 1 ? "" : "s"} done`)}
      </div>
      <h3>Last 26 weeks</h3>
      ${calendarHeatmap(byDay, from, to)}
      <h3>Usual times</h3>
      ${weekHeatmap(grid, { caption: "Time in game by weekday and hour, last 26 weeks, UK time" })}
      <p class="portal-muted" style="margin-top:1rem">${daysActive ? `${hm(game / daysActive)} on an average active day · ` : ""}${sessions} visit${sessions === 1 ? "" : "s"} · ${shifts} shift${shifts === 1 ? "" : "s"} · ${game ? Math.round(duty / game * 100) : 0}% of time on duty</p>
      ${own ? '<button class="btn ghost" type="button" data-own-report>Download my report (PDF)</button>'
        : state.canManage ? `<button class="btn ghost" type="button" data-person-report="${esc(person.userId)}">Download report (PDF)</button>` : ""}
    </div>`;
  }

  /* ------------------------------------------------------------------
     Statistics (management)
     ------------------------------------------------------------------ */
  state.statsDays = 30;
  state.statsDepartment = "";
  const NO_DEPARTMENT = "__none";

  async function loadStatistics() {
    await Promise.all([state.directoryReady, state.settingsReady, state.loaded.has("activity") ? null : loadActivity()]);
    renderStatistics();
  }

  const memberOf = userId => state.members.find(member => String(member.roblox_user_id) === String(userId));

  function trackedPeople(departmentId = "") {
    return state.activity.people
      .filter(person => !departmentId || (memberOf(person.userId)?.department_id || NO_DEPARTMENT) === departmentId)
      .map(person => {
        const member = memberOf(person.userId);
        return member ? { ...person, name: memberName(member), username: person.name } : person;
      });
  }

  /** Figures for a period, and for the period before it when the game was already recording then. */
  function periodStats(people, from, to) {
    const length = daysBetween(from, to);
    const previousFrom = addDays(from, -length);
    const { trackingSince, daily } = state.activity;
    const comparable = trackingSince && trackingSince <= previousFrom && daily[0].day <= previousFrom;
    return {
      stats: analyse(people, from, to),
      previous: comparable ? analyse(people, previousFrom, addDays(from, -1)) : undefined
    };
  }

  function departmentStats(people) {
    const groups = new Map();
    for (const person of people) {
      const member = memberOf(person.userId);
      const key = member?.department_id || NO_DEPARTMENT;
      if (!groups.has(key)) groups.set(key, { name: member?.department_name || "No department", color: member?.department_color || "#8a7d66", members: 0, active: 0, game: 0, duty: 0, shifts: 0 });
      const group = groups.get(key);
      group.members++;
      if (person.game > 0) group.active++;
      group.game += person.game;
      group.duty += person.duty;
      group.shifts += person.shifts;
    }
    return [...groups.values()].sort((a, b) => b.game - a.game);
  }

  function renderStatistics() {
    const target = $("#statistics-content");
    const data = state.activity;
    $$("#stats-periods [data-days]").forEach(button =>
      button.setAttribute("aria-selected", String(Number(button.dataset.days) === state.statsDays)));
    const select = $("#stats-department");
    select.innerHTML = departmentOptions(state.statsDepartment, { blank: "All departments" })
      + `<option value="${NO_DEPARTMENT}" ${state.statsDepartment === NO_DEPARTMENT ? "selected" : ""}>No department</option>`;
    $("#stats-pdf").disabled = !data?.ok || !data.configured;
    if (!data) return;
    if (!data.configured || data.ok === false) { target.innerHTML = activitySetup(data.error); return; }

    const { from, to } = rangeOf(state.statsDays);
    const { stats, previous } = periodStats(trackedPeople(state.statsDepartment), from, to);
    const began = data.trackingSince && data.trackingSince > from ? data.trackingSince : from;
    const weeks = daysBetween(began, to) / 7;
    const tile = (label, value, note, delta = "") => `<article class="portal-stat"><span>${label}</span><strong>${value}</strong><small>${note}</small>${delta}</article>`;
    const delta = key => previous ? deltaLine(stats[key], previous[key]) : "";
    const average = stats.active ? stats.game / stats.active : 0;

    const notes = [];
    if (began > from) notes.push(`The game's day-by-day records start on ${formatDate(began)}, so this covers ${daysBetween(began, to)} days.`);
    if (data.truncated) notes.push(`Only ${data.people.length} of ${data.tracked} tracked people can be loaded at once.`);

    const nameCell = person => `<button type="button" class="link-button" data-open="${esc(person.userId)}" data-open-tab="activity">${esc(person.name)}</button>`;
    const seen = stats.people.filter(person => person.game > 0);
    const missing = stats.people.length - seen.length;

    let movers = '<p class="portal-muted">There is no earlier period recorded to compare with yet.</p>';
    if (previous) {
      const earlier = new Map(previous.people.map(person => [person.userId, person.game]));
      const changes = stats.people.map(person => ({ person, diff: person.game - (earlier.get(person.userId) || 0) })).filter(row => Math.abs(row.diff) >= 60);
      const list = (rows, empty) => rows.length ? `<ul class="mover-list">${rows.slice(0, 6).map(({ person, diff }) => `<li>${personButton(person.userId, person.name, person.role)}
          <span><strong class="${diff > 0 ? "delta-up" : "delta-down"}">${diff > 0 ? "+" : "−"}${hm(Math.abs(diff))}</strong><small>${hm(person.game)} now</small></span></li>`).join("")}</ul>`
        : `<p class="portal-muted">${empty}</p>`;
      movers = `<div class="portal-columns">
        <div><h3>Playing more</h3>${list(changes.filter(row => row.diff > 0).sort((a, b) => b.diff - a.diff), "Nobody is up on the period before.")}</div>
        <div><h3>Playing less</h3>${list(changes.filter(row => row.diff < 0).sort((a, b) => a.diff - b.diff), "Nobody is down on the period before.")}</div>
      </div>`;
    }

    const departments = departmentStats(stats.people);
    target.innerHTML = `
      ${notes.length ? `<p class="portal-muted stats-note">${esc(notes.join(" "))}</p>` : ""}
      <div class="portal-stats portal-stats-6">
        ${tile("Time in game", hm(stats.game), `${hm(stats.game / weeks)} a week`, delta("game"))}
        ${tile("Time on duty", hm(stats.duty), `${stats.game ? Math.round(stats.duty / stats.game * 100) : 0}% of time in game`, delta("duty"))}
        ${tile("Active staff", stats.active, `of ${stats.people.length} tracked`, delta("active"))}
        ${tile("Average per active member", hm(average), `${hm(average / weeks)} a week`)}
        ${tile("Shifts done", stats.shifts, `${(stats.shifts / weeks).toFixed(1)} a week`, delta("shifts"))}
        ${tile("Average visit", hm(stats.sessions ? stats.game / stats.sessions : 0), `${stats.sessions} visits to the game`)}
      </div>
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>Time in game, ${stats.columns[0].day === stats.columns[0].end ? "day by day" : "week by week"}</h2>${CHART_KEY}</div>
        ${trendChart(stats.columns)}
      </article>
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>Busiest times</h2><span class="portal-muted">UK time</span></div>
        ${weekHeatmap(stats.grid, { weeks })}
      </article>
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>Who was in game</h2>${missing ? `<span class="portal-muted">${missing} not in game at all</span>` : ""}</div>
        ${seen.length ? peopleHeatmap(seen, stats.columns, nameCell) : '<p class="portal-muted">Nobody has been in game in this period.</p>'}
      </article>
      ${state.statsDepartment ? "" : `<article class="portal-panel portal-panel-flush">
        <div class="portal-panel-heading portal-panel-pad"><h2>Departments</h2></div>
        <div class="portal-table-wrap"><table class="portal-table">
          <thead><tr><th scope="col">Department</th><th scope="col">Tracked staff</th><th scope="col">Active</th><th scope="col">Shifts</th><th scope="col">In game</th><th scope="col">On duty</th><th scope="col">Average each</th></tr></thead>
          <tbody>${departments.map(row => `<tr><td>${deptTag(row.name, row.color)}</td><td>${row.members}</td><td>${row.active}</td><td>${row.shifts}</td><td><strong>${hm(row.game)}</strong></td><td>${hm(row.duty)}</td><td>${hm(row.game / row.members)}</td></tr>`).join("")}</tbody>
        </table></div>
      </article>`}
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>Biggest changes</h2><span class="portal-muted">Against the ${state.statsDays === 182 ? "26 weeks" : `${state.statsDays} days`} before</span></div>
        ${movers}
      </article>`;
  }

  $("#stats-periods").addEventListener("click", event => {
    const button = event.target.closest("[data-days]");
    if (!button) return;
    state.statsDays = Number(button.dataset.days);
    renderStatistics();
  });
  $("#stats-department").addEventListener("change", event => {
    state.statsDepartment = event.target.value;
    renderStatistics();
  });
  $("#stats-pdf").addEventListener("click", event => withBusy(event.currentTarget, async () => {
    const { from, to } = rangeOf(state.statsDays);
    saveReport(await makeReport({ type: "activity", from, to, departmentId: state.statsDepartment }));
  }));

  /* ------------------------------------------------------------------
     PDF reports
     ------------------------------------------------------------------ */
  const reportMember = member => ({
    userId: String(member.roblox_user_id), name: memberName(member), username: member.roblox_username, role: member.group_role,
    position: member.position, department: member.department_name, status: member.status, joined: member.joined_at
  });

  /** Activity for a report. Activity that cannot be read leaves a note in the PDF instead of stopping it. */
  function reportActivity(people, from, to) {
    const { activity } = state;
    if (!activity?.ok || !activity.configured) return { activityError: activity?.error || "Game activity is not connected." };
    const { stats, previous } = periodStats(people(), from, to);
    const trackingSince = activity.trackingSince > activity.daily[0].day ? activity.trackingSince : activity.daily[0].day;
    return { stats, previous, trackingSince, recordedDays: daysBetween(trackingSince > from ? trackingSince : from, to) };
  }

  const reportBase = () => ({
    madeBy: state.me.user.name || state.me.user.username,
    statuses: STATUS_LABELS,
    noteLabels: NOTE_CATEGORIES,
    labels: Object.fromEntries(Object.entries(ACTION_TYPES).map(([type, { label }]) => [type, label]))
  });

  async function makeReport({ type, from, to, userId = "", departmentId = "", details = false }) {
    const lastDay = window.PortalStats.today();
    const records = await api("/api/staff/reports", { method: "POST", body: { type, from, to, userId, details } });
    await Promise.all([state.directoryReady, state.settingsReady, state.loaded.has("activity") ? null : loadActivity()]);
    // Game activity stops at today, whatever end date was chosen for leave and shifts.
    const activity = from > lastDay ? { activityError: "This period has not started yet." }
      : reportActivity(() => userId ? state.activity.people.filter(person => person.userId === userId) : trackedPeople(departmentId), from, to < lastDay ? to : lastDay);
    const department = departmentId === NO_DEPARTMENT ? "No department" : state.departments.find(item => item.id === departmentId)?.name;
    return window.PortalPdf.create({
      ...reportBase(), ...activity, type, from, to, details, records,
      scope: department || "",
      goal: state.settings?.weeklyHoursTarget || 0,
      member: userId ? reportMember(memberOf(userId)) : null,
      departments: activity.stats && !departmentId ? departmentStats(activity.stats.people) : [],
      roster: state.members.filter(member => member.status !== "terminated")
        .sort((a, b) => (b.group_rank || 0) - (a.group_rank || 0) || memberName(a).localeCompare(memberName(b))).map(reportMember)
    });
  }

  /** Anyone's report on themselves, from what they can already see on "My record". */
  async function makeOwnReport() {
    const to = window.PortalStats.today();
    const from = addDays(to, -89);
    const { profile, actions, userId } = state.ownRecord;
    const day = action => String(action.effective_at || action.created_at).slice(0, 10);
    return window.PortalPdf.create({
      ...reportBase(), ...reportActivity(() => state.activity.people.filter(person => person.userId === String(userId)), from, to),
      type: "person", from, to, details: true, member: reportMember(profile),
      records: {
        actions: actions.filter(action => day(action) >= from && day(action) <= to && !["rejected", "pending_approval"].includes(action.status))
          .map(action => ({ userId, type: action.action_type, status: action.status, day: day(action), createdBy: action.created_by_name, details: action.details }))
      }
    });
  }

  function saveReport({ blob, filename }) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    toast(`Downloaded ${filename}`);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  document.addEventListener("click", event => {
    const own = event.target.closest("[data-own-report]");
    if (own) { withBusy(own, async () => saveReport(await makeOwnReport())); return; }
    const person = event.target.closest("[data-person-report]");
    if (person) withBusy(person, async () => {
      const to = window.PortalStats.today();
      saveReport(await makeReport({ type: "person", from: addDays(to, -89), to, userId: person.dataset.personReport }));
    });
  });

  const REPORT_CHOICES = [
    ["full", "Full staff report", "Everything: activity, HR actions, leave, rota and roster"],
    ["activity", "Activity", "Time in game, heatmap, departments and every staff member"],
    ["conduct", "Conduct and HR", "Promotions, warnings, strikes and approved leave"],
    ["person", "One staff member", "Their activity, HR history, shifts and leave"],
    ["roster", "Staff roster", "Who is on the team today, by rank"]
  ];

  function presetRange(preset) {
    const to = window.PortalStats.today();
    if (/^\d+$/.test(preset)) return { from: addDays(to, 1 - Number(preset)), to };
    const monthStart = `${to.slice(0, 7)}-01`;
    if (preset === "this-month") return { from: monthStart, to };
    const end = addDays(monthStart, -1);
    return { from: `${end.slice(0, 7)}-01`, to: end };
  }

  /** Drawn once, so choices are kept when the figures below it are loaded again. */
  async function renderReportMaker() {
    const target = $("#report-maker");
    if (target.children.length) return;
    await state.directoryReady;
    if (target.children.length) return;
    const { from, to } = presetRange("30");
    const people = [...state.members].sort((a, b) => memberName(a).localeCompare(memberName(b)));
    target.innerHTML = `<article class="portal-panel">
      <div class="portal-panel-heading"><h2>Make a PDF report</h2></div>
      <form id="report-form">
        <fieldset class="report-types"><legend>What should it cover?</legend>
          ${REPORT_CHOICES.map(([value, name, about], index) => `<label><input type="radio" name="type" value="${value}" ${index ? "" : "checked"}><strong>${name}</strong><small>${about}</small></label>`).join("")}
        </fieldset>
        <div class="report-fields">
          <label data-for="person" hidden>Staff member<select name="userId">${people.map(member => `<option value="${esc(member.roblox_user_id)}">${esc(memberName(member))}${memberName(member) === member.roblox_username ? "" : ` (@${esc(member.roblox_username)})`}</option>`).join("")}</select></label>
          <label data-for="dates">Period<select name="preset">
            <option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option><option value="90">Last 90 days</option>
            <option value="this-month">This month</option><option value="last-month">Last month</option><option value="custom">Choose dates</option>
          </select></label>
          <label data-for="dates">From<input type="date" name="from" value="${from}" required></label>
          <label data-for="dates">To<input type="date" name="to" value="${to}" required></label>
        </div>
        <label class="report-check" data-for="details"><input type="checkbox" name="details"><span>Include the written reasons for HR actions, and management notes when the report is about one person</span></label>
        <p class="portal-form-error" hidden></p>
        <div class="report-foot"><button class="btn" type="submit">Make PDF</button><p class="portal-muted" id="report-ready" role="status">Each report is recorded in the audit log.</p></div>
      </form>
    </article>`;

    const form = $("#report-form");
    const sync = () => {
      const type = form.elements.type.value;
      $('[data-for="person"]', form).hidden = type !== "person";
      $$('[data-for="dates"]', form).forEach(field => { field.hidden = type === "roster"; });
      $('[data-for="details"]', form).hidden = !["full", "conduct", "person"].includes(type);
    };
    form.addEventListener("change", event => {
      const { preset, from: start, to: end } = form.elements;
      if (event.target === preset && preset.value !== "custom") {
        const range = presetRange(preset.value);
        start.value = range.from;
        end.value = range.to;
      }
      if (event.target === start || event.target === end) preset.value = "custom";
      sync();
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const button = $("button[type=submit]", form);
      const { type, userId, from: start, to: end, details } = form.elements;
      const roster = type.value === "roster";
      const lastDay = window.PortalStats.today();
      formFail(form, "");
      button.disabled = true;
      button.textContent = "Making PDF…";
      try {
        const report = await makeReport({
          type: type.value,
          from: roster ? lastDay : start.value,
          to: roster ? lastDay : end.value,
          userId: type.value === "person" ? userId.value : "",
          details: details.checked && !details.closest("label").hidden
        });
        saveReport(report);
        if (state.reportUrl) URL.revokeObjectURL(state.reportUrl);
        state.reportUrl = URL.createObjectURL(report.blob);
        $("#report-ready").innerHTML = `Ready: <a href="${state.reportUrl}" target="_blank" rel="noopener">open ${esc(report.filename)}</a>`;
      } catch (error) {
        formFail(form, error.message);
      } finally {
        button.disabled = false;
        button.textContent = "Make PDF";
      }
    });
    sync();
  }

  async function loadAudit() {
    const body = $("#audit-body");
    if (!body.children.length) body.innerHTML = '<tr><td colspan="3" class="portal-muted">Loading…</td></tr>';
    try {
      const { entries } = await api("/api/staff/audit?limit=150");
      body.innerHTML = entries.length ? entries.map(entry => `<tr>
        <td><time datetime="${esc(entry.created_at)}" title="${esc(formatDateTime(entry.created_at))}">${esc(timeAgo(entry.created_at))}</time></td>
        <td><strong>${esc(entry.actor_name || entry.actor_id)}</strong></td>
        <td>${esc(entry.summary || entry.action)}${entry.target_username ? ` <button type="button" class="link-button" data-open="${esc(entry.target_id)}">Open record</button>` : ""}</td>
      </tr>`).join("") : '<tr><td colspan="3" class="portal-muted">Nothing logged yet.</td></tr>';
    } catch (error) {
      body.innerHTML = `<tr><td colspan="3" class="portal-muted">${esc(error.message)}</td></tr>`;
    }
  }

  /* ------------------------------------------------------------------
     Shared bits for the newer pages
     ------------------------------------------------------------------ */
  const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
  const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
  const pad = number => String(number).padStart(2, "0");
  const ymd = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const hhmm = date => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

  function formFail(form, message) {
    const error = $(".portal-form-error", form);
    error.textContent = message;
    error.hidden = !message;
  }

  async function submitForm(form, task) {
    formFail(form, "");
    const button = $('[type="submit"]', form);
    if (button) button.disabled = true;
    try { return await task(); }
    catch (error) { formFail(form, error.message); return undefined; }
    finally { if (button) button.disabled = false; }
  }

  const activeMembers = () => state.members
    .filter(member => member.status !== "terminated" && Number(member.group_rank ?? 1) > 0)
    .sort((a, b) => memberName(a).localeCompare(memberName(b)));

  const personButton = (userId, name, sub = "") => `<button type="button" class="member-open member-cell" data-open="${esc(userId)}">
      ${avatar({ roblox_user_id: userId })}<span><strong>${esc(name || `User ${userId}`)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</span></button>`;

  /* ------------------------------------------------------------------
     Settings
     ------------------------------------------------------------------ */
  state.settings = null;
  const canModerate = () => state.canManage || Number(state.me?.rank || 0) >= (state.settings?.moderationRank || MANAGEMENT_RANK);

  async function loadSettings() {
    try {
      const data = await api("/api/staff/settings");
      state.settings = data.settings;
      state.settingsProfile = data.profile;
      if (data.rank) state.me.rank = data.rank;
    } catch {
      state.settings = null;
    }
    state.settingsLoaded = true;
    applySettings();
  }

  function applySettings() {
    $$("[data-moderation]").forEach(element => { element.hidden = !canModerate(); });
    const option = $('#directory-status option[value="game-inactive"]');
    if (option) option.textContent = `Inactive in game (${inactiveDays()}+ days)`;
    const header = $("#directory-table th[title]");
    if (header) header.title = `Inactive = not in game for ${inactiveDays()}+ days`;
    if (location.hash === "#moderation" && !canModerate()) showView();
    if (currentView() === "settings") renderSettings();
  }

  function rankOptions(selected) {
    const ranks = new Map();
    for (const member of state.members) {
      const rank = Number(member.group_rank || 0);
      if (rank > 0 && !ranks.has(rank)) ranks.set(rank, member.group_role || `Rank ${rank}`);
    }
    if (!ranks.has(Number(selected))) ranks.set(Number(selected), "");
    return [...ranks.entries()].sort((a, b) => a[0] - b[0]).map(([rank, role]) =>
      `<option value="${rank}" ${rank === Number(selected) ? "selected" : ""}>${role ? `${esc(role)} (${rank})` : `Rank ${rank}`} and above</option>`).join("");
  }

  function renderSettings() {
    if (!state.settingsLoaded) return;
    const profileForm = $("#profile-settings-form");
    const profile = state.settingsProfile;
    $$("input, textarea, button", profileForm).forEach(element => { element.disabled = !profile; });
    formFail(profileForm, profile ? "" : "You are not in the staff directory yet. The next Roblox group sync will add you.");
    if (profile) {
      profileForm.displayName.value = profile.display_name || "";
      profileForm.timezone.value = profile.timezone || "";
      profileForm.discordUsername.value = profile.discord_username || "";
      profileForm.bio.value = profile.bio || "";
      if (!profile.timezone) profileForm.timezone.placeholder = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London";
    }

    if (!state.canManage || !state.settings) return;
    const form = $("#portal-settings-form");
    for (const [key, value] of Object.entries(state.settings)) {
      const field = form.elements[key];
      if (!field) continue;
      if (field.type === "checkbox") field.checked = Boolean(value);
      else if (field.matches("[data-rank-select]")) field.innerHTML = rankOptions(value);
      else field.value = value;
    }
  }

  $("#profile-settings-form").addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    submitForm(form, async () => {
      await api("/api/staff/settings", {
        method: "PATCH",
        body: {
          displayName: form.displayName.value,
          timezone: form.timezone.value,
          discordUsername: form.discordUsername.value,
          bio: form.bio.value
        }
      });
      toast("Your details are saved.");
      state.loaded.delete("record");
      await Promise.all([loadSettings(), loadDirectory()]);
      renderSettings();
    });
  });

  $("#portal-settings-form").addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    const settings = {};
    for (const key of Object.keys(state.settings || {})) {
      const field = form.elements[key];
      if (field) settings[key] = field.type === "checkbox" ? field.checked : Number(field.value);
    }
    submitForm(form, async () => {
      const data = await api("/api/staff/settings", { method: "PUT", body: { settings } });
      state.settings = data.settings;
      applySettings();
      renderSettings();
      renderDirectory();
      if (state.activity) renderActivity();
      toast("Portal settings saved.");
    });
  });

  /* ------------------------------------------------------------------
     Shift rota
     ------------------------------------------------------------------ */
  state.rotaWeek = 0;
  state.rota = null;
  let rotaRequest = 0;

  function weekStart(offset = 0) {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + offset * 7);
    return date;
  }

  async function loadRota() {
    const start = weekStart(state.rotaWeek);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const last = new Date(end);
    last.setDate(last.getDate() - 1);
    $("#rota-range").textContent = `${shortDate.format(start)} – ${dateFormat.format(last)}`;
    $("#rota-status").textContent = "Loading…";
    const request = ++rotaRequest;
    try {
      const data = await api(`/api/staff/rota?from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(end.toISOString())}`);
      if (request !== rotaRequest) return;
      state.rota = { ...data, start };
      $("#rota-status").textContent = "";
    } catch (error) {
      if (request !== rotaRequest) return;
      state.rota = null;
      $("#rota-status").textContent = "";
      $("#rota-grid").innerHTML = `<article class="portal-panel"><p class="portal-muted">${esc(error.message)}</p></article>`;
      $("#rota-mine").innerHTML = "";
      return;
    }
    renderRota();
  }

  function shiftCard(shift) {
    const { me, canEdit, signupsOpen } = state.rota;
    const start = new Date(shift.starts_at);
    const end = new Date(shift.ends_at);
    const cancelled = shift.status === "cancelled";
    const signedUp = shift.signups.some(person => person.userId === me);
    const hosting = shift.host_id === me;
    const over = end.getTime() < Date.now();
    const full = shift.slots && shift.signups.length >= shift.slots;
    const count = shift.slots ? `${shift.signups.length}/${shift.slots} staff` : `${shift.signups.length} staff`;
    let action = "";
    if (!cancelled && !over && !hosting) {
      if (signedUp) action = `<button class="btn ghost small" type="button" data-shift-signup="${esc(shift.id)}" data-join="0">Drop out</button>`;
      else if ((signupsOpen || canEdit) && !full) action = `<button class="btn small" type="button" data-shift-signup="${esc(shift.id)}" data-join="1">Sign up</button>`;
      else if (full) action = '<span class="portal-muted">Full</span>';
    }
    return `<article class="shift-card${cancelled ? " is-cancelled" : ""}${signedUp || hosting ? " is-mine" : ""}${over ? " is-over" : ""}">
      <header><strong>${esc(timeFormat.format(start))} – ${esc(timeFormat.format(end))}</strong>${cancelled ? '<span class="pill pill-rejected">Cancelled</span>' : hosting ? '<span class="pill pill-active">Hosting</span>' : signedUp ? '<span class="pill pill-active">Signed up</span>' : ""}</header>
      <h3>${esc(shift.title)}</h3>
      <p class="shift-host">${shift.host_id ? `Host: <button type="button" class="link-button" data-open="${esc(shift.host_id)}">${esc(shift.host_name || "Unknown")}</button>` : '<span class="shift-nohost">No host yet</span>'}</p>
      ${shift.notes ? `<p class="shift-notes">${esc(shift.notes)}</p>` : ""}
      <p class="shift-staff" title="${esc(shift.signups.map(person => person.name).join(", "))}">${esc(count)}${shift.signups.length ? `: ${esc(shift.signups.slice(0, 4).map(person => person.name).join(", "))}${shift.signups.length > 4 ? "…" : ""}` : ""}</p>
      ${action || canEdit ? `<div class="shift-actions">${action}${canEdit ? `<button class="link-button" type="button" data-edit-shift="${esc(shift.id)}">Edit</button>` : ""}</div>` : ""}
    </article>`;
  }

  function renderRota() {
    const rota = state.rota;
    if (!rota) return;
    $("#rota-edit-actions").hidden = !rota.canEdit;
    const todayKey = ymd(new Date());
    const days = [];
    for (let i = 0; i < 7; i++) {
      const day = new Date(rota.start);
      day.setDate(day.getDate() + i);
      days.push(day);
    }
    $("#rota-grid").innerHTML = days.map(day => {
      const key = ymd(day);
      const shifts = rota.shifts.filter(shift => ymd(new Date(shift.starts_at)) === key);
      return `<section class="rota-day${key === todayKey ? " is-today" : ""}" aria-label="${esc(dayFormat.format(day))}">
        <header><span>${esc(day.toLocaleDateString("en-GB", { weekday: "long" }))}<small>${esc(shortDate.format(day))}</small></span>
          ${rota.canEdit ? `<button type="button" class="rota-add" data-add-shift="${key}" aria-label="Add a shift on ${esc(dayFormat.format(day))}">+</button>` : ""}</header>
        ${shifts.length ? shifts.map(shiftCard).join("") : '<p class="rota-empty">No shifts</p>'}
      </section>`;
    }).join("");

    const mine = rota.shifts.filter(shift => shift.status !== "cancelled"
      && (shift.host_id === rota.me || shift.signups.some(person => person.userId === rota.me)));
    $("#rota-mine").innerHTML = mine.length
      ? `<p class="portal-sync-status rota-mine">You are on ${mine.length} shift${mine.length === 1 ? "" : "s"} this week: ${mine.map(shift =>
        `<strong>${esc(dayFormat.format(new Date(shift.starts_at)))} ${esc(timeFormat.format(new Date(shift.starts_at)))}</strong> ${esc(shift.title)}${shift.host_id === rota.me ? " (hosting)" : ""}`).join(" · ")}</p>`
      : "";
    const unhosted = rota.shifts.filter(shift => shift.status !== "cancelled" && !shift.host_id && new Date(shift.ends_at) > new Date()).length;
    $("#rota-status").textContent = `${rota.shifts.length} shift${rota.shifts.length === 1 ? "" : "s"}${unhosted ? ` · ${unhosted} need a host` : ""} · times in your timezone`;
  }

  $(".rota-nav").addEventListener("click", event => {
    const button = event.target.closest("[data-week]");
    if (!button) return;
    const step = Number(button.dataset.week);
    state.rotaWeek = step === 0 ? 0 : state.rotaWeek + step;
    loadRota();
  });

  $("#rota-grid").addEventListener("click", event => {
    const signup = event.target.closest("[data-shift-signup]");
    if (signup) {
      const join = signup.dataset.join === "1";
      withBusy(signup, async () => {
        await api("/api/staff/rota", { method: "PATCH", body: { id: signup.dataset.shiftSignup, signup: join } });
        toast(join ? "You are signed up." : "You have dropped out of that shift.");
        await loadRota();
      });
      return;
    }
    const edit = event.target.closest("[data-edit-shift]");
    if (edit) { openShiftDialog(state.rota.shifts.find(shift => shift.id === edit.dataset.editShift)); return; }
    const add = event.target.closest("[data-add-shift]");
    if (add) openShiftDialog(null, add.dataset.addShift);
  });

  const shiftDialog = $("#shift-dialog");
  const shiftForm = $("#shift-form");

  function openShiftDialog(shift, dateKey) {
    shiftForm.reset();
    formFail(shiftForm, "");
    $("#shift-dialog-title").textContent = shift ? "Edit shift" : "Add shift";
    $$("[data-create-only]", shiftForm).forEach(element => { element.hidden = Boolean(shift); });
    $$("[data-edit-only]", shiftForm).forEach(element => { element.hidden = !shift; });
    shiftForm.hostId.innerHTML = '<option value="">No host yet</option>' + activeMembers().map(member =>
      `<option value="${esc(member.roblox_user_id)}">${esc(memberName(member))} · ${esc(member.group_role || "Staff")}</option>`).join("");
    shiftForm.id.value = shift?.id || "";
    if (shift) {
      const start = new Date(shift.starts_at);
      const end = new Date(shift.ends_at);
      shiftForm.title.value = shift.title;
      shiftForm.date.value = ymd(start);
      shiftForm.start.value = hhmm(start);
      shiftForm.end.value = hhmm(end);
      shiftForm.hostId.value = shift.host_id || "";
      shiftForm.slots.value = shift.slots || 0;
      shiftForm.notes.value = shift.notes || "";
      shiftForm.cancelled.checked = shift.status === "cancelled";
      $("#shift-signups").innerHTML = shift.signups.length
        ? `<p class="shift-signup-label">Signed up</p><ul class="shift-signup-list">${shift.signups.map(person =>
          `<li>${esc(person.name)} <button type="button" class="link-button danger" data-remove-signup="${esc(person.userId)}">Remove</button></li>`).join("")}</ul>`
        : '<p class="portal-muted">Nobody has signed up yet.</p>';
    } else {
      shiftForm.date.value = dateKey || ymd(new Date());
      shiftForm.start.value = "18:00";
      shiftForm.end.value = "20:00";
      $("#shift-signups").innerHTML = "";
    }
    shiftDialog.showModal();
  }

  $("#add-shift-button").addEventListener("click", () => openShiftDialog(null));

  shiftForm.addEventListener("submit", event => {
    event.preventDefault();
    const start = new Date(`${shiftForm.date.value}T${shiftForm.start.value}`);
    const end = new Date(`${shiftForm.date.value}T${shiftForm.end.value}`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) { formFail(shiftForm, "Choose a date and times."); return; }
    if (end <= start) end.setDate(end.getDate() + 1); // runs past midnight
    const id = shiftForm.id.value;
    const body = {
      title: shiftForm.title.value,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      hostId: shiftForm.hostId.value,
      slots: Number(shiftForm.slots.value) || 0,
      notes: shiftForm.notes.value
    };
    if (id) Object.assign(body, { id, status: shiftForm.cancelled.checked ? "cancelled" : "scheduled" });
    else body.repeatWeeks = Number(shiftForm.repeatWeeks.value) || 0;
    submitForm(shiftForm, async () => {
      await api("/api/staff/rota", { method: id ? "PATCH" : "POST", body });
      shiftDialog.close();
      toast(id ? "Shift updated." : body.repeatWeeks ? `${body.repeatWeeks + 1} weekly shifts added.` : "Shift added.");
      await loadRota();
    });
  });

  $("#shift-delete").addEventListener("click", event => {
    const id = shiftForm.id.value;
    if (!id || !confirm("Delete this shift? Anyone signed up is removed too. To keep it on the rota, tick Cancelled instead.")) return;
    withBusy(event.currentTarget, async () => {
      await api(`/api/staff/rota?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      shiftDialog.close();
      toast("Shift deleted.");
      await loadRota();
    });
  });

  $("#shift-signups").addEventListener("click", event => {
    const button = event.target.closest("[data-remove-signup]");
    if (!button) return;
    withBusy(button, async () => {
      await api("/api/staff/rota", { method: "PATCH", body: { id: shiftForm.id.value, removeSignup: button.dataset.removeSignup } });
      button.closest("li").remove();
      loadRota();
    });
  });

  /* ------------------------------------------------------------------
     Website: booking requests (management), reviews, gallery and staff of the month
     (management or Public Relations). Served by /api/staff/website.
     ------------------------------------------------------------------ */
  state.website = null;
  state.websiteTab = "reviews";
  state.bookingFilter = "new";
  const BOOKING_LABELS = { new: "New", confirmed: "Confirmed", declined: "Declined", done: "Done" };
  const REVIEW_LABELS = { pending: "Waiting", approved: "On the website", hidden: "Hidden" };
  const starText = rating => "★".repeat(rating) + "☆".repeat(5 - rating);

  async function loadWebsite() {
    try {
      state.website = await api("/api/staff/website");
    } catch (error) {
      state.website = { can: {}, error: error.message };
    }
    const { can = {} } = state.website;
    $$("[data-website]").forEach(element => { element.hidden = !can.website; });
    $$("[data-bookings]").forEach(element => { element.hidden = !can.bookings; });
    $$("[data-website-label]").forEach(element => { element.hidden = !can.website && !can.bookings; });
    const waitingReviews = (state.website.reviews || []).filter(review => review.status === "pending").length;
    const newBookings = (state.website.bookings || []).filter(booking => booking.status === "new").length;
    setBadge("#nav-website", waitingReviews);
    setBadge("#nav-bookings", newBookings);
    if (["website", "bookings"].includes(location.hash.slice(1)) && currentView() !== location.hash.slice(1)) showView();
    renderWebsite();
    renderBookings();
  }

  function setBadge(selector, count) {
    const badge = $(selector);
    if (!badge) return;
    badge.textContent = count;
    badge.hidden = !count;
  }

  async function websiteAction(body, message) {
    await api("/api/staff/website", { method: "POST", body });
    if (message) toast(message);
    await loadWebsite();
  }

  /* ---------- Bookings ---------- */
  function renderBookings() {
    const target = $("#booking-list");
    const data = state.website;
    if (!target || !data) return;
    $$("#booking-filters [data-filter]").forEach(button => button.setAttribute("aria-selected", String(button.dataset.filter === state.bookingFilter)));
    if (data.error) { target.innerHTML = `<article class="portal-panel"><p class="portal-muted">${esc(data.error)}</p></article>`; return; }
    const list = (data.bookings || []).filter(booking => state.bookingFilter === "all" || booking.status === state.bookingFilter);
    $("#booking-status").textContent = `${(data.bookings || []).filter(booking => booking.status === "new").length} new`;
    target.innerHTML = list.length ? list.map(booking => `<article class="leave-item booking-item" data-status="${esc(booking.status)}">
        <header>
          <div class="leave-dates"><strong>${esc(booking.name)}</strong><small>${esc(booking.topic || "Enquiry")} · ${esc(formatDateTime(booking.created_at))}</small></div>
          <span class="pill pill-${booking.status === "confirmed" || booking.status === "done" ? "accepted" : booking.status === "declined" ? "rejected" : "pending"}">${esc(BOOKING_LABELS[booking.status] || booking.status)}</span>
        </header>
        <p>${esc(booking.message)}</p>
        <p class="booking-contact"><a href="mailto:${esc(booking.email)}?subject=${encodeURIComponent(`Your ${booking.topic || "enquiry"} at The Farmers Oak`)}">${esc(booking.email)}</a>${booking.phone ? ` · ${esc(booking.phone)}` : ""}</p>
        ${booking.handled_by_name ? `<p class="leave-review">${esc(BOOKING_LABELS[booking.status])} by ${esc(booking.handled_by_name)}${booking.updated_at ? `, ${esc(timeAgo(booking.updated_at))}` : ""}${booking.staff_note ? `: ${esc(booking.staff_note)}` : ""}</p>` : ""}
        <div class="leave-actions">
          <input type="text" maxlength="500" placeholder="Note for the team (optional)" data-booking-note="${esc(booking.id)}" value="${esc(booking.staff_note || "")}" aria-label="Note for the team">
          ${["confirmed", "declined", "done"].filter(status => status !== booking.status).map(status =>
            `<button type="button" class="btn small ${status === "declined" ? "ghost" : ""}" data-booking="${esc(booking.id)}" data-status="${status}">${{ confirmed: "Confirm", declined: "Decline", done: "Mark done" }[status]}</button>`).join("")}
          <button type="button" class="link-button danger" data-booking-delete="${esc(booking.id)}" data-name="${esc(booking.name)}">Delete</button>
        </div>
      </article>`).join("")
      : `<article class="portal-panel"><p class="portal-muted">${state.bookingFilter === "new" ? "No new booking requests." : "Nothing here."} Messages sent from the website's contact form appear here.</p></article>`;
  }

  $("#booking-filters").addEventListener("click", event => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    state.bookingFilter = button.dataset.filter;
    renderBookings();
  });

  $("#booking-list").addEventListener("click", event => {
    const button = event.target.closest("[data-booking]");
    if (button) {
      const note = $(`[data-booking-note="${CSS.escape(button.dataset.booking)}"]`)?.value || "";
      withBusy(button, () => websiteAction({ kind: "booking", id: button.dataset.booking, status: button.dataset.status, note }, "Booking updated."));
      return;
    }
    const remove = event.target.closest("[data-booking-delete]");
    if (remove && confirm(`Delete the request from ${remove.dataset.name}? This cannot be undone.`)) {
      withBusy(remove, () => websiteAction({ kind: "booking", action: "delete", id: remove.dataset.bookingDelete }, "Request deleted."));
    }
  });

  /* ---------- Website: reviews, gallery, staff of the month ---------- */
  function renderWebsite() {
    const target = $("#website-content");
    const data = state.website;
    if (!target || !data) return;
    $$("#website-tabs [data-tab]").forEach(button => button.setAttribute("aria-selected", String(button.dataset.tab === state.websiteTab)));
    if (data.error) { target.innerHTML = `<article class="portal-panel"><p class="portal-muted">${esc(data.error)}</p></article>`; return; }
    if (state.websiteTab === "gallery") target.innerHTML = renderGalleryAdmin(data.photos || []);
    else if (state.websiteTab === "spotlight") target.innerHTML = renderSpotlightAdmin(data.spotlight);
    else target.innerHTML = renderReviewAdmin(data.reviews || []);
  }

  function renderReviewAdmin(reviews) {
    if (!reviews.length) return '<article class="portal-panel"><p class="portal-muted">No reviews yet. Guests leave them on the website\'s <a href="/reviews.html" target="_blank" rel="noopener">Reviews page</a>.</p></article>';
    return reviews.map(review => `<article class="leave-item review-item" data-status="${review.status === "approved" ? "approved" : review.status === "hidden" ? "cancelled" : "pending"}">
        <header>
          <div class="leave-dates"><strong>${esc(review.name)}${review.roblox_username ? ` <span class="portal-muted">@${esc(review.roblox_username)}</span>` : ""}</strong>
            <small><span class="review-stars" aria-label="${review.rating} out of 5 stars">${starText(review.rating)}</span> · ${esc(formatDateTime(review.created_at))}</small></div>
          <span class="pill pill-${review.status === "approved" ? "accepted" : review.status === "hidden" ? "rejected" : "pending"}">${esc(REVIEW_LABELS[review.status])}${review.featured ? " · featured" : ""}</span>
        </header>
        <p>${esc(review.body)}</p>
        ${review.reviewed_by ? `<p class="leave-review">Checked by ${esc(review.reviewed_by)}</p>` : ""}
        <div class="leave-actions">
          ${review.status !== "approved" || review.featured ? `<button type="button" class="btn small" data-review="${esc(review.id)}" data-status="approved">Show on website</button>` : ""}
          ${review.status !== "approved" || !review.featured ? `<button type="button" class="btn small ghost" data-review="${esc(review.id)}" data-status="approved" data-featured="1">Show and feature first</button>` : ""}
          ${review.status !== "hidden" ? `<button type="button" class="btn small ghost" data-review="${esc(review.id)}" data-status="hidden">Hide</button>` : ""}
          <button type="button" class="link-button danger" data-review-delete="${esc(review.id)}" data-name="${esc(review.name)}">Delete</button>
        </div>
      </article>`).join("");
  }

  function renderGalleryAdmin(photos) {
    return `<article class="portal-panel">
        <div class="portal-panel-heading"><h2>Add a photo</h2><a href="/gallery.html" target="_blank" rel="noopener">View the gallery ↗</a></div>
        <form id="photo-form" class="portal-form">
          <div class="portal-form-grid">
            <label>Photo (JPEG, PNG or WebP)<input type="file" name="file" accept="image/jpeg,image/png,image/webp" required></label>
            <label>Caption (optional)<input type="text" name="caption" maxlength="120" placeholder="e.g. Quiz night in the lounge"></label>
          </div>
          <p class="portal-muted" style="font-size:.85rem">Large photos are made smaller before upload. New photos go first. Until you add any, the website shows the pub's own photos.</p>
          <p class="portal-form-error" hidden></p>
          <div class="portal-form-actions"><button class="btn" type="submit">Upload photo</button></div>
        </form>
      </article>
      ${photos.length ? `<div class="photo-admin-grid">${photos.map(photo => `<article class="photo-admin">
          <img src="${esc(photo.url)}" alt="" loading="lazy">
          <label><span class="sr">Caption</span><input type="text" maxlength="120" value="${esc(photo.caption || "")}" placeholder="No caption" data-caption="${esc(photo.id)}"></label>
          <div class="photo-admin-actions">
            <button type="button" class="link-button" data-move="${esc(photo.id)}" data-by="-1" aria-label="Move earlier">← Earlier</button>
            <button type="button" class="link-button" data-move="${esc(photo.id)}" data-by="1" aria-label="Move later">Later →</button>
            <button type="button" class="link-button danger" data-photo-delete="${esc(photo.id)}">Remove</button>
          </div>
        </article>`).join("")}</div>` : '<article class="portal-panel"><p class="portal-muted">No photos uploaded yet.</p></article>'}`;
  }

  function renderSpotlightAdmin(current) {
    const people = state.members.filter(member => member.status !== "terminated" && Number(member.group_rank || 0) > 0)
      .sort((a, b) => memberName(a).localeCompare(memberName(b)));
    // A suggestion from the game: most time on duty in the last 30 days.
    const top = state.activity?.ok ? [...state.activity.people].sort((a, b) => b.month.duty - a.month.duty)[0] : null;
    const suggested = top && top.month.duty > 0 ? state.members.find(member => String(member.roblox_user_id) === top.userId) : null;
    const month = new Date().toISOString().slice(0, 7);
    return `${current ? `<article class="portal-panel spotlight-current">
          <div class="portal-panel-heading"><h2>On the Team page now</h2><a href="/team.html" target="_blank" rel="noopener">View ↗</a></div>
          <div class="member-cell">${avatar({ roblox_user_id: current.userId })}<span><strong>${esc(current.name)}</strong><small>${esc(current.role || "")} · ${esc(new Date(`${current.month}-15`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }))} · chosen by ${esc(current.setBy || "")}</small></span></div>
          ${current.reason ? `<p style="margin:.8rem 0 0">${esc(current.reason)}</p>` : ""}
          <p style="margin:1rem 0 0"><button type="button" class="link-button danger" data-spotlight-clear>Take it off the Team page</button></p>
        </article>` : ""}
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>${current ? "Choose someone new" : "Choose the staff member of the month"}</h2></div>
        ${suggested ? `<p class="portal-muted" style="margin-bottom:1rem">Suggestion: <strong>${esc(memberName(suggested))}</strong> spent the most time on duty in the last 30 days (${hm(top.month.duty)}).</p>` : ""}
        <form id="spotlight-form" class="portal-form">
          <div class="portal-form-grid">
            <label>Staff member<select name="userId" required><option value="">Choose…</option>${people.map(member => `<option value="${esc(member.roblox_user_id)}" ${suggested && member === suggested ? "selected" : ""}>${esc(memberName(member))} (${esc(member.group_role || "Staff")})</option>`).join("")}</select></label>
            <label>Month<input type="month" name="month" value="${month}" required></label>
          </div>
          <label>Why they were chosen (shown on the Team page)<textarea name="reason" rows="3" maxlength="400" placeholder="e.g. Hosted six shifts and helped train two new bartenders."></textarea></label>
          <p class="portal-form-error" hidden></p>
          <div class="portal-form-actions"><button class="btn" type="submit">Show on the Team page</button></div>
        </form>
      </article>`;
  }

  /** Shrinks a photo to at most 1600 pixels wide and turns it into a JPEG the database can hold. */
  async function preparePhoto(file) {
    const bitmap = await createImageBitmap(file);
    for (const [size, quality] of [[1600, .85], [1280, .8], [1000, .75]]) {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL("image/jpeg", quality);
      if (image.length * .75 < 850000) return { image, width: canvas.width, height: canvas.height };
    }
    throw new Error("That photo is too large, even after making it smaller.");
  }

  $("#website-tabs").addEventListener("click", event => {
    const button = event.target.closest("[data-tab]");
    if (!button) return;
    state.websiteTab = button.dataset.tab;
    renderWebsite();
  });

  $("#website-content").addEventListener("click", event => {
    const review = event.target.closest("[data-review]");
    if (review) {
      withBusy(review, () => websiteAction({ kind: "review", id: review.dataset.review, status: review.dataset.status, featured: Boolean(review.dataset.featured) },
        review.dataset.status === "hidden" ? "Review hidden." : "Review is on the website."));
      return;
    }
    const removeReview = event.target.closest("[data-review-delete]");
    if (removeReview && confirm(`Delete the review from ${removeReview.dataset.name}?`)) {
      withBusy(removeReview, () => websiteAction({ kind: "review", action: "delete", id: removeReview.dataset.reviewDelete }, "Review deleted."));
      return;
    }
    const removePhoto = event.target.closest("[data-photo-delete]");
    if (removePhoto && confirm("Remove this photo from the gallery?")) {
      withBusy(removePhoto, () => websiteAction({ kind: "photo", action: "delete", id: removePhoto.dataset.photoDelete }, "Photo removed."));
      return;
    }
    const move = event.target.closest("[data-move]");
    if (move) {
      const photos = state.website.photos;
      const at = photos.findIndex(photo => photo.id === move.dataset.move);
      const to = at + Number(move.dataset.by);
      if (to < 0 || to >= photos.length) return;
      [photos[at], photos[to]] = [photos[to], photos[at]];
      withBusy(move, async () => {
        await Promise.all(photos.map((photo, index) => api("/api/staff/website", { method: "POST", body: { kind: "photo", action: "update", id: photo.id, caption: photo.caption || "", sortOrder: index } })));
        await loadWebsite();
      });
      return;
    }
    if (event.target.closest("[data-spotlight-clear]") && confirm("Take the staff member of the month off the Team page?")) {
      withBusy(event.target.closest("[data-spotlight-clear]"), () => websiteAction({ kind: "spotlight", action: "clear" }, "Removed from the Team page."));
    }
  });

  $("#website-content").addEventListener("change", event => {
    const field = event.target.closest("[data-caption]");
    if (!field) return;
    const photo = state.website.photos.find(item => item.id === field.dataset.caption);
    api("/api/staff/website", { method: "POST", body: { kind: "photo", action: "update", id: photo.id, caption: field.value, sortOrder: photo.sort_order } })
      .then(() => { photo.caption = field.value; toast("Caption saved."); })
      .catch(error => toast(error.message, true));
  });

  $("#website-content").addEventListener("submit", async event => {
    const form = event.target;
    event.preventDefault();
    const button = $("button[type=submit]", form);
    formFail(form, "");
    button.disabled = true;
    try {
      if (form.id === "photo-form") {
        const file = form.elements.file.files[0];
        if (!file) throw new Error("Choose a photo.");
        button.textContent = "Uploading…";
        const photo = await preparePhoto(file);
        await websiteAction({ kind: "photo", action: "add", caption: form.elements.caption.value, ...photo }, "Photo added to the gallery.");
      } else if (form.id === "spotlight-form") {
        const { userId, month, reason } = form.elements;
        await websiteAction({ kind: "spotlight", userId: userId.value, month: month.value, reason: reason.value }, "Shown on the Team page.");
      }
    } catch (error) {
      formFail(form, error.message);
    } finally {
      button.disabled = false;
      if (form.id === "photo-form") button.textContent = "Upload photo";
    }
  });

  /* ------------------------------------------------------------------
     Affiliates
     ------------------------------------------------------------------ */
  state.affiliates = [];
  state.canEditAffiliates = false;
  state.affiliatesChecked = false;

  async function loadAffiliates() {
    try {
      const data = await api("/api/staff/affiliates");
      state.affiliates = data.affiliates || [];
      state.canEditAffiliates = Boolean(data.canEdit);
      state.affiliatesChecked = true;
      state.loaded.add("affiliates");
      $$('[data-affiliates]').forEach(element => { element.hidden = !state.canEditAffiliates; });
      renderAffiliates();
      if (location.hash === "#affiliates" && !state.canEditAffiliates) location.hash = "#overview";
    } catch (error) {
      state.canEditAffiliates = false;
      state.affiliatesChecked = true;
      $$('[data-affiliates]').forEach(element => { element.hidden = true; });
      $("#affiliate-list").innerHTML = `<article class="portal-panel"><p class="portal-muted">${esc(error.message)}</p></article>`;
    }
  }

  function renderAffiliates() {
    $("#affiliate-list").innerHTML = state.affiliates.length ? `<div class="doc-grid affiliate-admin-grid">${state.affiliates.map(item => `<article class="doc-card affiliate-admin-card">
      <div class="affiliate-admin-head">
        ${item.image_url ? `<img class="affiliate-admin-logo" src="${esc(item.image_url)}" alt="">` : ""}
        <h3><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.name)}</a></h3>
      </div>
      ${item.description ? `<p class="affiliate-admin-desc">${esc(item.description)}</p>` : ""}
      <div class="doc-foot"><a class="btn ghost small" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Open website &#8599;</a>
      ${state.canEditAffiliates ? `<button type="button" class="link-button" data-edit-affiliate="${esc(item.id)}">Edit</button>` : ""}</div>
    </article>`).join("")}</div>`
      : '<article class="portal-panel"><p class="portal-muted">No affiliates yet.</p></article>';
  }

  const affiliateDialog = $("#affiliate-dialog");
  const affiliateForm = $("#affiliate-form");

  function renderAffiliateLinkRows(links) {
    const list = $("#affiliate-link-list");
    list.innerHTML = "";
    (links || []).forEach(link => addAffiliateLinkRow(link.label, link.url));
  }

  function addAffiliateLinkRow(label = "", url = "") {
    const row = document.createElement("div");
    row.className = "affiliate-link-row";
    row.innerHTML = `<label>Link name<input name="linkLabel" maxlength="40" placeholder="Website, Discord, TikTok..." value="${esc(label)}"></label>
      <label>Link URL<input name="linkUrl" type="url" maxlength="500" placeholder="https://..." value="${esc(url)}"></label>
      <button type="button" class="link-button danger affiliate-link-remove" aria-label="Remove link">Remove</button>`;
    $("#affiliate-link-list").append(row);
  }

  function openAffiliateDialog(item) {
    affiliateForm.reset();
    formFail(affiliateForm, "");
    $("#affiliate-dialog-title").textContent = item ? "Edit affiliate" : "Add affiliate";
    $("#affiliate-delete").hidden = !item;
    affiliateForm.id.value = item?.id || "";
    affiliateForm.name.value = item?.name || "";
    affiliateForm.url.value = item?.url || "";
    affiliateForm.imageUrl.value = item?.image_url || "";
    affiliateForm.bannerUrl.value = item?.banner_url || "";
    let links = [];
    try { links = item?.links_json ? JSON.parse(item.links_json) : []; } catch { links = []; }
    renderAffiliateLinkRows(links);
    if (!item || !links.length) addAffiliateLinkRow();
    affiliateForm.sortOrder.value = item?.sort_order ?? 0;
    affiliateForm.description.value = item?.description || "";
    affiliateDialog.showModal();
  }

  $("#add-affiliate-button").addEventListener("click", () => openAffiliateDialog(null));
  $("#affiliate-dialog").addEventListener("click", event => {
    const addButton = event.target.closest("#add-affiliate-link");
    if (addButton) {
      addAffiliateLinkRow();
      const inputs = $("#affiliate-link-list").querySelectorAll('[name="linkLabel"]');
      inputs[inputs.length - 1]?.focus();
      return;
    }
    const removeButton = event.target.closest(".affiliate-link-remove");
    if (removeButton) removeButton.closest(".affiliate-link-row")?.remove();
  });
  $("#affiliate-list").addEventListener("click", event => {
    const button = event.target.closest("[data-edit-affiliate]");
    if (button) openAffiliateDialog(state.affiliates.find(item => item.id === button.dataset.editAffiliate));
  });

  affiliateForm.addEventListener("submit", event => {
    event.preventDefault();
    const id = affiliateForm.id.value;
    submitForm(affiliateForm, async () => {
      await api("/api/staff/affiliates", {
        method: id ? "PATCH" : "POST",
        body: {
          id: id || undefined,
          name: affiliateForm.name.value,
          url: affiliateForm.url.value,
          imageUrl: affiliateForm.imageUrl.value,
          bannerUrl: affiliateForm.bannerUrl.value,
          links: [...$("#affiliate-link-list").querySelectorAll(".affiliate-link-row")].map(row => ({
            label: row.querySelector('[name="linkLabel"]').value,
            url: row.querySelector('[name="linkUrl"]').value
          })),
          sortOrder: Number(affiliateForm.sortOrder.value) || 0,
          description: affiliateForm.description.value
        }
      });
      affiliateDialog.close();
      toast(id ? "Affiliate updated." : "Affiliate added.");
      await loadAffiliates();
    });
  });

  $("#affiliate-delete").addEventListener("click", event => {
    const id = affiliateForm.id.value;
    if (!id || !confirm("Remove this affiliate from the public page?")) return;
    withBusy(event.currentTarget, async () => {
      await api(`/api/staff/affiliates?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      affiliateDialog.close();
      toast("Affiliate removed.");
      await loadAffiliates();
    });
  });

  /* ------------------------------------------------------------------
     Documents
     ------------------------------------------------------------------ */
  state.documents = [];

  async function loadDocuments() {
    try {
      const data = await api("/api/staff/documents");
      state.documents = data.documents || [];
      state.loaded.add("documents");
      renderDocuments();
    } catch (error) {
      $("#document-list").innerHTML = `<article class="portal-panel"><p class="portal-muted">${esc(error.message)}</p></article>`;
    }
  }

  function renderDocuments() {
    const groups = new Map();
    for (const doc of state.documents) {
      if (!groups.has(doc.category)) groups.set(doc.category, []);
      groups.get(doc.category).push(doc);
    }
    $("#document-categories").innerHTML = [...groups.keys()].map(name => `<option value="${esc(name)}">`).join("");
    $("#document-list").innerHTML = groups.size ? [...groups.entries()].map(([category, docs]) => `<section class="doc-group">
        <h2>${esc(category)}</h2>
        <div class="doc-grid">${docs.map(doc => `<article class="doc-card">
          <h3><a href="${esc(doc.url)}" target="_blank" rel="noopener noreferrer">${esc(doc.title)}</a></h3>
          ${doc.description ? `<p>${esc(doc.description)}</p>` : ""}
          <div class="doc-foot"><a class="btn ghost small" href="${esc(doc.url)}" target="_blank" rel="noopener noreferrer">Open document &#8599;</a>
          ${state.canManage ? `<button type="button" class="link-button" data-edit-document="${esc(doc.id)}">Edit</button>` : ""}</div>
        </article>`).join("")}</div>
      </section>`).join("")
      : '<article class="portal-panel"><p class="portal-muted">No documents yet.</p></article>';
  }

  const documentDialog = $("#document-dialog");
  const documentForm = $("#document-form");

  function openDocumentDialog(doc) {
    documentForm.reset();
    formFail(documentForm, "");
    $("#document-dialog-title").textContent = doc ? "Edit document" : "Add document";
    $("#document-delete").hidden = !doc;
    documentForm.id.value = doc?.id || "";
    documentForm.title.value = doc?.title || "";
    documentForm.url.value = doc?.url || "";
    documentForm.category.value = doc?.category || "";
    documentForm.sortOrder.value = doc?.sort_order ?? 0;
    documentForm.description.value = doc?.description || "";
    documentDialog.showModal();
  }

  $("#add-document-button").addEventListener("click", () => openDocumentDialog(null));
  $("#document-list").addEventListener("click", event => {
    const button = event.target.closest("[data-edit-document]");
    if (button) openDocumentDialog(state.documents.find(doc => doc.id === button.dataset.editDocument));
  });

  documentForm.addEventListener("submit", event => {
    event.preventDefault();
    const id = documentForm.id.value;
    submitForm(documentForm, async () => {
      await api("/api/staff/documents", {
        method: id ? "PATCH" : "POST",
        body: {
          id: id || undefined,
          title: documentForm.title.value,
          url: documentForm.url.value,
          category: documentForm.category.value,
          sortOrder: Number(documentForm.sortOrder.value) || 0,
          description: documentForm.description.value
        }
      });
      documentDialog.close();
      toast(id ? "Document updated." : "Document added.");
      await loadDocuments();
    });
  });

  $("#document-delete").addEventListener("click", event => {
    const id = documentForm.id.value;
    if (!id || !confirm("Remove this document from the portal? The Google Doc itself is not touched.")) return;
    withBusy(event.currentTarget, async () => {
      await api(`/api/staff/documents?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      documentDialog.close();
      toast("Document removed.");
      await loadDocuments();
    });
  });

  /* ------------------------------------------------------------------
     Leave requests
     ------------------------------------------------------------------ */
  state.leave = null;
  state.leaveFilter = "pending";
  const LEAVE_PILLS = { pending: ["pending", "Pending"], approved: ["accepted", "Approved"], denied: ["rejected", "Denied"], cancelled: ["revoked", "Cancelled"] };
  const leaveDays = leave => Math.round((Date.parse(`${leave.ends_on}T00:00:00Z`) - Date.parse(`${leave.starts_on}T00:00:00Z`)) / 86400000) + 1;

  function leavePill(leave, today) {
    if (leave.status === "approved" && leave.starts_on <= today && leave.ends_on >= today) return '<span class="pill pill-loa">On leave now</span>';
    if (leave.status === "approved" && leave.ends_on < today) return '<span class="pill pill-inactive">Finished</span>';
    const [tone, label] = LEAVE_PILLS[leave.status] || ["inactive", leave.status];
    return `<span class="pill pill-${tone}">${esc(label)}</span>`;
  }

  async function loadLeave() {
    try {
      state.leave = await api("/api/staff/leave");
    } catch (error) {
      $("#leave-mine").innerHTML = `<p class="portal-muted">${esc(error.message)}</p>`;
      return;
    }
    renderLeave();
  }

  async function loadLeaveCount() {
    if (!state.canManage) return;
    try {
      state.leave = await api("/api/staff/leave");
      renderLeaveCount();
    } catch { /* the page shows the error when opened */ }
  }

  function renderLeaveCount() {
    const pending = (state.leave?.all || []).filter(leave => leave.status === "pending" && leave.roblox_user_id !== state.leave.me).length;
    const badge = $("#nav-leave");
    badge.textContent = pending;
    badge.hidden = !pending;
  }

  function leaveItem(leave, { manage }) {
    const today = state.leave.today;
    const days = leaveDays(leave);
    const canCancel = ["pending", "approved"].includes(leave.status) && leave.ends_on >= today
      && (leave.roblox_user_id === state.leave.me || state.canManage);
    const review = manage && leave.status === "pending" && leave.roblox_user_id !== state.leave.me;
    return `<article class="leave-item" data-status="${esc(leave.status)}">
      <header>
        ${manage ? personButton(leave.roblox_user_id, leave.name, leave.group_role || "") : ""}
        <div class="leave-dates"><strong>${esc(formatDate(leave.starts_on))}${leave.ends_on !== leave.starts_on ? ` – ${esc(formatDate(leave.ends_on))}` : ""}</strong>
          <small>${days} day${days === 1 ? "" : "s"} · asked ${esc(timeAgo(leave.created_at))}</small></div>
        ${leavePill(leave, today)}
      </header>
      <p>${esc(leave.reason)}</p>
      ${leave.reviewed_by_name ? `<p class="leave-review">${leave.status === "approved" ? "Approved" : leave.status === "denied" ? "Denied" : "Reviewed"} by ${esc(leave.reviewed_by_name)}${leave.review_note ? `: “${esc(leave.review_note)}”` : ""}</p>` : ""}
      ${review ? `<div class="leave-actions"><input type="text" maxlength="500" placeholder="Note (optional)" data-leave-note aria-label="Review note">
          <button class="btn small" type="button" data-review-leave="approved" data-id="${esc(leave.id)}">Approve</button>
          <button class="btn ghost small" type="button" data-review-leave="denied" data-id="${esc(leave.id)}">Deny</button></div>`
        : canCancel ? `<div class="leave-actions"><button class="link-button danger" type="button" data-cancel-leave="${esc(leave.id)}">${leave.status === "approved" && leave.starts_on <= today ? "End leave early" : "Cancel request"}</button></div>` : ""}
    </article>`;
  }

  function renderLeave() {
    const data = state.leave;
    if (!data) return;
    const form = $("#leave-form");
    form.startsOn.min = data.today;
    form.endsOn.min = form.startsOn.value || data.today;
    $("#leave-hint").textContent = `Up to ${data.maxDays} days at a time. Once management approves it, your status changes to Leave of absence for those days, and back when you return.`;
    $("#leave-mine").innerHTML = data.mine.length
      ? data.mine.map(leave => leaveItem(leave, { manage: false })).join("")
      : '<p class="portal-muted">You have not asked for any leave.</p>';

    if (state.canManage) {
      $$("#leave-filters [data-filter]").forEach(button => button.setAttribute("aria-selected", String(button.dataset.filter === state.leaveFilter)));
      const list = data.all.filter(leave => state.leaveFilter === "all" ? true
        : state.leaveFilter === "pending" ? leave.status === "pending"
        : leave.status === "approved" && leave.ends_on >= data.today);
      if (state.leaveFilter === "current") list.sort((a, b) => a.starts_on.localeCompare(b.starts_on));
      $("#leave-all").innerHTML = list.length ? list.map(leave => leaveItem(leave, { manage: true })).join("")
        : `<p class="portal-muted">${state.leaveFilter === "pending" ? "No leave waiting for review." : "Nothing to show."}</p>`;
      renderLeaveCount();
    }
  }

  $("#leave-form").startsOn.addEventListener("change", event => {
    const form = event.currentTarget.form;
    form.endsOn.min = form.startsOn.value;
    if (!form.endsOn.value || form.endsOn.value < form.startsOn.value) form.endsOn.value = form.startsOn.value;
  });

  $("#leave-form").addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    submitForm(form, async () => {
      await api("/api/staff/leave", { method: "POST", body: { startsOn: form.startsOn.value, endsOn: form.endsOn.value, reason: form.reason.value } });
      form.reset();
      toast("Leave requested. Management will review it.");
      await loadLeave();
    });
  });

  $("#leave-filters").addEventListener("click", event => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    state.leaveFilter = button.dataset.filter;
    renderLeave();
  });

  $('[data-view="leave"]').addEventListener("click", event => {
    const review = event.target.closest("[data-review-leave]");
    if (review) {
      const note = review.closest(".leave-actions").querySelector("[data-leave-note]")?.value || "";
      withBusy(review, async () => {
        await api("/api/staff/leave", { method: "PATCH", body: { id: review.dataset.id, status: review.dataset.reviewLeave, note } });
        toast(review.dataset.reviewLeave === "approved" ? "Leave approved." : "Leave denied.");
        await Promise.all([loadLeave(), loadDirectory()]);
      });
      return;
    }
    const cancel = event.target.closest("[data-cancel-leave]");
    if (cancel && confirm("Cancel this leave?")) {
      withBusy(cancel, async () => {
        await api("/api/staff/leave", { method: "PATCH", body: { id: cancel.dataset.cancelLeave, status: "cancelled" } });
        toast("Leave cancelled.");
        await Promise.all([loadLeave(), loadDirectory()]);
      });
    }
  });

  /* ------------------------------------------------------------------
     Game bans
     ------------------------------------------------------------------ */
  function banLength(seconds) {
    if (!seconds) return "Permanent";
    const hours = seconds / 3600;
    if (hours < 24) return `${+hours.toFixed(1)} hour${hours === 1 ? "" : "s"}`;
    const days = hours / 24;
    return `${+days.toFixed(1)} day${days === 1 ? "" : "s"}`;
  }

  async function loadModeration() {
    const body = $("#ban-body");
    if (!body.children.length) body.innerHTML = '<tr><td colspan="5" class="portal-muted">Loading bans from Roblox…</td></tr>';
    let data;
    try {
      data = await api("/api/staff/moderation");
    } catch (error) {
      body.innerHTML = `<tr><td colspan="5" class="portal-muted">${esc(error.message)}</td></tr>`;
      return;
    }
    const setup = $("#moderation-setup");
    setup.innerHTML = !data.configured || data.error ? `<article class="portal-panel">
        <h2>Connect game bans</h2>
        <p class="portal-muted">${esc(data.error || "ROBLOX_API_KEY is not set.")}</p>
        <ol class="setup-steps">
          <li>Open the Roblox Creator Dashboard, then <strong>Open Cloud → API Keys</strong>, and edit the key the portal uses.</li>
          <li>Under <strong>Access permissions</strong> add <strong>user-restrictions</strong> for the game, with <code>universe.user-restriction:read</code> and <code>universe.user-restriction:write</code>.</li>
          <li>Save. The key in Cloudflare does not need to change.</li>
        </ol>
      </article>` : "";

    $("#ban-count").textContent = data.bans.length ? `${data.bans.length} player${data.bans.length === 1 ? "" : "s"}` : "";
    body.innerHTML = data.bans.length ? data.bans.map(ban => `<tr>
        <td><span class="member-cell">${avatar({ roblox_user_id: ban.userId, avatar_url: ban.avatarUrl })}<span><strong>${esc(ban.name || `User ${ban.userId}`)}</strong><small>ID ${esc(ban.userId)}</small></span></span></td>
        <td><span class="ban-reason">${esc(ban.privateReason || "No reason given")}</span>${ban.displayReason ? `<small class="portal-muted">Player sees: ${esc(ban.displayReason)}</small>` : ""}</td>
        <td>${ban.startTime ? `<span title="${esc(formatDateTime(ban.startTime))}">${esc(timeAgo(ban.startTime))}</span>` : "–"}</td>
        <td>${ban.expiresAt ? `<span title="${esc(formatDateTime(ban.expiresAt))}">${esc(formatDateTime(ban.expiresAt))}</span>` : '<span class="pill pill-terminated">Permanent</span>'}</td>
        <td><button class="btn ghost small" type="button" data-unban="${esc(ban.userId)}" data-name="${esc(ban.name || ban.userId)}">Unban</button></td>
      </tr>`).join("") : `<tr><td colspan="5" class="portal-muted">${data.error ? "Not connected yet." : "Nobody is banned."}</td></tr>`;

    const history = data.history.length ? data.history.map(item => `<tr>
        <td><span title="${esc(formatDateTime(item.createTime))}">${esc(timeAgo(item.createTime))}</span></td>
        <td><strong>${esc(item.name || `User ${item.userId}`)}</strong></td>
        <td>${item.active ? `<span class="pill pill-rejected">Banned</span> <small class="portal-muted">${esc(banLength(item.durationSeconds))}</small>` : '<span class="pill pill-accepted">Unbanned</span>'}</td>
        <td>${esc(item.moderator)}</td>
        <td>${esc(item.privateReason || "–")}</td>
      </tr>`) : data.log.map(item => `<tr>
        <td><span title="${esc(formatDateTime(item.created_at))}">${esc(timeAgo(item.created_at))}</span></td>
        <td><strong>${esc(item.username || `User ${item.roblox_user_id}`)}</strong></td>
        <td>${item.action === "ban" ? `<span class="pill pill-rejected">Banned</span> <small class="portal-muted">${esc(banLength(item.duration_seconds))}</small>` : '<span class="pill pill-accepted">Unbanned</span>'}</td>
        <td>${esc(item.created_by_name || "")}</td>
        <td>${esc(item.reason || "–")}</td>
      </tr>`);
    $("#ban-history").innerHTML = history.length ? history.join("") : '<tr><td colspan="5" class="portal-muted">No bans recorded yet.</td></tr>';
  }

  const banForm = $("#ban-form");
  function banTarget() {
    const value = banForm.target.value.trim().replace(/^@/, "");
    return /^\d{4,20}$/.test(value) ? { userId: value } : { username: value };
  }

  async function sendBan(body, message) {
    await api("/api/staff/moderation", { method: "POST", body });
    toast(message);
    banForm.reset();
    await loadModeration();
  }

  banForm.addEventListener("submit", event => {
    event.preventDefault();
    const target = banForm.target.value.trim();
    const hours = Number(banForm.durationHours.value);
    const length = banForm.durationHours.selectedOptions[0].textContent.toLowerCase();
    if (!confirm(`Ban ${target} from the game ${hours ? `for ${length}` : "permanently"}?`)) return;
    submitForm(banForm, () => sendBan({
      ...banTarget(),
      durationHours: hours,
      reason: banForm.reason.value,
      displayReason: banForm.displayReason.value,
      excludeAlts: banForm.excludeAlts.checked
    }, `${target} is banned.`));
  });

  $("#unban-button").addEventListener("click", () => {
    const target = banForm.target.value.trim();
    if (!target) { formFail(banForm, "Enter the username or user ID to unban."); return; }
    if (!confirm(`Unban ${target}?`)) return;
    submitForm(banForm, () => sendBan({ ...banTarget(), unban: true, reason: banForm.reason.value }, `${target} is unbanned.`));
  });

  $("#ban-body").addEventListener("click", event => {
    const button = event.target.closest("[data-unban]");
    if (!button || !confirm(`Unban ${button.dataset.name}?`)) return;
    withBusy(button, () => sendBan({ userId: button.dataset.unban, unban: true }, `${button.dataset.name} is unbanned.`));
  });

  /* ------------------------------------------------------------------
     Reports
     ------------------------------------------------------------------ */
  async function loadReports() {
    const target = $("#reports-content");
    await state.settingsReady;
    try {
      const [data] = await Promise.all([
        api("/api/staff/reports"),
        state.loaded.has("activity") ? null : loadActivity()
      ]);
      renderReportMaker();
      renderReports(data);
    } catch (error) {
      target.innerHTML = `<article class="portal-panel"><p class="portal-muted">${esc(error.message)}</p></article>`;
    }
  }

  function barList(rows, { color = "var(--greenl)", empty = "Nothing yet." } = {}) {
    if (!rows.length) return `<p class="portal-muted">${esc(empty)}</p>`;
    const max = Math.max(1, ...rows.map(row => row.count));
    return `<div class="portal-bars">${rows.map(row => `<div class="portal-bar-row">
      <header><span>${row.html || esc(row.name)}</span><strong>${row.label ?? row.count}</strong></header>
      <div class="portal-bar-track"><span style="--dept:${esc(row.color || color)};width:${(row.count / max) * 100}%"></span></div>
    </div>`).join("")}</div>`;
  }

  const peopleList = (rows, unit) => rows.length
    ? `<ul class="live-list">${rows.map(row => `<li>${personButton(row.userId, row.name)}<strong>${row.count} ${esc(unit)}${row.count === 1 ? "" : "s"}</strong></li>`).join("")}</ul>`
    : '<p class="portal-muted">Nothing in the last 30 days.</p>';

  function renderReports(data) {
    const roster = Object.entries(data.status).filter(([status]) => status !== "terminated").reduce((sum, [, count]) => sum + count, 0);
    const monthLabel = key => new Date(`${key}-01T12:00:00`).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
    const series = [["positive", "Promotions, commendations & training", "#2f7d4f"], ["discipline", "Disciplinary actions", "#a8382a"], ["notes", "Notes", "var(--brass)"]];
    const maxMonth = Math.max(1, ...data.perMonth.flatMap(month => series.map(([key]) => month[key])));
    const chart = data.perMonth.map(month => `<div class="month-col">
        <div class="month-bars">${series.map(([key, label, color]) => `<span style="height:${(month[key] / maxMonth) * 100}%;background:${color}" title="${esc(`${monthLabel(month.month)}: ${month[key]} ${label.toLowerCase()}`)}"></span>`).join("")}</div>
        <small>${esc(monthLabel(month.month))}</small>
      </div>`).join("");

    const target = state.settings?.weeklyHoursTarget || 0;
    let targetPanel;
    if (!target) {
      targetPanel = `<p class="portal-muted">No weekly target is set. Set the weekly hours target in <a href="#settings">Settings</a> to see who is falling short.</p>`;
    } else if (!state.activity?.ok) {
      targetPanel = `<p class="portal-muted">Game activity is unavailable${state.activity?.error ? `: ${esc(state.activity.error)}` : ""}.</p>`;
    } else {
      const goal = target * 3600;
      const people = state.activity.people.map(person => ({ ...person, hours: person.week.game }))
        .sort((a, b) => a.hours - b.hours);
      const met = people.filter(person => person.hours >= goal).length;
      const under = people.filter(person => person.hours < goal);
      targetPanel = `<p class="portal-muted report-target-summary"><strong>${met}</strong> of ${people.length} tracked staff reached ${target} hour${target === 1 ? "" : "s"} in game in the last 7 days.</p>
        ${barList(under.slice(0, 15).map(person => ({
          html: `<button type="button" class="link-button" data-open="${esc(person.userId)}">${esc(person.name)}</button> <small class="portal-muted">${esc(person.role || "")}</small>`,
          count: Math.min(person.hours, goal),
          label: `${hm(person.hours)} / ${target}h`,
          color: person.hours < goal / 2 ? "#8b2e22" : "var(--brass)"
        })), { empty: "Everyone tracked has met the target." })}
        ${under.length > 15 ? `<p class="portal-muted" style="margin-top:.6rem">And ${under.length - 15} more.</p>` : ""}`;
    }

    const actionRows = Object.entries(data.actionTypes).sort((a, b) => b[1] - a[1]).map(([type, count]) => ({
      name: actionLabel(type), count,
      color: { good: "var(--greenl)", bad: "#8b2e22", warn: "var(--brass)" }[ACTION_TYPES[type]?.tone] || "#626e65"
    }));

    $("#reports-content").innerHTML = `
      <div class="portal-stats">
        <article class="portal-stat"><span>Staff on roster</span><strong>${roster}</strong><small>${data.status.active || 0} active · ${data.status.suspended || 0} suspended</small></article>
        <article class="portal-stat"><span>On leave today</span><strong>${data.leave.onLeaveNow}</strong><small>${data.leave.upcoming.length} approved leave coming up or ongoing</small></article>
        <article class="portal-stat"><span>Staff with active warnings</span><strong>${data.warned.length}</strong><small>${data.warned.reduce((sum, row) => sum + row.count, 0)} warnings or strikes in force</small></article>
        <article class="portal-stat"><span>Shifts, last 30 days</span><strong>${data.rota.total || 0}</strong><small>${data.rota.cancelled || 0} cancelled · ${data.rota.unhosted || 0} without a host</small></article>
      </div>
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>Last 6 months</h2>
          <span class="chart-key">${series.map(([, label, color]) => `<span><i style="background:${color}"></i>${esc(label)}</span>`).join(" ")}</span></div>
        <div class="month-chart">${chart}</div>
        <div class="portal-table-wrap"><table class="portal-table report-table">
          <thead><tr><th scope="col">Month</th><th scope="col">Joined</th><th scope="col">Positive</th><th scope="col">Disciplinary</th><th scope="col">Notes</th><th scope="col">Leave approved</th><th scope="col">Game bans</th></tr></thead>
          <tbody>${data.perMonth.slice().reverse().map(month => `<tr><td><strong>${esc(monthLabel(month.month))}</strong></td><td>${month.joined}</td><td>${month.positive}</td><td>${month.discipline}</td><td>${month.notes}${month.disciplinaryNotes ? ` <small class="portal-muted">(${month.disciplinaryNotes} disciplinary)</small>` : ""}</td><td>${month.leave}</td><td>${month.bans}</td></tr>`).join("")}</tbody>
        </table></div>
      </article>
      <div class="portal-columns">
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Weekly activity target</h2><a href="#activity">Activity</a></div>
          ${targetPanel}
        </article>
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>HR actions by type</h2><span class="portal-muted">Last 6 months</span></div>
          ${barList(actionRows, { empty: "No HR actions logged in the last 6 months." })}
        </article>
      </div>
      <div class="portal-columns">
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Staff by department</h2><a href="#departments">Departments</a></div>
          ${barList(data.departments)}
        </article>
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Staff by rank</h2></div>
          ${barList(data.ranks.map(row => ({ ...row, color: "var(--brass)" })))}
        </article>
      </div>
      <div class="portal-columns portal-columns-3">
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Most active warnings</h2></div>
          ${data.warned.length ? `<ul class="live-list">${data.warned.map(row => `<li>${personButton(row.userId, row.name)}<span class="flag flag-warn">${row.count}</span></li>`).join("")}</ul>` : '<p class="portal-muted">No warnings in force.</p>'}
        </article>
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Top shift hosts</h2><a href="#rota">Rota</a></div>
          ${peopleList(data.rota.hosts, "shift")}
        </article>
        <article class="portal-panel">
          <div class="portal-panel-heading"><h2>Most shift sign-ups</h2></div>
          ${peopleList(data.rota.signups, "shift")}
        </article>
      </div>
      <article class="portal-panel">
        <div class="portal-panel-heading"><h2>Leave coming up</h2><a href="#leave">Leave requests</a></div>
        ${data.leave.upcoming.length ? `<ul class="live-list">${data.leave.upcoming.map(row => `<li>${personButton(row.roblox_user_id, row.name)}<span>${esc(formatDate(row.starts_on))} – ${esc(formatDate(row.ends_on))}</span></li>`).join("")}</ul>` : '<p class="portal-muted">Nobody has leave booked.</p>'}
      </article>`;
  }

  // Broken Roblox thumbnails fall back to the pub logo.
  document.addEventListener("error", event => {
    const image = event.target;
    if (image instanceof HTMLImageElement && image.classList.contains("portal-avatar") && !image.dataset.fallback) {
      image.dataset.fallback = "1";
      image.src = "/images/logo.png";
    }
  }, true);
})();
