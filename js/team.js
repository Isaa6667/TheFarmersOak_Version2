document.addEventListener("DOMContentLoaded", async () => {
  const team = document.getElementById("team-grid");
  const status = document.getElementById("team-status");
  if (!team) return;

  try {
    const response = await fetch("/api/team", { headers: { Accept: "application/json" } });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "Team unavailable");

    const members = data.members || [];
    if (!members.length) {
      status.textContent = data.configured === false
        ? "Live team sync needs staff user IDs in TEAM_USER_IDS or the staff database."
        : "No staff members are listed at rank 180 or above.";
      return;
    }

    team.innerHTML = members.map(member => `
      <article class="member">
        <a href="https://www.roblox.com/users/${encodeURIComponent(member.userId)}/profile" target="_blank" rel="noopener noreferrer">
          <img src="${escapeHTML(member.avatarUrl)}" alt="${escapeHTML(member.displayName)}'s Roblox avatar" width="300" height="300" loading="lazy">
        </a>
        <div class="mbody">
          <h3>${escapeHTML(member.displayName)}</h3>
          <p>${escapeHTML(member.role)}</p>
          ${member.username && member.username !== member.displayName ? `<p class="team-username">@${escapeHTML(member.username)}</p>` : ""}
        </div>
      </article>
    `).join("");

    status.textContent = `${members.length} staff members synced from Roblox rank 180+.`;
  } catch {
    status.textContent = "Showing the saved team while the live Roblox roster is unavailable.";
  }

  function escapeHTML(value) {
    return String(value || "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }
});
