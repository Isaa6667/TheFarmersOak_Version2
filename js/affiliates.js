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
      let customLinks = [];
      try { customLinks = item.links_json ? JSON.parse(item.links_json) : []; } catch { customLinks = []; }
      const links = customLinks.length ? customLinks : [
        [item.url, "Website"],
        [item.discord_url, "Discord"],
        [item.roblox_url, "Roblox"],
        [item.tiktok_url, "TikTok"]
      ].filter(([url]) => url).map(([url, label]) => ({ url, label }));
      return `
        <article class="affiliate-card">
          ${item.banner_url ? `<img class="affiliate-banner" src="${escapeHTML(item.banner_url)}" alt="" loading="lazy">` : ""}
          <div class="body affiliate-body">
            <div class="affiliate-heading">
              ${item.image_url ? `<img class="affiliate-logo" src="${escapeHTML(item.image_url)}" alt="${escapeHTML(item.name)} logo" loading="lazy">` : ""}
              <h3>${escapeHTML(item.name)}</h3>
            </div>
            ${item.description ? `<div class="affiliate-description is-clamped">${formatText(item.description)}</div><button type="button" class="affiliate-more" hidden aria-expanded="false">Read more</button>` : ""}
            ${links.length ? `<div class="affiliate-links">${links.map(link => `<a href="${escapeHTML(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(link.label)}</a>`).join("")}</div>` : ""}
          </div>
        </article>
      `;
    }).join("");

    grid.querySelectorAll(".affiliate-description").forEach(desc => {
      const button = desc.nextElementSibling;
      if (desc.scrollHeight <= desc.clientHeight + 2) { desc.classList.remove("is-clamped"); return; }
      button.hidden = false;
      button.addEventListener("click", () => {
        const open = desc.classList.toggle("is-clamped") === false;
        button.textContent = open ? "Show less" : "Read more";
        button.setAttribute("aria-expanded", String(open));
      });
    });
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
