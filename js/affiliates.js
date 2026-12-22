document.addEventListener("DOMContentLoaded", async () => {
  const grid = document.getElementById("affiliate-grid");
  if (!grid) return;

  try {
    const response = await fetch("/api/affiliates", { headers: { Accept: "application/json" } });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "Affiliates unavailable");

    const affiliates = data.affiliates || [];
    if (!affiliates.length) {
      grid.innerHTML = '<p class="note">No affiliates are listed right now.</p>';
      return;
    }

    grid.innerHTML = affiliates.map(item => {
      const links = [
        [item.url, "Website"],
        [item.discord_url, "Discord"],
        [item.roblox_url, "Roblox"],
        [item.tiktok_url, "TikTok"]
      ].filter(([url]) => url);
      return `
        <article class="affiliate-card">
          ${item.banner_url ? `<img class="affiliate-banner" src="${escapeHTML(item.banner_url)}" alt="" loading="lazy">` : ""}
          <div class="body affiliate-body">
            <div class="affiliate-heading">
              ${item.image_url ? `<img class="affiliate-logo" src="${escapeHTML(item.image_url)}" alt="${escapeHTML(item.name)} logo" loading="lazy">` : ""}
              <h3>${escapeHTML(item.name)}</h3>
            </div>
            ${item.description ? `<div class="affiliate-description">${formatText(item.description)}</div>` : ""}
            ${links.length ? `<div class="affiliate-links">${links.map(([url, label]) => `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`).join("")}</div>` : ""}
          </div>
        </article>
      `;
    }).join("");
  } catch (error) {
    grid.innerHTML = `<p class="note">${escapeHTML(error.message || "Affiliates unavailable")}</p>`;
  }

  function formatText(value) {
    return escapeHTML(value).replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>").replace(/^/, "<p>").replace(/$/, "</p>");
  }

  function escapeHTML(value) {
    return String(value || "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }
});
