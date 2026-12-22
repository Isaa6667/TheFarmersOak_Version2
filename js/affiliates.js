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

    grid.innerHTML = affiliates.map(item => `
      <article>
        ${item.image_url ? `<img src="${escapeHTML(item.image_url)}" alt="${escapeHTML(item.name)} logo" loading="lazy">` : ""}
        <div class="body">
          <h3>${escapeHTML(item.name)}</h3>
          ${item.description ? `<p>${escapeHTML(item.description)}</p>` : ""}
          <a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">Visit website</a>
        </div>
      </article>
    `).join("");
  } catch (error) {
    grid.innerHTML = `<p class="note">${escapeHTML(error.message || "Affiliates unavailable")}</p>`;
  }

  function escapeHTML(value) {
    return String(value || "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }
});
