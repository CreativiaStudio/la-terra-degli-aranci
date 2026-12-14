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
  { href: "/admin", label: "Regia Appuntamenti", icon: "📋" },
];

const SETTINGS: NavItem[] = [
  { href: "/admin/preventivi", label: "Preventivi & Proposte", icon: "📝" },
  { href: "/admin/contratti", label: "Contratti & Opzioni", icon: "✍️" },
  { href: "/admin/openday", label: "Open Day Live", icon: "🌿" },
  { href: "/admin/presentazioni", label: "Presentazioni & QR", icon: "🎞️" },
  { href: "/admin/statistiche", label: "Statistiche", icon: "📊" },
  { href: "/admin/catalogo", label: "Listino servizi", icon: "⚙️" },
  { href: "/admin/articoli", label: "Blog", icon: "📰" },
  { href: "/admin/scatola-nera", label: "Scatola Nera", icon: "📟" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const [navigatingHref, setNavigatingHref] = useState<string | null>(null);

  useEffect(() => {
    setNavigatingHref(null);
  }, [pathname]);

  useEffect(() => {
    if (!navigatingHref) return;
    const timer = setTimeout(() => setNavigatingHref(null), 15_000);
    return () => clearTimeout(timer);
  }, [navigatingHref]);

  const pendingNavItem = navigatingHref
    ? [...PILLARS, ...SETTINGS].find((item) => item.href === navigatingHref) || null
    : null;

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
          if (pathname !== item.href) {
            setNavigatingHref(item.href);
          }
        }}
        title={collapsed ? item.label : undefined}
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
        {!collapsed && (
          <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>
            {item.label}
          </span>
        )}
        {!collapsed && pending && (
          <span style={{ fontSize: "0.72rem", opacity: 0.9, flexShrink: 0 }}>⏳</span>
        )}
      </Link>
    );
  };

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "#fcfbfa" }}>
      {/* Sidebar Enterprise Navigation */}
      <aside
        style={{
          width: collapsed ? "80px" : "270px",
          background: "#1e1b18",
          color: "#fcfbfa",
          transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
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
            padding: "1.8rem 1.5rem",
            borderBottom: "1px solid #332f2b",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          {!collapsed && (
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
            title={collapsed ? "Espandi Menu" : "Riduci Menu"}
          >
            {collapsed ? "➡️" : "⬅️"}
          </button>
        </div>

        {/* Ricerca rapida */}
        {!collapsed && (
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

          {!collapsed && (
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
            {!collapsed && (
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
            {collapsed ? "⏻" : "Esci ⏻"}
          </button>
        </div>
      </aside>

      {/* Main Page Area — padding-bottom per non coprire contenuti col DemoRoleSwitcher */}
      <main
        style={{
          flex: 1,
          padding: "2rem 3rem",
          paddingBottom: "5rem",
          overflowY: "auto",
          minWidth: 0,
        }}
      >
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
