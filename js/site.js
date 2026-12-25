/*
 * Public website features. Each part only runs on pages that have its element:
 *   #live-now        home: how busy the pub is right now, and the Play button
 *   #next-event      home: the next event from the Google Calendar, with a countdown
 *   #gallery-strip   home: a few gallery photos        #gallery-grid  gallery.html: every photo
 *   #review-strip    home: a few guest reviews         #review-list   reviews.html: every review
 *   #review-form     reviews.html: leave a review      #spotlight     team.html: staff member of the month
 */
(() => {
  "use strict";

  const PLACE_ID = "122905746336727";
  const CALENDAR_ID = "614fc96c85713b4855a725b9aebf58152407ac9ee06ecec59893019663c85080@group.calendar.google.com";
  const CALENDAR_KEY = "AIzaSyDe0mWnERL2TyCPAl7Xs2gbo-rezTsfRQg";
  // Shown until staff add photos of their own in the portal.
  const HOUSE_PHOTOS = [
    { url: "/images/pub-dining.jpg", caption: "The dining room", width: 650, height: 372 },
    { url: "/images/pub-fireside.jpg", caption: "Booths by the fire", width: 560, height: 430 },
    { url: "/images/pub-table.jpg", caption: "An oak table for two", width: 860, height: 510 },
    { url: "/images/pub-lounge.jpg", caption: "The lounge", width: 405, height: 300 }
  ];

  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const getJson = async url => {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || "Unavailable");
    return data;
  };
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const stars = rating => `<span class="stars" role="img" aria-label="${rating} out of 5 stars">${"★".repeat(rating)}<span>${"★".repeat(5 - rating)}</span></span>`;

  /* ---------- In the pub now ---------- */
  async function liveNow(box) {
    const play = box.querySelector("[data-play]");
    const line = box.querySelector("[data-live]");
    const update = async () => {
      try {
        const data = await getJson("/api/live");
        play.href = `https://www.roblox.com/games/${encodeURIComponent(data.placeId || PLACE_ID)}`;
        const parts = [`<strong>${plural(data.players, "guest")}</strong> in the pub right now`];
        if (data.onDuty) parts.push(`${plural(data.onDuty, "member")} of staff on duty`);
        else if (data.staff) parts.push(`${plural(data.staff, "member")} of staff about`);
        line.innerHTML = `<span class="live-dot" aria-hidden="true"></span>${parts.join(" · ")}`;
        line.hidden = false;
      } catch {
        line.hidden = true;
      }
    };
    await update();
    setInterval(() => { if (!document.hidden) update(); }, 60000);
  }

  /* ---------- Next event ---------- */
  function countdown(start) {
    const now = new Date();
    const ukDay = date => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(date);
    const days = Math.round((Date.parse(ukDay(start)) - Date.parse(ukDay(now))) / 86400000);
    if (start <= now) return "On now";
    if (days === 0) {
      const hours = Math.round((start - now) / 3600000);
      return hours < 1 ? "Starting soon" : `Today, in ${plural(hours, "hour")}`;
    }
    if (days === 1) return "Tomorrow";
    return `In ${days} days`;
  }

  async function nextEvent(section) {
    try {
      const query = new URLSearchParams({ key: CALENDAR_KEY, timeMin: new Date().toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "1" });
      const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CALENDAR_ID)}/events?${query}`);
      const event = (await response.json()).items?.[0];
      if (!event) return;
      const allDay = Boolean(event.start.date);
      const start = new Date(event.start.dateTime || `${event.start.date}T12:00:00`);
      const when = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long",
        ...(allDay ? {} : { hour: "2-digit", minute: "2-digit" }) }).format(start);
      section.querySelector("[data-event]").innerHTML = `<p class="event-when"><span class="event-count">${esc(countdown(start))}</span>${esc(when)}</p>
        <h3>${esc(event.summary || "Upcoming event")}</h3>
        ${event.location ? `<p class="event-where">${esc(event.location)}</p>` : ""}`;
      section.hidden = false;
    } catch { /* no calendar: the section stays hidden */ }
  }

  /* ---------- Gallery ---------- */
  async function photos() {
    try {
      const data = await getJson("/api/gallery");
      return data.photos.length ? data.photos : HOUSE_PHOTOS;
    } catch { return HOUSE_PHOTOS; }
  }

  const photoTile = (photo, index) => `<button type="button" class="gallery-tile" data-photo="${index}">
      <img src="${esc(photo.url)}" alt="${esc(photo.caption || "Photo of The Farmers Oak")}" loading="lazy" ${photo.width ? `width="${photo.width}" height="${photo.height}"` : ""}>
      ${photo.caption ? `<span>${esc(photo.caption)}</span>` : ""}
    </button>`;

  function lightbox(list) {
    const dialog = document.createElement("dialog");
    dialog.className = "lightbox";
    dialog.innerHTML = `<button type="button" class="lightbox-close" aria-label="Close">&times;</button>
      <button type="button" class="lightbox-step" data-step="-1" aria-label="Previous photo">&#8249;</button>
      <figure><img alt=""><figcaption></figcaption></figure>
      <button type="button" class="lightbox-step" data-step="1" aria-label="Next photo">&#8250;</button>`;
    document.body.append(dialog);
    let at = 0;
    const show = index => {
      at = (index + list.length) % list.length;
      const photo = list[at];
      dialog.querySelector("img").src = photo.url;
      dialog.querySelector("img").alt = photo.caption || "Photo of The Farmers Oak";
      dialog.querySelector("figcaption").textContent = `${photo.caption || ""}${list.length > 1 ? `${photo.caption ? " · " : ""}${at + 1} of ${list.length}` : ""}`;
    };
    dialog.addEventListener("click", event => {
      const step = event.target.closest("[data-step]");
      if (step) show(at + Number(step.dataset.step));
      else if (event.target === dialog || event.target.closest(".lightbox-close")) dialog.close();
    });
    dialog.addEventListener("keydown", event => {
      if (event.key === "ArrowRight") show(at + 1);
      if (event.key === "ArrowLeft") show(at - 1);
    });
    dialog.querySelectorAll("[data-step]").forEach(button => { button.hidden = list.length < 2; });
    return index => { show(index); dialog.showModal(); };
  }

  async function gallery(target, limit) {
    const list = (await photos()).slice(0, limit || undefined);
    target.innerHTML = list.map(photoTile).join("");
    const open = lightbox(list);
    target.addEventListener("click", event => {
      const tile = event.target.closest("[data-photo]");
      if (tile) open(Number(tile.dataset.photo));
    });
  }

  /* ---------- Reviews ---------- */
  const reviewCard = review => `<article class="review">
      ${stars(review.rating)}
      <p>${esc(review.body).replace(/\n/g, "<br>")}</p>
      <footer><strong>${esc(review.name)}</strong>${review.roblox_username ? ` <span>@${esc(review.roblox_username)}</span>` : ""}
        <time datetime="${esc(review.created_at)}">${esc(new Date(review.created_at).toLocaleDateString("en-GB", { month: "long", year: "numeric" }))}</time></footer>
    </article>`;

  async function reviews(target, { limit = 0, summary } = {}) {
    try {
      const data = await getJson("/api/reviews");
      if (summary && data.count) summary.innerHTML = `${stars(Math.round(data.average))} <strong>${data.average.toFixed(1)}</strong> from ${plural(data.count, "review")}`;
      const list = limit ? data.reviews.slice(0, limit) : data.reviews;
      target.innerHTML = list.length ? list.map(reviewCard).join("")
        : '<p class="note">No reviews yet. Be the first to tell us about your visit!</p>';
    } catch {
      target.innerHTML = '<p class="note">Reviews could not be loaded right now.</p>';
    }
  }

  function reviewForm(form) {
    const status = form.querySelector("[role=status]");
    const button = form.querySelector("button[type=submit]");
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const data = Object.fromEntries(new FormData(form));
      button.disabled = true;
      status.textContent = "Sending…";
      try {
        const response = await fetch("/api/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.error || "Your review could not be sent. Please try again later.");
        form.reset();
        status.textContent = "Thank you! Your review will appear once our team has read it.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }

  /* ---------- Staff member of the month ---------- */
  async function spotlight(section) {
    try {
      const { spotlight: person } = await getJson("/api/spotlight");
      if (!person) return;
      const month = new Date(`${person.month}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
      section.innerHTML = `<div class="spotlight-card">
          <img src="${esc(person.avatarUrl)}" alt="${esc(person.name)}'s Roblox avatar" width="160" height="160">
          <div>
            <p class="spotlight-label">Staff member of the month · ${esc(month)}</p>
            <h2>${esc(person.name)}</h2>
            ${person.role ? `<p class="spotlight-role">${esc(person.role)}</p>` : ""}
            ${person.reason ? `<p>${esc(person.reason).replace(/\n/g, "<br>")}</p>` : ""}
          </div>
        </div>`;
      section.hidden = false;
    } catch { /* stays hidden */ }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const element = id => document.getElementById(id);
    if (element("live-now")) liveNow(element("live-now"));
    if (element("next-event")) nextEvent(element("next-event"));
    if (element("gallery-strip")) gallery(element("gallery-strip"), 4);
    if (element("gallery-grid")) gallery(element("gallery-grid"));
    if (element("review-strip")) reviews(element("review-strip"), { limit: 3, summary: element("review-summary") });
    if (element("review-list")) reviews(element("review-list"), { summary: element("review-summary") });
    if (element("review-form")) reviewForm(element("review-form"));
    if (element("spotlight")) spotlight(element("spotlight"));
  });
})();
