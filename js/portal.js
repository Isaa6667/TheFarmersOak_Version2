document.addEventListener("DOMContentLoaded", async () => {
  const login = document.getElementById("portal-login"), content = document.getElementById("portal-content");
  const user = document.getElementById("portal-user"), title = document.getElementById("portal-title");
  const navButtons = [...document.querySelectorAll(".portal-nav-item[data-view]")], views = [...document.querySelectorAll(".portal-view")];
  navButtons.forEach(button => button.addEventListener("click", () => {
    navButtons.forEach(item => item.classList.toggle("active", item === button));
    views.forEach(view => view.classList.toggle("active", view.dataset.view === button.dataset.view));
    title.textContent = button.textContent;
  }));
  const menu = document.querySelector(".portal-menu"), sidebar = document.querySelector(".portal-sidebar");
  menu?.addEventListener("click", () => { const open = sidebar.classList.toggle("open"); menu.setAttribute("aria-expanded", String(open)); });

  const sessionResponse = await fetch("/api/staff/me", { headers: { Accept: "application/json" } });
  if (!sessionResponse.ok) { login.hidden = false; content.hidden = true; user.textContent = "Not signed in"; return; }
  const session = await sessionResponse.json();
  login.hidden = true; content.hidden = false;
  user.innerHTML = session.user.picture ? `<img src="${session.user.picture}" alt=""><strong>${escapeHTML(session.user.name)}</strong>` : `<strong>${escapeHTML(session.user.name)}</strong>`;
  await loadApplications(); await loadActivity(); await loadHR();

  async function loadApplications() {
    const response = await fetch("/api/staff/applications"), data = await response.json();
    const status = document.getElementById("application-status"), list = document.getElementById("application-list");
    if (!response.ok) { status.textContent = data.error || "Unavailable"; return; }
    const applications = data.applications || [];
    document.getElementById("application-count").textContent = applications.length;
    document.getElementById("pending-count").textContent = applications.filter(item => item.status === "pending").length;
    document.getElementById("overview-status").textContent = `${applications.length} applications, ${applications.filter(item => item.status === "pending").length} pending review.`;
    status.textContent = `${applications.length} total`;
    list.innerHTML = applications.length ? applications.map(application => {
      let answers = {}; try { answers = JSON.parse(application.answers || "{}"); } catch {}
      return `<article class="portal-item" data-id="${escapeHTML(application.id)}"><h3>${escapeHTML(application.roblox_username)} · ${escapeHTML(application.application_type || application.role)}</h3><p><strong>Discord:</strong> ${escapeHTML(application.discord_username)} ${escapeHTML(application.discord_id || "")}</p><p><strong>Timezone:</strong> ${escapeHTML(application.timezone || "Not supplied")}</p><p><strong>Status:</strong> ${escapeHTML(application.status)}</p><p>${escapeHTML(application.motivation)}</p><details><summary>View submitted answers</summary><pre>${escapeHTML(JSON.stringify(answers, null, 2))}</pre></details><div class="portal-actions"><select aria-label="Application status"><option value="pending" ${application.status === "pending" ? "selected" : ""}>Pending</option><option value="accepted" ${application.status === "accepted" ? "selected" : ""}>Accepted</option><option value="rejected" ${application.status === "rejected" ? "selected" : ""}>Rejected</option></select><input aria-label="Review note" maxlength="1000" value="${escapeHTML(application.review_note || "")}" placeholder="Review note"><button type="button">Save</button></div></article>`;
    }).join("") : '<p>No applications submitted yet.</p>';
    list.querySelectorAll(".portal-item").forEach(item => item.querySelector("button").addEventListener("click", async () => {
      const save = await fetch("/api/staff/applications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.dataset.id, status: item.querySelector("select").value, note: item.querySelector("input").value }) });
      if (save.ok) loadApplications();
    }));
  }

  async function loadActivity() {
    const response = await fetch("/api/staff/activity"), data = await response.json(), list = document.getElementById("activity-list");
    document.getElementById("activity-status").textContent = data.configured ? "Connected" : "Not configured";
    list.innerHTML = !data.configured ? '<p>Activity is not connected to the bot yet. Configure BOT_API_BASE and BOT_API_TOKEN.</p>' : Array.isArray(data.records) ? data.records.map(record => `<article class="portal-item"><h3>${escapeHTML(record.name || record.roblox_username || "Staff member")}</h3><pre>${escapeHTML(JSON.stringify(record, null, 2))}</pre></article>`).join("") : '<p>No activity records returned.</p>';
  }

  async function loadHR() {
    const response = await fetch("/api/staff/hr"), data = await response.json(), list = document.getElementById("hr-list");
    list.innerHTML = !response.ok ? `<p>${escapeHTML(data.error || "Unavailable")}</p>` : data.records.length ? data.records.map(record => `<article class="portal-item"><h3>${escapeHTML(record.record_type)}</h3><p>${escapeHTML(record.details)}</p><small>${escapeHTML(record.created_at)}</small></article>`).join("") : '<p>No HR records for this account.</p>';
  }

  function escapeHTML(value) { return String(value || "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]); }
});
