(() => {
  "use strict";

  /**
   * Release Download Configuration
   * Set `available: true` and provide the official installer URL once published.
   */
  const INSTALLER_CONFIG = {
    available: true,
    releaseUrl: "https://github.com/arrhaamcoder06/LAPTOPLAB/releases/download/v1.0.0/LaptopLab-Setup.exe",
    filename: "LaptopLab-Setup.exe",
    statusLabel: "v1.0.0 Available",
  };

  function initDownloadState() {
    const heroCta = document.getElementById("hero-download-cta");
    const statusText = document.getElementById("release-status-text");
    const disabledBtn = document.getElementById("official-download-btn");
    const realLink = document.getElementById("official-download-link");
    const noteEl = document.getElementById("download-note");

    if (INSTALLER_CONFIG.available && INSTALLER_CONFIG.releaseUrl) {
      if (statusText) statusText.textContent = "Available";
      if (disabledBtn) disabledBtn.hidden = true;
      if (realLink) {
        realLink.hidden = false;
        realLink.href = INSTALLER_CONFIG.releaseUrl;
        realLink.setAttribute("download", INSTALLER_CONFIG.filename);
      }
      if (noteEl) {
        noteEl.textContent = `Ready to download ${INSTALLER_CONFIG.filename} for Windows x64.`;
      }
      if (heroCta) {
        heroCta.href = INSTALLER_CONFIG.releaseUrl;
        heroCta.setAttribute("download", INSTALLER_CONFIG.filename);
        const pill = heroCta.querySelector(".cta-pill");
        if (pill) pill.textContent = "Windows x64";
      }
      return;
    }

    if (statusText) statusText.textContent = INSTALLER_CONFIG.statusLabel;
    if (disabledBtn) {
      disabledBtn.hidden = false;
      disabledBtn.disabled = true;
      disabledBtn.setAttribute("aria-disabled", "true");
    }
    if (realLink) realLink.hidden = true;
  }

  function initMobileNav() {
    const toggle = document.getElementById("nav-toggle");
    const nav = document.getElementById("primary-nav");
    const header = document.querySelector(".site-header");
    if (!toggle || !nav) return;

    const closeNav = () => {
      nav.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    };

    toggle.addEventListener("click", () => {
      const nextOpen = !nav.classList.contains("open");
      nav.classList.toggle("open", nextOpen);
      toggle.setAttribute("aria-expanded", String(nextOpen));
    });

    nav.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", closeNav);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeNav();
    });

    const onScroll = () => {
      if (!header) return;
      header.classList.toggle("scrolled", window.scrollY > 18);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function initShowcaseTabs() {
    const tabs = Array.from(document.querySelectorAll(".showcase-tab"));
    const panels = Array.from(document.querySelectorAll(".showcase-panel"));
    if (tabs.length === 0 || panels.length === 0) return;

    const activateTab = (tab) => {
      const targetId = tab.dataset.panel;
      tabs.forEach((btn) => {
        const isActive = btn === tab;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", String(isActive));
      });

      panels.forEach((panel) => {
        const show = panel.id === targetId;
        panel.classList.toggle("active", show);
        panel.hidden = !show;
      });
    };

    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activateTab(tab));
      tab.addEventListener("keydown", (event) => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          const next = tabs[(index + 1) % tabs.length];
          next.focus();
          activateTab(next);
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          const prev = tabs[(index - 1 + tabs.length) % tabs.length];
          prev.focus();
          activateTab(prev);
        }
      });
    });
  }

  function initScrollReveal() {
    const elements = Array.from(document.querySelectorAll(".reveal"));
    if (elements.length === 0) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || typeof IntersectionObserver === "undefined") {
      elements.forEach((el) => el.classList.add("in-view"));
      return;
    }

    document.body.classList.add("js-ready");

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -30px 0px" }
    );

    elements.forEach((el) => observer.observe(el));
  }

  function initActiveNavHighlight() {
    const navLinks = Array.from(document.querySelectorAll(".primary-nav .nav-link"));
    const sectionIds = ["features", "about", "download"];
    const sections = sectionIds
      .map((id) => document.getElementById(id))
      .filter(Boolean);

    if (navLinks.length === 0 || sections.length === 0 || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const id = entry.target.id;
          navLinks.forEach((link) => {
            const matches = link.getAttribute("href") === `#${id}` && !link.classList.contains("nav-link-cta");
            link.classList.toggle("active", matches);
          });
        });
      },
      { threshold: 0.45 }
    );

    sections.forEach((section) => observer.observe(section));
  }

  document.addEventListener("DOMContentLoaded", () => {
    initDownloadState();
    initMobileNav();
    initShowcaseTabs();
    initScrollReveal();
    initActiveNavHighlight();
  });
})();
