"use client";

import React, { useEffect, useRef, useState } from "react";
import type { ConsentPublicViewData } from "@/lib/privacyConsentServer";

function formatDateIt(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || "");
}

function formatDateTimeIt(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    const day = d.toLocaleDateString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "Europe/Rome",
    });
    const time = d.toLocaleTimeString("it-IT", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    });
    return `${day} alle ${time}`;
  } catch {
    return d.toLocaleString("it-IT");
  }
}

const LABEL_STYLE: React.CSSProperties = {
  display: "block",
  fontSize: "0.78rem",
  fontWeight: 700,
  color: "#57534E",
  marginBottom: "0.3rem",
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  minHeight: "48px",
  padding: "0.7rem 0.85rem",
  borderRadius: "12px",
  border: "1px solid #D6CEBF",
  background: "#FFFFFF",
  fontSize: "1rem",
  fontFamily: "inherit",
  color: "#1E1B18",
};

export default function ConsensoClientForm({
  token,
  initialData,
}: {
  token: string;
  initialData: ConsentPublicViewData;
}) {
  const [contact, setContact] = useState(initialData.contact);
  const [coreAccepted, setCoreAccepted] = useState<boolean>(
    Boolean(initialData.privacyConsent?.coreAccepted)
  );
  const [ecosystemRetention, setEcosystemRetention] = useState<boolean>(
    Boolean(initialData.privacyConsent?.coreAccepted && initialData.privacyConsent?.ecosystemRetention)
  );
  const [proof, setProof] = useState(initialData.privacyConsent);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [doneView, setDoneView] = useState(false);

  const lastContactSnapshotRef = useRef<string>(JSON.stringify(initialData.contact));
  const debounceTimerRef = useRef<number | null>(null);
  const contactRef = useRef(contact);
  contactRef.current = contact;

  const isAzienda = contact.tipoCliente === "azienda";

  const sendUpdate = async (payload: {
    contact?: typeof contact;
    coreAccepted?: boolean;
    ecosystemRetention?: boolean;
  }) => {
    setSaveState("saving");
    setErrorMsg("");
    try {
      const res = await fetch(`/api/consenso/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          channel: initialData.channel,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setSaveState("error");
        setErrorMsg(json?.error || "Errore durante il salvataggio automatico. Riprova.");
        return;
      }
      if (json.contact) {
        lastContactSnapshotRef.current = JSON.stringify(payload.contact || contactRef.current);
      }
      if (json.privacyConsent) {
        setProof(json.privacyConsent);
      }
      setSaveState("saved");
    } catch {
      setSaveState("error");
      setErrorMsg("Connessione assente: appena torna la rete riprova a spuntare.");
    }
  };

  // Salvataggio automatico dei dati di contatto (debounce 700ms)
  useEffect(() => {
    const snap = JSON.stringify(contact);
    if (snap === lastContactSnapshotRef.current) return;
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = window.setTimeout(() => {
      void sendUpdate({ contact: contactRef.current });
    }, 700);
    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    };
  }, [contact]);

  const handleFieldBlur = () => {
    const snap = JSON.stringify(contactRef.current);
    if (snap === lastContactSnapshotRef.current) return;
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    void sendUpdate({ contact: contactRef.current });
  };

  const handleCoreToggle = (checked: boolean) => {
    setCoreAccepted(checked);
    const nextEco = checked ? ecosystemRetention : false;
    if (!checked) setEcosystemRetention(false);
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    void sendUpdate({
      contact: contactRef.current,
      coreAccepted: checked,
      ecosystemRetention: nextEco,
    });
  };

  const handleEcosystemToggle = (checked: boolean) => {
    if (!coreAccepted) return;
    setEcosystemRetention(checked);
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    void sendUpdate({
      contact: contactRef.current,
      coreAccepted,
      ecosystemRetention: checked,
    });
  };

  if (doneView) {
    return (
      <main
        style={{
          minHeight: "100vh",
          background: "linear-gradient(180deg, #FAF8F5 0%, #F2EBE0 100%)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1.5rem",
          fontFamily: "'Outfit', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        <section
          style={{
            maxWidth: "480px",
            width: "100%",
            background: "#FFFFFF",
            border: "1px solid #C9A24B",
            borderRadius: "22px",
            padding: "2.2rem 1.6rem",
            textAlign: "center",
            boxShadow: "0 18px 46px rgba(30,27,24,0.1)",
          }}
        >
          <div style={{ fontSize: "2.6rem", marginBottom: "0.6rem" }}>✅</div>
          <p
            style={{
              margin: 0,
              fontSize: "0.72rem",
              letterSpacing: "1.8px",
              fontWeight: 800,
              textTransform: "uppercase",
              color: "#166534",
            }}
          >
            La Terra degli Aranci
          </p>
          <h1 style={{ fontFamily: "Georgia, serif", fontSize: "1.6rem", color: "#1E1B18", margin: "0.45rem 0 0.65rem" }}>
            Grazie, tutto registrato!
          </h1>
          <p style={{ color: "#44403C", fontSize: "0.95rem", lineHeight: 1.55, margin: "0 0 1.2rem" }}>
            I tuoi dati e le tue preferenze privacy sono stati salvati automaticamente
            {proof?.acceptedAt ? ` il ${formatDateTimeIt(proof.acceptedAt)}` : ""}. Puoi chiudere questa pagina.
          </p>
          <button
            type="button"
            onClick={() => setDoneView(false)}
            style={{
              padding: "0.7rem 1.2rem",
              borderRadius: "10px",
              border: "1px solid #D6CEBF",
              background: "#FAF8F5",
              color: "#1E1B18",
              fontWeight: 700,
              fontSize: "0.88rem",
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            Rivedi i tuoi dati
          </button>
        </section>
      </main>
    );
  }

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "linear-gradient(180deg, #FAF8F5 0%, #F2EBE0 100%)",
        padding: "1.25rem 1rem 2.5rem",
        fontFamily: "'Outfit', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        color: "#1E1B18",
      }}
    >
      <div style={{ maxWidth: "540px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "1rem" }}>
        <header
          style={{
            background: "#FFFFFF",
            border: "1px solid #E6DCC8",
            borderRadius: "20px",
            padding: "1.35rem 1.25rem",
            boxShadow: "0 10px 30px rgba(30,27,24,0.06)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: "0.7rem",
                letterSpacing: "1.8px",
                fontWeight: 800,
                textTransform: "uppercase",
                color: "#C2410C",
              }}
            >
              La Terra degli Aranci
            </span>
            <span
              style={{
                fontSize: "0.72rem",
                fontWeight: 800,
                color: "#57534E",
                background: "#F5EFE6",
                border: "1px solid #E6DCC8",
                borderRadius: "999px",
                padding: "0.2rem 0.65rem",
              }}
            >
              {initialData.clientCode}
            </span>
          </div>
          <h1 style={{ fontFamily: "Georgia, serif", fontSize: "1.45rem", margin: "0.45rem 0 0.35rem", lineHeight: 1.25 }}>
            Conferma Dati &amp; Informativa Privacy
          </h1>
          <p style={{ margin: 0, fontSize: "0.9rem", color: "#57534E", lineHeight: 1.5 }}>
            Controlla i dati già precompilati e spunta le caselle privacy in basso: ogni modifica viene
            salvata automaticamente, senza bisogno di premere Invio.
          </p>
        </header>

        {/* Riepilogo evento */}
        <section
          aria-label="Riepilogo evento"
          style={{
            background: "#FFFFFF",
            border: "1px solid #E6DCC8",
            borderRadius: "16px",
            padding: "0.95rem 1.15rem",
            display: "flex",
            flexWrap: "wrap",
            gap: "0.55rem 1.1rem",
            fontSize: "0.86rem",
            color: "#44403C",
          }}
        >
          <div>
            <strong style={{ color: "#1E1B18" }}>Evento:</strong> {initialData.eventSummary.sottoTipoEvento}
          </div>
          {(initialData.eventSummary.dataEvento || initialData.eventSummary.periodoIndicativo) && (
            <div>
              <strong style={{ color: "#1E1B18" }}>Data/Periodo:</strong>{" "}
              {initialData.eventSummary.dataEvento
                ? formatDateIt(initialData.eventSummary.dataEvento)
                : initialData.eventSummary.periodoIndicativo}
            </div>
          )}
          {initialData.eventSummary.ospitiTotali > 0 && (
            <div>
              <strong style={{ color: "#1E1B18" }}>Ospiti stimati:</strong> {initialData.eventSummary.ospitiTotali}
            </div>
          )}
          {initialData.eventSummary.preferenzaSalaTurno && (
            <div>
              <strong style={{ color: "#1E1B18" }}>Spazio:</strong> {initialData.eventSummary.preferenzaSalaTurno}
            </div>
          )}
        </section>

        {/* Dati precompilati editabili con auto-save */}
        <section
          aria-labelledby="consenso-dati-heading"
          style={{
            background: "#FFFFFF",
            border: "1px solid #E6DCC8",
            borderRadius: "18px",
            padding: "1.2rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.85rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            <h2 id="consenso-dati-heading" style={{ margin: 0, fontSize: "0.82rem", textTransform: "uppercase", letterSpacing: "0.7px", color: "#57534E" }}>
              1. I tuoi dati (puoi correggere eventuali refusi)
            </h2>
            <span role="status" aria-live="polite" style={{ fontSize: "0.76rem", fontWeight: 700, color: saveState === "error" ? "#B91C1C" : saveState === "saving" ? "#92400E" : "#166534" }}>
              {saveState === "saving"
                ? "⏳ Salvataggio..."
                : saveState === "saved"
                  ? "✅ Salvato automaticamente"
                  : saveState === "error"
                    ? "⚠️ Errore salvataggio"
                    : ""}
            </span>
          </div>

          {isAzienda ? (
            <>
              <div>
                <label htmlFor="c-azienda" style={LABEL_STYLE}>Nome Azienda / Ente</label>
                <input
                  id="c-azienda"
                  name="ragioneSociale"
                  type="text"
                  autoComplete="organization"
                  value={contact.ragioneSociale}
                  onChange={(e) => setContact({ ...contact, ragioneSociale: e.target.value })}
                  onBlur={handleFieldBlur}
                  style={INPUT_STYLE}
                />
              </div>
              <div>
                <label htmlFor="c-ref" style={LABEL_STYLE}>Referente Aziendale</label>
                <input
                  id="c-ref"
                  name="referenteAziendale"
                  type="text"
                  autoComplete="name"
                  value={contact.referenteAziendale}
                  onChange={(e) => setContact({ ...contact, referenteAziendale: e.target.value })}
                  onBlur={handleFieldBlur}
                  style={INPUT_STYLE}
                />
              </div>
            </>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
              <div>
                <label htmlFor="c-nome" style={LABEL_STYLE}>Nome</label>
                <input
                  id="c-nome"
                  name="nome"
                  type="text"
                  autoComplete="given-name"
                  value={contact.nome}
                  onChange={(e) => setContact({ ...contact, nome: e.target.value })}
                  onBlur={handleFieldBlur}
                  style={INPUT_STYLE}
                />
              </div>
              <div>
                <label htmlFor="c-cognome" style={LABEL_STYLE}>Cognome</label>
                <input
                  id="c-cognome"
                  name="cognome"
                  type="text"
                  autoComplete="family-name"
                  value={contact.cognome}
                  onChange={(e) => setContact({ ...contact, cognome: e.target.value })}
                  onBlur={handleFieldBlur}
                  style={INPUT_STYLE}
                />
              </div>
            </div>
          )}

          {!isAzienda && (contact.partner || /matrimon/i.test(initialData.eventSummary.sottoTipoEvento)) && (
            <div>
              <label htmlFor="c-partner" style={LABEL_STYLE}>Partner / 2° Nominativo</label>
              <input
                id="c-partner"
                name="partner"
                type="text"
                value={contact.partner}
                onChange={(e) => setContact({ ...contact, partner: e.target.value })}
                onBlur={handleFieldBlur}
                style={INPUT_STYLE}
              />
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "0.75rem" }}>
            <div>
              <label htmlFor="c-tel" style={LABEL_STYLE}>Telefono</label>
              <input
                id="c-tel"
                name="telefono"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={contact.telefono}
                onChange={(e) => setContact({ ...contact, telefono: e.target.value })}
                onBlur={handleFieldBlur}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label htmlFor="c-email" style={LABEL_STYLE}>Email</label>
              <input
                id="c-email"
                name="email"
                type="email"
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={contact.email}
                onChange={(e) => setContact({ ...contact, email: e.target.value })}
                onBlur={handleFieldBlur}
                style={INPUT_STYLE}
              />
            </div>
          </div>
        </section>

        {/* Spunte GDPR non pre-spuntate con salvataggio immediato 1-tap */}
        <section
          aria-labelledby="consenso-privacy-heading"
          style={{
            background: "#FFFFFF",
            border: "1.5px solid #C9A24B",
            borderRadius: "18px",
            padding: "1.2rem",
            display: "flex",
            flexDirection: "column",
            gap: "0.85rem",
          }}
        >
          <h2 id="consenso-privacy-heading" style={{ margin: 0, fontSize: "0.82rem", textTransform: "uppercase", letterSpacing: "0.7px", color: "#7C3F08" }}>
            2. Consenso Privacy (salvataggio immediato)
          </h2>

          <label
            htmlFor="gdpr-core"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.75rem",
              padding: "0.85rem",
              borderRadius: "12px",
              background: coreAccepted ? "#F0FDF4" : "#FAF8F5",
              border: `1.5px solid ${coreAccepted ? "#86EFAC" : "#E6DCC8"}`,
              cursor: "pointer",
              lineHeight: 1.48,
              fontSize: "0.88rem",
              color: "#292524",
            }}
          >
            <input
              id="gdpr-core"
              name="coreAccepted"
              type="checkbox"
              checked={coreAccepted}
              onChange={(e) => handleCoreToggle(e.target.checked)}
              style={{ width: "22px", height: "22px", marginTop: "0.1rem", flexShrink: 0, accentColor: "#166534" }}
            />
            <span>
              <strong style={{ color: "#1E1B18" }}>Obbligatorio · </strong>
              {initialData.policy.coreText}
            </span>
          </label>

          <label
            htmlFor="gdpr-eco"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.75rem",
              padding: "0.85rem",
              borderRadius: "12px",
              background: ecosystemRetention ? "#F0FDF4" : "#FAF8F5",
              border: `1.5px solid ${ecosystemRetention ? "#86EFAC" : "#E6DCC8"}`,
              cursor: coreAccepted ? "pointer" : "not-allowed",
              opacity: coreAccepted ? 1 : 0.65,
              lineHeight: 1.48,
              fontSize: "0.88rem",
              color: "#292524",
            }}
          >
            <input
              id="gdpr-eco"
              name="ecosystemRetention"
              type="checkbox"
              checked={ecosystemRetention}
              disabled={!coreAccepted}
              onChange={(e) => handleEcosystemToggle(e.target.checked)}
              style={{ width: "22px", height: "22px", marginTop: "0.1rem", flexShrink: 0, accentColor: "#166534" }}
            />
            <span>
              <strong style={{ color: "#1E1B18" }}>Facoltativo · </strong>
              {initialData.policy.ecosystemText}
            </span>
          </label>

          {errorMsg && (
            <div
              role="alert"
              style={{
                padding: "0.75rem 0.9rem",
                borderRadius: "10px",
                background: "#FEF2F2",
                border: "1px solid #FECACA",
                color: "#991B1B",
                fontSize: "0.86rem",
                fontWeight: 700,
              }}
            >
              ⚠️ {errorMsg}
            </div>
          )}

          {proof?.coreAccepted && (
            <div
              role="status"
              aria-live="polite"
              style={{
                padding: "0.85rem 0.95rem",
                borderRadius: "12px",
                background: "#F0FDF4",
                border: "1.5px solid #86EFAC",
                color: "#166534",
                fontSize: "0.88rem",
                fontWeight: 700,
                lineHeight: 1.45,
                display: "flex",
                flexDirection: "column",
                gap: "0.6rem",
              }}
            >
              <div>
                ✅ Consenso registrato automaticamente il {formatDateTimeIt(proof.acceptedAt)}. Non serve
                premere altro: puoi chiudere questa pagina.
              </div>
              <button
                type="button"
                onClick={() => setDoneView(true)}
                style={{
                  alignSelf: "flex-start",
                  padding: "0.55rem 0.95rem",
                  borderRadius: "9px",
                  border: "none",
                  background: "#166534",
                  color: "#FFFFFF",
                  fontWeight: 800,
                  fontSize: "0.84rem",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                ✓ Perfetto, ho terminato
              </button>
            </div>
          )}

          <p style={{ margin: 0, fontSize: "0.72rem", color: "#78716C", lineHeight: 1.4 }}>
            Informativa versione {initialData.policy.version} · Codice verifica: {initialData.policy.textHash.slice(0, 12).toUpperCase()}.
            Nessun dato viene ceduto a terzi per finalità pubblicitarie esterne.
          </p>
        </section>
      </div>
    </main>
  );
}
