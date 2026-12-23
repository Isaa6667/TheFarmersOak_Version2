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
