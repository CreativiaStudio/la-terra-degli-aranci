"use client";

import { useMemo, useState } from "react";
import { createQuote } from "../actions";
import { useRouter } from "next/navigation";
import ServiceItemsEditor, { ServiceItem } from "@/components/ServiceItemsEditor";
import { calculateServiceSplit } from "@/lib/servicesCatalog";
import { filterCrmContacts } from "@/lib/crmSearchHelper";

export interface PreventivoInitialValues {
  clientId?: string;
  nome?: string;
  cognome?: string;
  partner?: string;
  email?: string;
  telefono?: string;
  codice_fiscale?: string;
  tipoCliente?: "privato" | "azienda";
  ragioneSociale?: string;
  tipoEvento?: string;
  sottoTipoEvento?: string;
  turno?: "pranzo" | "cena";
  spazio?: "esclusiva" | "sala_bianca" | "sala_tufo" | "evento_in_giardino";
  dataEvento?: string;
  numeroOspiti?: number;
  numeroBambini?: number;
  initialItems?: ServiceItem[];
  noteProposta?: string;
}

export interface CrmClientOption {
  id: string;
  nome: string;
  cognome: string;
  partner?: string;
  email: string;
  telefono: string;
  codice_fiscale?: string;
}

type MenuKey2026 = "essenza" | "armonia" | "incanto";
type SpaceOptionKey = "esclusiva" | "sala_bianca" | "sala_tufo" | "evento_in_giardino";

const WEDDING_MENUS_2026: Record<
  MenuKey2026,
  {
    key: MenuKey2026;
    label: string;
    delta: number;
    tagline: string;
    highlights: string;
  }
> = {
  essenza: {
    key: "essenza",
    label: "Menu Essenza degli Aranci",
    delta: 0,
    tagline: "Quota base 2026",
    highlights: "Aperitivo in Agrumeto, 2 primi, secondo di terra o mare, buffet dolci e torta nuziale",
  },
  armonia: {
    key: "armonia",
    label: "Menu Armonia Mediterranea",
    delta: 10,
    tagline: "+€ 10 / adulto",
    highlights: "Angoli gastronomici live in Agrumeto, percorso gourmet mare/terra e pasticceria d'autore",
  },
  incanto: {
    key: "incanto",
    label: "Menu Incanto del Giardino",
    delta: 20,
    tagline: "+€ 20 / adulto",
    highlights: "Esperienza signature completa con isole crudo/champagneria, doppia portata principale e gran buffet finale",
  },
};

const SPACE_OPTIONS: Record<
  SpaceOptionKey,
  {
    key: SpaceOptionKey;
    label: string;
    spazi: string[];
    hint: string;
    semiPrice?: number;
  }
> = {
  esclusiva: {
    key: "esclusiva",
    label: "Intera Location (Esclusiva)",
    spazi: ["Intera Location"],
    hint: "Esclusiva intera struttura per il turno/giornata",
  },
  sala_bianca: {
    key: "sala_bianca",
    label: "Sala Bianca e relativi giardini",
    spazi: ["Sala Bianca e relativi giardini"],
    hint: "Semi-esclusiva · Tariffa indicativa base € 7.000",
    semiPrice: 7000,
  },
  sala_tufo: {
    key: "sala_tufo",
    label: "Sala Tufo e relativi giardini",
    spazi: ["Sala Tufo e relativi giardini"],
    hint: "Semi-esclusiva · Tariffa indicativa base € 7.000",
    semiPrice: 7000,
  },
  evento_in_giardino: {
    key: "evento_in_giardino",
    label: "Evento in giardino",
    spazi: ["Evento in giardino"],
    hint: "Formula non esclusiva nei giardini (fino a 3 eventi contemporanei)",
  },
};

const PRIVATE_SUBTYPES = [
  "Comunione",
  "Battesimo",
  "Cresima",
  "18 Anni",
  "Compleanno",
  "Laurea",
  "Anniversario",
  "Evento Aziendale",
  "Festa Aziendale",
  "Cena di Gala",
  "Festa Privata",
  "Evento Privato",
];

