"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";

export default function PlannerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignora errore
    }
    router.push("/login");
    router.refresh();
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#f8f7f5",
        color: "#2c2a27",
        fontFamily: "'Outfit', sans-serif",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Top Header Planner (fluido su desktop, tablet e mobile) */}
      <header className="tda-planner-header">
        <div style={{ display: "flex", alignItems: "center", gap: "0.95rem", minWidth: 0 }}>
          <img
            src="/tda-simbolo.png"
            alt="La Terra degli Aranci"
            style={{ height: "42px", width: "auto", objectFit: "contain", flexShrink: 0 }}
          />
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: "0.68rem",
                textTransform: "uppercase",
                letterSpacing: "1.8px",
                color: "#7c3aed",
                fontWeight: 800,
              }}
            >
              Regia Eventi &amp; Dossier 360°
            </div>
            <h1
              style={{
                fontSize: "1.18rem",
                margin: 0,
                color: "#1e1b18",
                fontFamily: "Georgia, 'Playfair Display', serif",
                fontWeight: 600,
                lineHeight: 1.2,
              }}
            >
              Wedding &amp; Event Planner TDA
            </h1>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
          <div
            className="tda-planner-hide-sm"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.4rem",
              background: "#f3e8ff",
              border: "1px solid #d8b4fe",
              color: "#6b21a8",
              padding: "0.38rem 0.8rem",
              borderRadius: "999px",
              fontSize: "0.78rem",
              fontWeight: 700,
              whiteSpace: "nowrap",
            }}
          >
            <span>🛡️</span>
            <span>Vista Operativa · Zero Prezzi</span>
          </div>

          <div
            className="tda-planner-hide-sm"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              background: "#f5f2eb",
              border: "1px solid #e7e2d9",
              padding: "0.35rem 0.8rem",
              borderRadius: "999px",
              fontSize: "0.78rem",
              color: "#44403c",
              whiteSpace: "nowrap",
            }}
          >
            <span>👩‍💼</span>
            <span>
              <strong>Regia Planner</strong> · Coord. Rosaria
            </span>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            style={{
              minHeight: "40px",
              padding: "0 1rem",
              borderRadius: "10px",
              border: "1px solid #d6cebf",
              background: "#ffffff",
              color: "#57534e",
              fontSize: "0.84rem",
              fontWeight: 700,
              cursor: "pointer",
              whiteSpace: "nowrap",
              fontFamily: "inherit",
            }}
          >
            {loggingOut ? "Disconnessione..." : "Esci ⏻"}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="tda-planner-main">
        {children}
      </main>

      <footer
        className="tda-planner-footer"
        style={{
          textAlign: "center",
          padding: "1.1rem",
          color: "#a8a29e",
          fontSize: "0.78rem",
          borderTop: "1px solid #eae5db",
          background: "#ffffff",
        }}
      >
        La Terra degli Aranci • Dashboard Operativa Wedding &amp; Event Planner • Vomero, Napoli
      </footer>
    </div>
  );
}
