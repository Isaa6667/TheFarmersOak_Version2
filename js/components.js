document.addEventListener("DOMContentLoaded", async () => {
  const headerSlot = document.getElementById("site-header");
  const footerSlot = document.getElementById("site-footer");

  try {
    const [headerResponse, footerResponse] = await Promise.all([
      fetch("/components/header.html", { cache: "no-cache" }),
      fetch("/components/footer.html", { cache: "no-cache" })
    ]);

    if (!headerResponse.ok || !footerResponse.ok) {
      throw new Error("Failed to load website components.");
    }

    const [headerHTML, footerHTML] = await Promise.all([
      headerResponse.text(),
      footerResponse.text()
    ]);

    if (headerSlot) {
      headerSlot.innerHTML = headerHTML;
      showSeasonalMessage(headerSlot);
    }

    if (footerSlot) {
      footerSlot.innerHTML = footerHTML;
    }

    // Highlight the current page. Works for both "/menu.html" and "/menu".
    let currentPage = location.pathname.split("/").pop() || "index.html";
    if (!currentPage.includes(".")) currentPage += ".html";

    document.querySelectorAll("#nav a[data-page]").forEach(link => {
      if (link.dataset.page === currentPage) {
        link.setAttribute("aria-current", "page");
      }
    });

    // Mobile menu: open/close, close on link tap, Escape or tapping outside.
    const burger = document.querySelector(".burger");
    const nav = document.getElementById("nav");

    if (burger && nav) {
      const setNav = open => {
        nav.classList.toggle("open", open);
        burger.setAttribute("aria-expanded", String(open));
        burger.textContent = open ? "Close" : "Menu";
      };

      burger.addEventListener("click", () => {
        setNav(!nav.classList.contains("open"));
      });

      nav.addEventListener("click", event => {
        if (event.target.closest("a")) setNav(false);
      });

      document.addEventListener("keydown", event => {
        if (event.key === "Escape" && nav.classList.contains("open")) {
          setNav(false);
          burger.focus();
        }
      });

      document.addEventListener("click", event => {
        if (nav.classList.contains("open") &&
            !nav.contains(event.target) && !burger.contains(event.target)) {
          setNav(false);
        }
      });

      // Reset the menu if the screen is rotated or resized to desktop width.
      window.matchMedia("(min-width: 901px)").addEventListener("change", e => {
        if (e.matches) setNav(false);
      });
    }

    const year = document.getElementById("yr");

    if (year) {
      year.textContent = new Date().getFullYear();
    }

  } catch (error) {
    console.error("Website components could not load:", error);
  }
});

/* Seasonal message above the top bar, in UK time: Christmas from 1 to 26 December, then New Year
   from 27 December to 2 January. It switches itself off afterwards, and stays closed for the rest of
   that season once a visitor closes it. */
const SEASONAL_MESSAGES = [
  { id: "christmas", from: "12-01", to: "12-26", title: "Merry Christmas from everyone at The Farmers Oak!",
    text: "Thank you for spending the season with us. We hope to see you by the fire soon." },
  { id: "new-year", from: "12-27", to: "01-02", title: "Happy New Year from everyone at The Farmers Oak!",
    text: "Thank you for a brilliant year. Here's to plenty more evenings together." }
];

function showSeasonalMessage(slot) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
  const year = Number(today.slice(0, 4));
  const monthDay = today.slice(5);
  const message = SEASONAL_MESSAGES.find(item => item.from <= item.to
    ? monthDay >= item.from && monthDay <= item.to
    : monthDay >= item.from || monthDay <= item.to);
  if (!message) return;
  // A season that runs into January belongs to the year it started in.
  const season = message.from > message.to && monthDay <= message.to ? year - 1 : year;
  const key = `tfo-${message.id}-${season}`;
  try { if (localStorage.getItem(key)) return; } catch { /* storage blocked: show it anyway */ }

  const banner = document.createElement("div");
  banner.className = "season-banner";
  banner.setAttribute("role", "note");
  banner.innerHTML = `<div class="wrap">
      <p><strong>${message.title}</strong> <span>${message.text}</span></p>
      <button type="button" aria-label="Close this message">&times;</button>
    </div>`;
  banner.querySelector("button").addEventListener("click", () => {
    banner.remove();
    try { localStorage.setItem(key, "closed"); } catch { /* fine: it just shows again next visit */ }
  });
  slot.prepend(banner);
}