function isIsoDateSaturday(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T12:00:00Z`);
  return d.getUTCDay() === 6;
}

const euro = (n: number) =>
  new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);

export default function PreventivoForm({
  initialValues,
  crmClients = [],
}: {
  initialValues?: PreventivoInitialValues;
  crmClients?: CrmClientOption[];
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crmSearch, setCrmSearch] = useState("");
  const [showCrmDropdown, setShowCrmDropdown] = useState(false);

  const [cliente, setCliente] = useState({
    id: initialValues?.clientId || "",
    nome: initialValues?.nome || "",
    cognome: initialValues?.cognome || "",
    partner: initialValues?.partner || "",
    email: initialValues?.email || "",
    telefono: initialValues?.telefono || "",
    codice_fiscale: initialValues?.codice_fiscale || "",
    tipo_cliente: (initialValues?.tipoCliente === "azienda" ? "azienda" : "privato") as "privato" | "azienda",
    ragione_sociale: initialValues?.ragioneSociale || "",
    partita_iva: "",
  });

  const [tipoEvento, setTipoEvento] = useState<"wedding" | "eventi">(
    initialValues?.tipoEvento === "eventi" ? "eventi" : "wedding"
  );
  const [sottoTipoEvento, setSottoTipoEvento] = useState<string>(
    initialValues?.sottoTipoEvento &&
      (initialValues.tipoEvento === "eventi" ? PRIVATE_SUBTYPES.includes(initialValues.sottoTipoEvento) : true)
      ? initialValues.sottoTipoEvento
      : initialValues?.tipoEvento === "eventi"
        ? "Comunione"
        : "Matrimonio"
  );
  const [dataEvento, setDataEvento] = useState(initialValues?.dataEvento || "");
  const [turno, setTurno] = useState<"pranzo" | "cena">(
    initialValues?.turno === "cena" ? "cena" : "pranzo"
  );
  const [spazio, setSpazio] = useState<SpaceOptionKey>(
    initialValues?.spazio && initialValues.spazio in SPACE_OPTIONS ? initialValues.spazio : "esclusiva"
  );

  // Parametri Listino 2026
  const [menuKey, setMenuKey] = useState<MenuKey2026>("essenza");
  const [numeroAdulti, setNumeroAdulti] = useState<number>(initialValues?.numeroOspiti || 100);
  const [numeroBambini, setNumeroBambini] = useState<number>(initialValues?.numeroBambini || 0);
  const [saturdayOverride, setSaturdayOverride] = useState<boolean | null>(null);
  const [afterPartyEnabled, setAfterPartyEnabled] = useState(false);
  const [afterPartyGuests, setAfterPartyGuests] = useState(60);
  const [afterPartyExtraRate, setAfterPartyExtraRate] = useState<30 | 40>(30);

  // Parametri Eventi Privati/Corporate (elastico)
  const [privatePricingMode, setPrivatePricingMode] = useState<"corpo" | "persona">("corpo");
  const [privateUnitPrice, setPrivateUnitPrice] = useState<number>(7000);

  // Condizioni commerciali & Firma Direzione
  const [scontoFisso, setScontoFisso] = useState(0);
  const [validitaGiorni, setValiditaGiorni] = useState(30);
  const [opzioneGiorni, setOpzioneGiorni] = useState(7);
  const [predispostoDa, setPredispostoDa] = useState("Ing. Roberto Sola — Direzione");
  const [noteProposta, setNoteProposta] = useState(initialValues?.noteProposta || "");

  // Extra servizi dal catalogo 129 voci / righe libere
  const [extraItems, setExtraItems] = useState<ServiceItem[]>(() =>
    Array.isArray(initialValues?.initialItems) ? initialValues.initialItems : []
  );

  const isSaturday = saturdayOverride !== null ? saturdayOverride : isIsoDateSaturday(dataEvento);

  // Calcolo tariffa unitaria Wedding 2026 ufficiale
  const weddingCalc = useMemo(() => {
    const adults = Math.max(1, Number(numeroAdulti) || 1);
    const kids = Math.max(0, Number(numeroBambini) || 0);
    const isSemi = spazio === "sala_bianca" || spazio === "sala_tufo";
    const menu = WEDDING_MENUS_2026[menuKey];

    const baseTier = adults >= 100 ? 130 : 140; // fascia 70-99 (+10€)
    const saturdayDelta = isSaturday ? 10 : 0;
    const adultUnitPrice = baseTier + menu.delta + saturdayDelta;
    const adultsTotal = isSemi && adults < 70 ? 7000 : adultUnitPrice * adults;
    const kidsTotal = kids * 60;

    const afterPartyExtraPax = Math.max(0, (Number(afterPartyGuests) || 0) - 50);
    const afterPartyTotal = afterPartyEnabled
      ? 2500 + afterPartyExtraPax * afterPartyExtraRate
      : 0;

    return {
      adults,
      kids,
      menu,
      baseTier,
      saturdayDelta,
      adultUnitPrice,
      adultsTotal,
      kidsTotal,
      afterPartyExtraPax,
      afterPartyTotal,
      receptionNet: adultsTotal + kidsTotal + afterPartyTotal,
    };
  }, [
    numeroAdulti,
    numeroBambini,
    spazio,
    menuKey,
    isSaturday,
    afterPartyEnabled,
    afterPartyGuests,
    afterPartyExtraRate,
  ]);

  // Voci strutturate della proposta (Base + Bambini + After Party + Servizi Extra)
  const allProposalItems = useMemo<ServiceItem[]>(() => {
    const list: ServiceItem[] = [];

    if (tipoEvento === "wedding") {
      const spaceLabel = SPACE_OPTIONS[spazio].label;
      const tierNote = weddingCalc.adults < 100 ? "fascia 70-99 ospiti" : "100+ ospiti";
      const satNote = isSaturday ? " · supplemento Sabato" : "";
      list.push({
        id: "base-wedding-2026",
        descrizione: `Ricevimento Matrimonio · ${weddingCalc.menu.label} (${spaceLabel}, ${weddingCalc.adults} adulti, ${tierNote}${satNote})`,
        quantita: 1,
        prezzo_unitario: weddingCalc.adultsTotal,
        totale: weddingCalc.adultsTotal,
        pricing_mode: "persona",
        tariffa_persona: weddingCalc.adultUnitPrice,
        persone_calcolo: weddingCalc.adults,
        splitKey: "40_60",
        splitLabel: "40% Santo Stefano S.r.l. / 60% Iovino Banqueting S.r.l.",
      } as any);

      if (weddingCalc.kids > 0) {
        list.push({
          id: "kids-wedding-2026",
          descrizione: `Menu Bambini 3–12 anni (${weddingCalc.kids} bambini × € 60)`,
          quantita: 1,
          prezzo_unitario: weddingCalc.kidsTotal,
          totale: weddingCalc.kidsTotal,
          pricing_mode: "persona",
          tariffa_persona: 60,
          persone_calcolo: weddingCalc.kids,
          splitKey: "40_60",
          splitLabel: "40% Santo Stefano S.r.l. / 60% Iovino Banqueting S.r.l.",
        } as any);
      }

      if (afterPartyEnabled) {
        list.push({
          id: "after-party-tufo",
          descrizione: `After Party Sala Tufo (base € 2.500 fino a 50 ospiti${
            weddingCalc.afterPartyExtraPax > 0
              ? ` + ${weddingCalc.afterPartyExtraPax} ospiti × € ${afterPartyExtraRate}`
              : ""
          })`,
          quantita: 1,
          prezzo_unitario: weddingCalc.afterPartyTotal,
          totale: weddingCalc.afterPartyTotal,
          pricing_mode: "corpo",
          splitKey: "40_60",
          splitLabel: "40% Santo Stefano S.r.l. / 60% Iovino Banqueting S.r.l.",
        } as any);
      }
    } else {
      const safeAdults = Math.max(1, Number(numeroAdulti) || 1);
      const unitPriv = Number(privateUnitPrice) || 0;
      const totalPriv =
        privatePricingMode === "persona" ? safeAdults * unitPriv : unitPriv;
      list.push({
        id: "base-evento-privato",
        descrizione: `${sottoTipoEvento} · ${SPACE_OPTIONS[spazio].label} (${
          privatePricingMode === "persona"
            ? `${numeroAdulti} ospiti × € ${privateUnitPrice}`
            : `Formula a corpo fino a ${numeroAdulti} ospiti`
        })`,
        quantita: 1,
        prezzo_unitario: totalPriv,
        totale: totalPriv,
        pricing_mode: privatePricingMode,
        tariffa_persona: privatePricingMode === "persona" ? unitPriv : undefined,
        persone_calcolo: privatePricingMode === "persona" ? safeAdults : undefined,
        splitKey: "40_60",
        splitLabel: "40% Santo Stefano S.r.l. / 60% Iovino Banqueting S.r.l.",
      } as any);

      if (numeroBambini > 0) {
        const kidsTot = numeroBambini * 60;
        list.push({
          id: "kids-privato",
          descrizione: `Menu Bambini 3–12 anni (${numeroBambini} bambini × € 60)`,
          quantita: 1,
          prezzo_unitario: kidsTot,
          totale: kidsTot,
          pricing_mode: "persona",
          tariffa_persona: 60,
          persone_calcolo: numeroBambini,
          splitKey: "40_60",
          splitLabel: "40% Santo Stefano S.r.l. / 60% Iovino Banqueting S.r.l.",
        } as any);
      }
    }

    for (const ex of extraItems) {
      const exTotal = Math.round((Number((ex as any).totale ?? ex.prezzo_unitario) || 0) * 100) / 100;
      const exNome = String(ex.nome || "").trim();
      const exDescRaw = String(ex.descrizione || "").trim();
      const exDescrizione = exNome
        ? exDescRaw && !exDescRaw.includes(exNome)
          ? `${exNome} — ${exDescRaw}`
          : exDescRaw || exNome
        : exDescRaw || "Servizio extra";
      list.push({
        ...ex,
        descrizione: exDescrizione,
        quantita: 1,
        prezzo_unitario: exTotal,
        totale: exTotal,
      });
    }

    return list;
  }, [
    tipoEvento,
    spazio,
    weddingCalc,
    isSaturday,
    afterPartyEnabled,
    afterPartyExtraRate,
    privatePricingMode,
    privateUnitPrice,
    numeroAdulti,
    numeroBambini,
    sottoTipoEvento,
    extraItems,
  ]);

  // Calcolo Imponibile + IVA 10% (Iovino) / IVA 22% (Santo Stefano) per singola riga
  const fiscalSummary = useMemo(() => {
    let subtotale = 0;
    let rawSantoStefanoNet = 0;
    let rawIovinoNet = 0;

    for (const item of allProposalItems) {
      const lineTotal = Number((item as any).totale ?? item.prezzo_unitario) || 0;
      subtotale += lineTotal;
      const itemSplitKey = String((item as any).splitKey || "40_60");
      const itemSplitLabel = String((item as any).splitLabel || "");
      const sp = calculateServiceSplit(lineTotal, itemSplitKey, itemSplitLabel);
      rawSantoStefanoNet += sp.santoStefanoNet;
      rawIovinoNet += sp.iovinoNet;
    }

    subtotale = Math.round(subtotale * 100) / 100;
    const sconto = Math.max(0, Number(scontoFisso) || 0);
    const imponibileNetto = Math.max(0, Math.round((subtotale - sconto) * 100) / 100);
    const ratio = subtotale > 0 ? imponibileNetto / subtotale : 0;

    const santoStefanoNet = Math.round(rawSantoStefanoNet * ratio * 100) / 100;
    const iovinoNet = Math.round((imponibileNetto - santoStefanoNet) * 100) / 100;
    const santoStefanoIva = Math.round(santoStefanoNet * 0.22 * 100) / 100;
    const iovinoIva = Math.round(iovinoNet * 0.1 * 100) / 100;
    const santoStefanoGross = Math.round((santoStefanoNet + santoStefanoIva) * 100) / 100;
    const iovinoGross = Math.round((iovinoNet + iovinoIva) * 100) / 100;
    const totaleIva = Math.round((santoStefanoIva + iovinoIva) * 100) / 100;

    return {
      subtotale,
      imponibileNetto,
      santoStefanoNet,
      santoStefanoIva,
      santoStefanoGross,
      iovinoNet,
      iovinoIva,
      iovinoGross,
      totaleIva,
      totaleLordo: Math.round((imponibileNetto + totaleIva) * 100) / 100,
    };
  }, [allProposalItems, scontoFisso]);

  const filteredCrmClients = useMemo(() => {
    return filterCrmContacts(crmClients, crmSearch, 15).matches;
  }, [crmClients, crmSearch]);

  const handleSelectCrmClient = (c: CrmClientOption) => {
    setCliente((prev) => ({
      ...prev,
      id: c.id,
      nome: c.nome,
      cognome: c.cognome,
      partner: c.partner || "",
      email: c.email || "",
      telefono: c.telefono || "",
      codice_fiscale: c.codice_fiscale || "",
    }));
    setCrmSearch(`${c.nome} ${c.cognome}`.trim());
    setShowCrmDropdown(false);
  };

  const handleSpaceChange = (nextSpace: SpaceOptionKey) => {
    setSpazio(nextSpace);
    if (tipoEvento === "eventi" && privatePricingMode === "corpo" && SPACE_OPTIONS[nextSpace].semiPrice) {
      setPrivateUnitPrice(SPACE_OPTIONS[nextSpace].semiPrice!);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const formData = {
      cliente,
      tipo_evento: tipoEvento,
      sotto_tipo_evento: tipoEvento === "wedding" ? "Matrimonio" : sottoTipoEvento,
      data_evento: dataEvento,
      turno,
      formula_opzione: spazio,
      spazi_riservati: SPACE_OPTIONS[spazio].spazi,
      numero_ospiti: (Number(numeroAdulti) || 0) + (Number(numeroBambini) || 0),
      numero_bambini: Number(numeroBambini) || 0,
      menu_key: tipoEvento === "wedding" ? menuKey : null,
      menu_label: tipoEvento === "wedding" ? WEDDING_MENUS_2026[menuKey].label : null,
      is_saturday: isSaturday,
      after_party_enabled: afterPartyEnabled,
      after_party_rate: afterPartyExtraRate,
      items: allProposalItems,
      sconto_fisso: scontoFisso,
      totale_calcolato: fiscalSummary.imponibileNetto,
      validita_giorni: validitaGiorni,
      opzione_giorni: opzioneGiorni,
      predisposto_da: predispostoDa,
      note_proposta: noteProposta,
      iva_breakdown: fiscalSummary,
    };

    const res = await createQuote(formData);

    if (res.success && res.quoteId) {
      router.push(`/preventivi/${res.quoteId}?saved=1`);
    } else {
      setError((res as any).error || "Errore sconosciuto durante il salvataggio");
      setLoading(false);
    }
  };

  const inputStyle = {
    width: "100%",
    padding: "0.75rem 0.9rem",
    border: "1px solid #e0ddd9",
    borderRadius: "8px",
    boxSizing: "border-box" as const,
    marginBottom: 0,
    fontFamily: "inherit",
    fontSize: "0.95rem",
    background: "#fff",
  };
  const labelStyle = {
    display: "block",
    marginBottom: "0.35rem",
    fontWeight: 600,
    color: "#333",
    fontSize: "0.88rem",
  };

  return (
    <form
      onSubmit={handleSubmit}
      style={{ maxWidth: "960px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "1.75rem" }}
    >
      {/* 1. Dati Cliente + Ricerca CRM Supabase */}
      <div className="premium-card" style={{ padding: "1.8rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.8rem", borderBottom: "2px solid #e58c2c", paddingBottom: "0.6rem", marginBottom: "1.3rem" }}>
          <h2 style={{ margin: 0, color: "#e58c2c", fontSize: "1.25rem" }}>1. Intestatario Proposta & CRM</h2>
          <div style={{ display: "flex", gap: "0.4rem" }}>
            <button
              type="button"
              onClick={() => setCliente({ ...cliente, tipo_cliente: "privato" })}
              style={{
                padding: "0.35rem 0.85rem",
                borderRadius: "999px",
                border: "1px solid #e58c2c",
                background: cliente.tipo_cliente === "privato" ? "#e58c2c" : "#fff",
                color: cliente.tipo_cliente === "privato" ? "#fff" : "#514d48",
                fontWeight: 700,
                fontSize: "0.8rem",
                cursor: "pointer",
              }}
            >
              👤 Privato / Sposi
            </button>
            <button
              type="button"
              onClick={() => setCliente({ ...cliente, tipo_cliente: "azienda" })}
              style={{
                padding: "0.35rem 0.85rem",
                borderRadius: "999px",
                border: "1px solid #e58c2c",
                background: cliente.tipo_cliente === "azienda" ? "#e58c2c" : "#fff",
                color: cliente.tipo_cliente === "azienda" ? "#fff" : "#514d48",
                fontWeight: 700,
                fontSize: "0.8rem",
                cursor: "pointer",
              }}
            >
              🏢 Azienda / Corporate
            </button>
          </div>
        </div>

        {/* Picker CRM da Supabase */}
        {crmClients.length > 0 && (
          <div className="no-print" style={{ position: "relative", marginBottom: "1.2rem", background: "#faf8f5", padding: "0.95rem 1rem", borderRadius: "10px", border: "1px solid #ece7df" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.45rem" }}>
              <label style={{ ...labelStyle, color: "#8a6a2f", marginBottom: 0 }}>
                🔎 Cerca cliente CRM ({crmClients.length} profili) — nome, partner, telefono o email
              </label>
              {cliente.id && (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.45rem",
                    padding: "0.2rem 0.65rem",
                    borderRadius: "999px",
                    background: "#ecfdf5",
                    border: "1px solid #a7f3d0",
                    color: "#065f46",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                  }}
                >
                  ✅ Cliente CRM collegato
                  <button
                    type="button"
                    onClick={() => {
                      setCliente((prev) => ({ ...prev, id: "" }));
                      setCrmSearch("");
                    }}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "#065f46",
                      cursor: "pointer",
                      fontWeight: 800,
                      padding: 0,
                      fontSize: "0.75rem",
                    }}
                    title="Scollega anagrafica CRM"
                  >
                    ✕ Scollega
                  </button>
                </span>
              )}
            </div>
            <input
              type="text"
              value={crmSearch}
              onFocus={() => setShowCrmDropdown(true)}
              onChange={(e) => {
                setCrmSearch(e.target.value);
                setShowCrmDropdown(true);
              }}
              placeholder="Cerca per nome, cognome, telefono o email..."
              style={{ ...inputStyle, marginBottom: 0 }}
            />
            {showCrmDropdown && filteredCrmClients.length > 0 && (
              <div
                style={{
                  position: "absolute",
                  left: "1rem",
                  right: "1rem",
                  top: "calc(100% - 0.3rem)",
                  zIndex: 40,
                  background: "#fff",
                  border: "1px solid #ddd",
                  borderRadius: "10px",
                  boxShadow: "0 10px 30px rgba(0,0,0,0.12)",
                  maxHeight: "230px",
                  overflowY: "auto",
                }}
              >
                {filteredCrmClients.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleSelectCrmClient(c)}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      width: "100%",
                      padding: "0.65rem 0.9rem",
                      border: "none",
                      borderBottom: "1px solid #f4f1ec",
                      background: "transparent",
                      textAlign: "left",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    <span style={{ fontWeight: 600, color: "#1e1b18" }}>
                      {c.nome} {c.cognome}
                      {c.partner ? ` & ${c.partner}` : ""}
                    </span>
                    <span style={{ fontSize: "0.8rem", color: "#777" }}>
                      {[c.telefono, c.email].filter(Boolean).join(" · ")}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowCrmDropdown(false)}
                  style={{ width: "100%", padding: "0.45rem", border: "none", background: "#faf8f5", color: "#666", fontSize: "0.8rem", cursor: "pointer" }}
                >
                  Chiudi elenco
                </button>
              </div>
            )}
          </div>
        )}

        <div className="tda-prev-grid-3" style={{ marginBottom: "1rem" }}>
          <div>
            <label style={labelStyle}>Nome *</label>
            <input type="text" style={inputStyle} required value={cliente.nome} onChange={(e) => setCliente({ ...cliente, nome: e.target.value })} placeholder="Es. Lorenzo" />
          </div>
          <div>
            <label style={labelStyle}>Cognome *</label>
            <input type="text" style={inputStyle} required value={cliente.cognome} onChange={(e) => setCliente({ ...cliente, cognome: e.target.value })} placeholder="Es. Conti" />
          </div>
          <div>
            <label style={labelStyle}>Partner / Coniuge</label>
            <input type="text" style={inputStyle} value={cliente.partner} onChange={(e) => setCliente({ ...cliente, partner: e.target.value })} placeholder="Es. Chiara Marchetti" />
          </div>
        </div>

        <div className="tda-prev-grid-3" style={{ marginBottom: "0.2rem" }}>
          <div>
            <label style={labelStyle}>Email Cliente (per invio link & Area Clienti)</label>
            <input type="email" style={inputStyle} value={cliente.email} onChange={(e) => setCliente({ ...cliente, email: e.target.value })} placeholder="coppia@email.com" />
          </div>
          <div>
            <label style={labelStyle}>Telefono / WhatsApp</label>
            <input type="tel" style={inputStyle} value={cliente.telefono} onChange={(e) => setCliente({ ...cliente, telefono: e.target.value })} placeholder="+39 333 0000000" />
          </div>
          <div>
            <label style={labelStyle}>Codice Fiscale</label>
            <input type="text" style={inputStyle} value={cliente.codice_fiscale} onChange={(e) => setCliente({ ...cliente, codice_fiscale: e.target.value })} placeholder="Opzionale in fase di preventivo" />
          </div>
        </div>

        {cliente.tipo_cliente === "azienda" && (
          <div className="tda-prev-grid-2" style={{ marginTop: "1rem" }}>
            <div>
              <label style={labelStyle}>Ragione Sociale *</label>
              <input type="text" style={inputStyle} required value={cliente.ragione_sociale} onChange={(e) => setCliente({ ...cliente, ragione_sociale: e.target.value })} placeholder="Es. Azienda S.r.l." />
            </div>
            <div>
              <label style={labelStyle}>Partita IVA</label>
              <input type="text" style={inputStyle} value={cliente.partita_iva} onChange={(e) => setCliente({ ...cliente, partita_iva: e.target.value })} placeholder="IT00000000000" />
            </div>
          </div>
        )}
      </div>

      {/* 2. Configurazione Evento & Tariffario 2026 */}
      <div className="premium-card" style={{ padding: "1.8rem" }}>
        <h2 style={{ borderBottom: "2px solid #e58c2c", paddingBottom: "0.6rem", marginBottom: "1.3rem", color: "#e58c2c", fontSize: "1.25rem" }}>
          2. Evento, Spazi & Listino Ufficiale 2026
        </h2>

        <div className={tipoEvento === "eventi" ? "tda-prev-grid-4" : "tda-prev-grid-3"} style={{ marginBottom: "1.15rem" }}>
          <div>
            <label style={labelStyle}>Tipologia Evento *</label>
            <select
              style={inputStyle}
              value={tipoEvento}
              onChange={(e) => {
                const next = e.target.value === "eventi" ? "eventi" : "wedding";
                setTipoEvento(next);
                setSottoTipoEvento(next === "wedding" ? "Matrimonio" : "Comunione");
              }}
            >
              <option value="wedding">💍 Matrimonio (3 Menu 2026)</option>
              <option value="eventi">🎉 Evento Privato / Corporate</option>
            </select>
          </div>
          {tipoEvento === "eventi" && (
            <div>
              <label style={labelStyle}>Occasione</label>
              <select style={inputStyle} value={sottoTipoEvento} onChange={(e) => setSottoTipoEvento(e.target.value)}>
                {PRIVATE_SUBTYPES.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label style={labelStyle}>Data Evento Prevista</label>
            <input
              type="date"
              style={inputStyle}
              value={dataEvento}
              onChange={(e) => {
                setDataEvento(e.target.value);
                setSaturdayOverride(null);
              }}
            />
          </div>
          <div>
            <label style={labelStyle}>Turno</label>
            <select style={inputStyle} value={turno} onChange={(e) => setTurno(e.target.value === "cena" ? "cena" : "pranzo")}>
              <option value="pranzo">☀️ Pranzo / Diurno</option>
              <option value="cena">🌙 Cena / Serale</option>
            </select>
          </div>
        </div>

        {/* Spazi Riservati */}
        <div style={{ marginBottom: "1.3rem" }}>
          <label style={labelStyle}>Spazio & Formula di Concessione</label>
          <div className="tda-prev-grid-4">
            {(Object.keys(SPACE_OPTIONS) as SpaceOptionKey[]).map((key) => {
              const opt = SPACE_OPTIONS[key];
              const active = spazio === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleSpaceChange(key)}
                  style={{
                    textAlign: "left",
                    padding: "0.75rem 0.9rem",
                    borderRadius: "10px",
                    border: active ? "2px solid #e58c2c" : "1px solid #e0ddd9",
                    background: active ? "#fff7ed" : "#fff",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: "0.9rem", color: active ? "#b45f0c" : "#1e1b18" }}>
                    {opt.label}
                  </div>
                  <div style={{ fontSize: "0.76rem", color: "#666", marginTop: "0.2rem" }}>{opt.hint}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sezione 3 Menu Matrimonio 2026 */}
        {tipoEvento === "wedding" ? (
          <div style={{ background: "#faf8f5", padding: "1.2rem", borderRadius: "12px", border: "1px solid #ece7df" }}>
            <label style={{ ...labelStyle, color: "#8a6a2f", marginBottom: "0.7rem" }}>
              🍽️ Scegli uno dei 3 Menu Matrimonio 2026 (Preventivo Matrimonio Estivo)
            </label>
            <div className="tda-prev-grid-3" style={{ marginBottom: "1.1rem" }}>
              {(Object.keys(WEDDING_MENUS_2026) as MenuKey2026[]).map((k) => {
                const m = WEDDING_MENUS_2026[k];
                const active = menuKey === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setMenuKey(k)}
                    style={{
                      textAlign: "left",
                      padding: "0.95rem 1rem",
                      borderRadius: "10px",
                      border: active ? "2px solid #e58c2c" : "1px solid #e0ddd9",
                      background: active ? "#fff" : "#fcfbf9",
                      boxShadow: active ? "0 4px 12px rgba(229,140,44,0.16)" : "none",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.4rem" }}>
                      <span style={{ fontWeight: 700, color: active ? "#b45f0c" : "#1e1b18", fontSize: "0.95rem" }}>
                        {m.label}
                      </span>
                      <span style={{ fontSize: "0.75rem", fontWeight: 700, padding: "2px 8px", borderRadius: "999px", background: active ? "#fef3c7" : "#f1f5f9", color: active ? "#92400e" : "#475569" }}>
                        {m.tagline}
                      </span>
                    </div>
                    <p style={{ margin: "0.4rem 0 0 0", fontSize: "0.78rem", color: "#666", lineHeight: 1.4 }}>{m.highlights}</p>
                  </button>
                );
              })}
            </div>

            <div className="tda-prev-grid-3" style={{ alignItems: "end" }}>
              <div>
                <label style={labelStyle}>Adulti ({numeroAdulti >= 100 ? "100+ → base € 130" : "70–99 → +€ 10 (€ 140)"})</label>
                <input
                  type="number"
                  min={1}
                  style={inputStyle}
                  value={numeroAdulti}
                  onChange={(e) => setNumeroAdulti(Math.max(1, parseInt(e.target.value, 10) || 1))}
                />
              </div>
              <div>
                <label style={labelStyle}>Bambini 3–12 anni (€ 60/cad.)</label>
                <input
                  type="number"
                  min={0}
                  style={inputStyle}
                  value={numeroBambini}
                  onChange={(e) => setNumeroBambini(Math.max(0, parseInt(e.target.value, 10) || 0))}
                />
              </div>
              <div style={{ paddingBottom: "0.7rem" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer", fontWeight: 600, fontSize: "0.88rem", color: "#1e1b18" }}>
                  <input
                    type="checkbox"
                    checked={isSaturday}
                    onChange={(e) => setSaturdayOverride(e.target.checked)}
                  />
                  Supplemento Sabato (+€ 10/adulto)
                </label>
                <div style={{ fontSize: "0.76rem", color: "#8a6a2f", marginTop: "0.2rem" }}>
                  Tariffa calcolata: <strong>{euro(weddingCalc.adultUnitPrice)} / adulto</strong> + IVA
                </div>
              </div>
            </div>

            {/* After Party Sala Tufo opzionale */}
            <div style={{ marginTop: "0.9rem", paddingTop: "0.9rem", borderTop: "1px dashed #ddd" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "0.55rem", cursor: "pointer", fontWeight: 700, fontSize: "0.9rem", color: "#1e1b18" }}>
                <input
                  type="checkbox"
                  checked={afterPartyEnabled}
                  onChange={(e) => setAfterPartyEnabled(e.target.checked)}
                />
                🎧 Aggiungi After Party Sala Tufo (€ 2.500 fino a 50 ospiti)
                <span style={{ fontSize: "0.72rem", fontWeight: 700, background: "#fef3c7", color: "#92400e", padding: "2px 8px", borderRadius: "999px" }}>
                  Extra &gt;50 ospiti: € 30 / € 40
                </span>
              </label>

              {afterPartyEnabled && (
                <div className="tda-prev-grid-2" style={{ marginTop: "0.75rem" }}>
                  <div>
                    <label style={labelStyle}>Ospiti previsti After Party</label>
                    <input
                      type="number"
                      min={1}
                      style={inputStyle}
                      value={afterPartyGuests}
                      onChange={(e) => setAfterPartyGuests(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Tariffa ospite extra oltre i 50</label>
                    <select
                      style={inputStyle}
                      value={afterPartyExtraRate}
                      onChange={(e) => setAfterPartyExtraRate(e.target.value === "40" ? 40 : 30)}
                    >
                      <option value="30">€ 30 / ospite extra (Preventivo Estivo)</option>
                      <option value="40">€ 40 / ospite extra (Tariffario)</option>
                    </select>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", fontWeight: 700, color: "#b45f0c" }}>
                    Subtotale After Party: {euro(weddingCalc.afterPartyTotal)}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Configurazione Eventi Privati / Corporate */
          <div style={{ background: "#faf8f5", padding: "1.2rem", borderRadius: "12px", border: "1px solid #ece7df" }}>
            <div className="tda-prev-grid-4">
              <div>
                <label style={labelStyle}>Modalità Tariffa</label>
                <select
                  style={inputStyle}
                  value={privatePricingMode}
                  onChange={(e) => {
                    const next = e.target.value === "persona" ? "persona" : "corpo";
                    setPrivatePricingMode(next);
                    setPrivateUnitPrice(next === "persona" ? 95 : 7000);
                  }}
                >
                  <option value="corpo">Quota a corpo (forfait)</option>
                  <option value="persona">Tariffa a persona (€/ospite)</option>
                </select>
              </div>
              <div>
                <label style={labelStyle}>
                  {privatePricingMode === "persona" ? "Quota per Adulto (€ netto IVA)" : "Quota Evento a Corpo (€ netto IVA)"}
                </label>
                <input
                  type="number"
                  min={0}
                  style={inputStyle}
                  value={privateUnitPrice}
                  onChange={(e) => setPrivateUnitPrice(parseFloat(e.target.value) || 0)}
                />
              </div>
              <div>
                <label style={labelStyle}>Ospiti Adulti</label>
                <input
                  type="number"
                  min={1}
                  style={inputStyle}
                  value={numeroAdulti}
                  onChange={(e) => setNumeroAdulti(Math.max(1, parseInt(e.target.value, 10) || 1))}
                />
              </div>
              <div>
                <label style={labelStyle}>Bambini 3–12 anni (€ 60/cad.)</label>
                <input
                  type="number"
                  min={0}
                  style={inputStyle}
                  value={numeroBambini}
                  onChange={(e) => setNumeroBambini(Math.max(0, parseInt(e.target.value, 10) || 0))}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Servizi Extra dal Catalogo 129 Voci */}
      <div className="premium-card" style={{ padding: "1.8rem" }}>
        <h2 style={{ borderBottom: "2px solid #e58c2c", paddingBottom: "0.6rem", marginBottom: "1rem", color: "#e58c2c", fontSize: "1.25rem" }}>
          3. Servizi Extra & Personalizzazioni dal Listino
        </h2>
        <p style={{ margin: "0 0 1rem 0", fontSize: "0.86rem", color: "#666" }}>
          La quota ricevimento è già calcolata automaticamente dal listino 2026 qui sopra. Qui puoi aggiungere eventuali servizi extra del catalogo o voci personalizzate.
        </p>

        <ServiceItemsEditor
          items={extraItems}
          numeroOspiti={numeroAdulti}
          onChange={setExtraItems}
        />

        {/* Condizioni & Firma Direzione */}
        <div className="tda-prev-grid-3" style={{ marginTop: "1.5rem", marginBottom: "1rem", paddingTop: "1.2rem", borderTop: "1px solid #eee" }}>
          <div>
            <label style={labelStyle}>Validità Proposta (giorni)</label>
            <input type="number" min={1} style={inputStyle} value={validitaGiorni} onChange={(e) => setValiditaGiorni(parseInt(e.target.value, 10) || 30)} />
          </div>
          <div>
            <label style={labelStyle}>Durata Opzione Data (giorni)</label>
            <input type="number" min={1} style={inputStyle} value={opzioneGiorni} onChange={(e) => setOpzioneGiorni(parseInt(e.target.value, 10) || 7)} />
          </div>
          <div>
            <label style={labelStyle}>Predisposto da (Firma Direzione)</label>
            <input type="text" style={inputStyle} value={predispostoDa} onChange={(e) => setPredispostoDa(e.target.value)} />
          </div>
        </div>

        <div>
          <label style={labelStyle}>Note personalizzate visibili nel Preventivo PDF</label>
          <textarea
            rows={2}
            style={{ ...inputStyle, resize: "vertical" }}
            value={noteProposta}
            onChange={(e) => setNoteProposta(e.target.value)}
            placeholder="Es. Intolleranze lievi da segnalare almeno 10 giorni prima allo Chef (la struttura non dispone di cucina separata per allergie gravi)."
          />
        </div>

        {/* Riepilogo Economico + Ripartizione IVA 40/60 */}
        <div style={{ marginTop: "1.5rem", borderTop: "2px solid #eee", paddingTop: "1.2rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.6rem", color: "#555", fontSize: "1rem" }}>
            <span>Subtotale Voci (al netto IVA):</span>
            <strong>{euro(fiscalSummary.subtotale)}</strong>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", background: "#faf8f5", padding: "0.8rem 1rem", borderRadius: "8px", border: "1px solid #eee" }}>
            <span style={{ color: "#e58c2c", fontWeight: 700, fontSize: "0.95rem" }}>Sconto Riservato (€ netto IVA):</span>
            <input
              type="number"
              min="0"
              value={scontoFisso}
              onChange={(e) => setScontoFisso(parseFloat(e.target.value) || 0)}
              style={{ padding: "0.5rem 0.8rem", border: "1px solid #ddd", borderRadius: "6px", width: "130px", textAlign: "right", fontWeight: 700, fontSize: "1rem", background: "white" }}
            />
          </div>

          {/* Box Ripartizione IVA Trasparente */}
          <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "10px", padding: "1rem 1.2rem", marginBottom: "1rem", fontSize: "0.86rem", color: "#334155" }}>
            <div style={{ fontWeight: 700, color: "#1e293b", marginBottom: "0.5rem" }}>
              ⚖️ Ripartizione Fiscale & IVA (Prezzi al netto IVA)
            </div>
            <div className="tda-prev-grid-2">
              <div>
                <strong>60% Iovino Banqueting S.r.l.</strong> (somministrazione, IVA 10%):
                <div>Netto {euro(fiscalSummary.iovinoNet)} + IVA {euro(fiscalSummary.iovinoIva)} = <strong>{euro(fiscalSummary.iovinoGross)}</strong></div>
              </div>
              <div>
                <strong>40% Santo Stefano S.r.l.</strong> (locazione, IVA 22%):
                <div>Netto {euro(fiscalSummary.santoStefanoNet)} + IVA {euro(fiscalSummary.santoStefanoIva)} = <strong>{euro(fiscalSummary.santoStefanoGross)}</strong></div>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.6rem", background: "#1e1b18", color: "#ffffff", padding: "1.4rem 1.6rem", borderRadius: "12px" }}>
            <div>
              <div style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "1.5px", color: "#f6c177", fontWeight: 700 }}>
                TOTALE PROPOSTA (NETTO IVA)
              </div>
              <div style={{ fontSize: "1.75rem", fontWeight: 800, color: "#ffffff" }}>
                {euro(fiscalSummary.imponibileNetto)} <span style={{ fontSize: "0.9rem", fontWeight: 500, color: "#d6d3d1" }}>+ IVA</span>
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: "0.76rem", color: "#d6d3d1" }}>Totale Lordo stimato IVA inclusa (10% / 22%)</div>
              <div style={{ fontSize: "1.25rem", fontWeight: 700, color: "#f6c177" }}>
                {euro(fiscalSummary.totaleLordo)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div style={{ color: "#991b1b", padding: "1rem", background: "#fee2e2", borderRadius: "8px", border: "1px solid #fecaca" }}>
          {error}
        </div>
      )}

      <div className="no-print" style={{ display: "flex", gap: "0.9rem", flexWrap: "wrap" }}>
        <button
          type="submit"
          disabled={loading}
          style={{
            flex: "1 1 280px",
            padding: "1.1rem 1.5rem",
            background: "#e58c2c",
            color: "#ffffff",
            border: "none",
            borderRadius: "10px",
            fontSize: "1.1rem",
            fontWeight: 700,
            cursor: loading ? "not-allowed" : "pointer",
            boxShadow: "0 6px 20px rgba(229, 140, 44, 0.35)",
          }}
        >
          {loading ? "Salvataggio su Supabase..." : "💾 Salva Proposta & Apri Stampa PDF"}
        </button>
      </div>
    </form>
  );
}
