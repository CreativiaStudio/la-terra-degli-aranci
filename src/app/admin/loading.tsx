export default function AdminLoading() {
  return (
    <div style={{ display: "grid", gap: "1.2rem", padding: "0.4rem 0", animation: "pulse 1.5s ease-in-out infinite" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.8rem" }}>
        <div style={{ display: "grid", gap: "0.45rem" }}>
          <div style={{ width: "180px", height: "12px", borderRadius: "999px", background: "#ede7de" }} />
          <div style={{ width: "300px", height: "28px", borderRadius: "10px", background: "#e7dfd3" }} />
        </div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", padding: "0.45rem 0.9rem", borderRadius: "999px", background: "#fff7ed", border: "1px solid #fed7aa", color: "#c2410c", fontSize: "0.8rem", fontWeight: 700 }}>
          ⏳ Caricamento schermata…
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "0.9rem" }}>
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            style={{
              height: "96px",
              borderRadius: "14px",
              background: "#ffffff",
              border: "1px solid #ece6dd",
              padding: "1rem",
            }}
          >
            <div style={{ width: "45%", height: "11px", borderRadius: "999px", background: "#efeae2", marginBottom: "0.7rem" }} />
            <div style={{ width: "70%", height: "22px", borderRadius: "8px", background: "#e7e0d5" }} />
          </div>
        ))}
      </div>

      <div style={{ height: "340px", borderRadius: "16px", background: "#ffffff", border: "1px solid #ece6dd" }} />
    </div>
  );
}
