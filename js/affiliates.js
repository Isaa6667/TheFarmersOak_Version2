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

    grid.innerHTML = affiliates.map(renderCard).join("");
    setUpReadMore();
  } catch (error) {
    grid.innerHTML = `<p class="note">${escapeHTML(error.message || "Affiliates unavailable")}</p>`;
  }

  function renderCard(item) {
    const links = getLinks(item);
    const { tagline, body } = splitDescription(item.description);
    const initial = escapeHTML((item.name || "?").trim().charAt(0).toUpperCase());

    return `
      <article class="aff-card">
        <div class="aff-band">
          ${item.banner_url ? `<img src="${escapeHTML(item.banner_url)}" alt="" loading="lazy">` : ""}
        </div>
        <div class="aff-main">
          <div class="aff-logo">
            ${item.image_url
              ? `<img src="${escapeHTML(item.image_url)}" alt="${escapeHTML(item.name)} logo" loading="lazy">`
              : `<span aria-hidden="true">${initial}</span>`}
          </div>
          <h3>${escapeHTML(item.name)}</h3>
          ${tagline ? `<p class="aff-tagline">${escapeHTML(tagline)}</p>` : ""}
          ${body ? `<div class="aff-desc is-clamped">${formatText(body)}</div>
          <button type="button" class="aff-more" hidden aria-expanded="false">Read more</button>` : ""}
        </div>
        ${links.length ? `<div class="aff-links">${links.map(link =>
          `<a href="${escapeHTML(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(link.label)}<span aria-hidden="true">&#8599;</span></a>`
        ).join("")}</div>` : ""}
      </article>`;
  }

  function getLinks(item) {
    let custom = [];
    try { custom = item.links_json ? JSON.parse(item.links_json) : []; } catch { custom = []; }
    if (custom.length) return custom.filter(link => link && link.url);
    return [
      [item.url, "Website"],
      [item.discord_url, "Discord"],
      [item.roblox_url, "Roblox"],
      [item.tiktok_url, "TikTok"]
    ].filter(([url]) => url).map(([url, label]) => ({ url, label }));
  }

  // Use a short first line as a tagline under the name; the rest is the description.
  function splitDescription(value) {
    const text = String(value || "").replace(/:[a-z0-9_+-]+:/gi, "").replace(/\r/g, "").trim();
    if (!text) return { tagline: "", body: "" };
    const lines = text.split("\n");
    const first = lines[0].trim();
    if (lines.length > 1 && first.length <= 70) {
      return { tagline: first, body: lines.slice(1).join("\n").trim() };
    }
    return { tagline: "", body: text };
  }

  function setUpReadMore() {
    grid.querySelectorAll(".aff-desc").forEach(desc => {
      const button = desc.nextElementSibling;
      if (desc.scrollHeight <= desc.clientHeight + 2) {
        desc.classList.remove("is-clamped");
        return;
      }
      button.hidden = false;
      button.addEventListener("click", () => {
        const open = !desc.classList.toggle("is-clamped");
        button.textContent = open ? "Show less" : "Read more";
        button.setAttribute("aria-expanded", String(open));
      });
    });
  }

  function formatText(value) {
    return "<p>" + escapeHTML(value).replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>") + "</p>";
  }

  function escapeHTML(value) {
    return String(value || "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }
});
