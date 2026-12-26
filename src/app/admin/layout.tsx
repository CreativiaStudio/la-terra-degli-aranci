"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import AdminNotificationCenter from "@/components/AdminNotificationCenter";
import DemoRoleSwitcher from "@/components/DemoRoleSwitcher";

interface NavItem {
  href: string;
  label: string;
  icon: string;
}

/**
 * Information Architecture a 5 Pilastri.
 * Le voci operative principali sono separate dalle impostazioni di piattaforma.
 */
const PILLARS: NavItem[] = [
  { href: "/admin/clienti", label: "Clienti & Eventi (CRM)", icon: "👥" },
  { href: "/admin/calendario", label: "Disponibilità & Calendario", icon: "📅" },
  { href: "/admin/cassa", label: "Cassa & Scadenziario", icon: "💶" },
  { href: "/admin/campagne", label: "Campagne Email", icon: "📨" },
];

const SETTINGS: NavItem[] = [
  { href: "/admin/preventivi", label: "Preventivi & Proposte", icon: "📝" },
  { href: "/admin/contratti", label: "Contratti & Opzioni", icon: "✍️" },
  { href: "/admin/demo-percorso", label: "Demo Percorsi (A·B·C)", icon: "🎭" },
  // Open Day integrato in Clienti & Eventi (CRM)
  { href: "/admin/presentazioni", label: "Presentazioni & QR", icon: "🎞️" },
  { href: "/admin/statistiche", label: "Statistiche", icon: "📊" },
  { href: "/admin/catalogo", label: "Listino servizi", icon: "⚙️" },
  { href: "/admin/articoli", label: "Blog", icon: "📰" },
  { href: "/admin/scatola-nera", label: "Scatola Nera", icon: "📟" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [navigatingHref, setNavigatingHref] = useState<string | null>(null);

  useEffect(() => {
    setNavigatingHref(null);
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  const isSidebarCompact = collapsed && !mobileMenuOpen;

  useEffect(() => {
    if (!navigatingHref) return;
    const timer = setTimeout(() => setNavigatingHref(null), 15_000);
    return () => clearTimeout(timer);
  }, [navigatingHref]);

  const pendingNavItem = navigatingHref
    ? [...PILLARS, ...SETTINGS].find((item) => item.href === navigatingHref) || null
    : null;

  const currentNavItem = [...PILLARS, ...SETTINGS].find((item) =>
    pathname === item.href || (item.href !== "/admin" && pathname.startsWith(item.href))
  );

  const isActive = (item: NavItem) =>
    pathname === item.href || (item.href !== "/admin" && pathname.startsWith(item.href));

  const renderItem = (item: NavItem) => {
    const pending = navigatingHref === item.href;
    const active = isActive(item) || pending;
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch={false}
        onClick={() => {
          setMobileMenuOpen(false);
          if (pathname !== item.href) {
            setNavigatingHref(item.href);
          }
        }}
        title={isSidebarCompact ? item.label : undefined}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.75rem",
          padding: "0.42rem 0.75rem",
          borderRadius: "8px",
          textDecoration: "none",
          fontWeight: active ? "700" : "500",
          fontSize: "0.88rem",
          color: active ? "#ffffff" : "#b0aba5",
          background: active ? "linear-gradient(90deg, #e58c2c 0%, #d47b1e 100%)" : "transparent",
          boxShadow: active ? "0 2px 8px rgba(229,140,44,0.3)" : "none",
          transition: "all 0.15s ease",
          whiteSpace: "nowrap",
          overflow: "hidden",
        }}
      >
        <span style={{ fontSize: "1.15rem", flexShrink: 0 }}>{item.icon}</span>
        {!isSidebarCompact && (
          <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>
            {item.label}
          </span>
        )}
        {!isSidebarCompact && pending && (
          <span style={{ fontSize: "0.72rem", opacity: 0.9, flexShrink: 0 }}>⏳</span>
        )}
      </Link>
    );
  };

  return (
    <div className="tda-admin-shell">
      {/* Topbar visibile solo su Tablet e Mobile (<1024px) */}
      <header className="tda-admin-topbar">
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-label={mobileMenuOpen ? "Chiudi menu navigazione" : "Apri menu navigazione"}
          aria-expanded={mobileMenuOpen}
          style={{
            width: "40px",
            height: "40px",
            borderRadius: "10px",
            border: "1px solid #3a352f",
            background: "#2a2520",
            color: "#ffffff",
            fontSize: "1.25rem",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          ☰
        </button>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: "0.62rem", letterSpacing: "1.4px", textTransform: "uppercase", color: "#e58c2c", fontWeight: 800 }}>
            La Terra degli Aranci
          </div>
          <div style={{ fontSize: "0.9rem", fontWeight: 700, color: "#ffffff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {currentNavItem ? `${currentNavItem.icon} ${currentNavItem.label}` : "Gestionale TDA"}
          </div>
        </div>
      </header>

      {mobileMenuOpen && (
        <div
          className="tda-admin-backdrop"
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Enterprise Navigation */}
      <aside
        className={`tda-admin-sidebar${mobileMenuOpen ? " is-open" : ""}`}
        style={{
          width: isSidebarCompact ? "80px" : "270px",
          background: "#1e1b18",
          color: "#fcfbfa",
          display: "flex",
          flexDirection: "column",
          position: "sticky",
          top: 0,
          height: "100vh",
          zIndex: 100,
          boxShadow: "4px 0 20px rgba(0,0,0,0.15)",
        }}
      >
        {/* Header Sidebar Logo */}
        <div
          style={{
            padding: "1.5rem 1.25rem",
            borderBottom: "1px solid #332f2b",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.5rem",
          }}
        >
          {!isSidebarCompact && (
            <div>
              <span
                style={{
                  fontSize: "0.75rem",
                  textTransform: "uppercase",
                  letterSpacing: "2px",
                  color: "#e58c2c",
                  fontWeight: "bold",
                  display: "block",
                }}
              >
                SUITE ENTERPRISE
              </span>
              <h2 style={{ margin: "0.2rem 0 0 0", fontFamily: "serif", fontSize: "1.25rem", color: "#ffffff" }}>
                La Terra degli Aranci
              </h2>
            </div>
          )}
          <button
            type="button"
            className="tda-admin-desktop-collapse"
            onClick={() => setCollapsed(!collapsed)}
            style={{
              background: "transparent",
              border: "none",
              color: "#aaa",
              fontSize: "1.2rem",
              cursor: "pointer",
              padding: "0.4rem",
              borderRadius: "6px",
            }}
            title={isSidebarCompact ? "Espandi Menu" : "Riduci Menu"}
          >
            {isSidebarCompact ? "➡️" : "⬅️"}
          </button>
          <button
            type="button"
            className="tda-admin-mobile-close"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Chiudi menu"
            style={{
              background: "#2f2a25",
              border: "1px solid #44403c",
              color: "#ffffff",
              fontSize: "1rem",
              fontWeight: 700,
              cursor: "pointer",
              padding: "0.35rem 0.6rem",
              borderRadius: "8px",
            }}
          >
            ✕
          </button>
        </div>

        {/* Ricerca rapida */}
        {!isSidebarCompact && (
          <div style={{ padding: "1rem 1.2rem 0" }}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cerca sposi, data, evento..."
              aria-label="Ricerca rapida"
              style={{
                width: "100%",
                padding: "0.65rem 0.9rem",
                borderRadius: "10px",
                border: "1px solid #3a352f",
                background: "#26221e",
                color: "#fcfbfa",
                fontSize: "0.85rem",
                outline: "none",
              }}
            />
          </div>
        )}

        {/* Navigation Items */}
        <nav
          style={{
            padding: "0.6rem 0.6rem",
            flex: 1,
            display: "flex",
            flexDirection: "column",
            gap: "0.2rem",
            overflowY: "auto",
          }}
        >
          {PILLARS.map(renderItem)}

          {!isSidebarCompact && (
            <div
              style={{
                margin: "0.45rem 0 0.2rem",
                paddingTop: "0.45rem",
                borderTop: "1px solid #332f2b",
              }}
            >
              <span
                style={{
                  fontSize: "0.65rem",
                  textTransform: "uppercase",
                  letterSpacing: "1.5px",
                  color: "#6f6a64",
                  fontWeight: 700,
                  padding: "0 0.75rem",
                  display: "block",
                }}
              >
                Impostazioni
              </span>
            </div>
          )}

          {SETTINGS.map(renderItem)}
        </nav>

        {/* Footer Sidebar Admin User Profile */}
        <div
          style={{
            padding: "1.2rem 1.5rem",
            borderTop: "1px solid #332f2b",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.8rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", overflow: "hidden" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "50%",
                background: "#e58c2c",
                color: "white",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: "bold",
                flexShrink: 0,
              }}
            >
              RS
            </div>
            {!isSidebarCompact && (
              <div style={{ overflow: "hidden" }}>
                <div style={{ fontWeight: "bold", fontSize: "0.9rem", color: "#fff", whiteSpace: "nowrap" }}>
                  Roberto Sola
                </div>
                <small style={{ color: "#888", display: "block" }}>Amministratore TDA</small>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={async () => {
              try {
                await fetch("/api/auth/logout", { method: "POST" });
              } catch {}
              window.location.href = "/login";
            }}
            title="Disconnetti"
            style={{
              background: "transparent",
              border: "1px solid #44403c",
              color: "#aaa",
              padding: "0.4rem 0.6rem",
              borderRadius: "6px",
              cursor: "pointer",
              fontSize: "0.8rem",
            }}
          >
            {isSidebarCompact ? "⏻" : "Esci ⏻"}
          </button>
        </div>
      </aside>

      {/* Main Page Area — padding gestito responsive via .tda-admin-main */}
      <main className="tda-admin-main">
        <AdminNotificationCenter />
        {pendingNavItem && (
          <div
            role="status"
            aria-live="polite"
            style={{
              position: "sticky",
              top: "0.75rem",
              zIndex: 90,
              marginBottom: "1rem",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
              padding: "0.75rem 1.1rem",
              borderRadius: "12px",
              background: "linear-gradient(90deg, #1e1b18 0%, #2f2822 100%)",
              color: "#ffffff",
              boxShadow: "0 10px 28px rgba(30,27,24,0.18)",
              border: "1px solid rgba(229,140,44,0.45)",
              fontSize: "0.88rem",
              fontWeight: 600,
            }}
          >
            <span>
              ⏳ Apertura <strong style={{ color: "#f6b25e" }}>{pendingNavItem.icon} {pendingNavItem.label}</strong> in corso...
            </span>
            <span style={{ fontSize: "0.76rem", color: "#d6cec4", fontWeight: 500 }}>
              Caricamento schermata...
            </span>
          </div>
        )}
        <div
          style={{
            opacity: pendingNavItem ? 0.55 : 1,
            transition: "opacity 0.15s ease",
            pointerEvents: pendingNavItem ? "none" : "auto",
          }}
        >
          {children}
        </div>
        <DemoRoleSwitcher />
      </main>
    </div>
  );
}
