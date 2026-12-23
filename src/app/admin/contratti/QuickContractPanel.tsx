"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, Loader2, X } from "lucide-react";
import ContractLinkShare from "@/components/ContractLinkShare";
import { filterCrmContacts } from "@/lib/crmSearchHelper";
import { createQuickContract } from "@/app/admin/contratti/quickActions";
import {
  DEFAULT_SEVERE_ALLERGY_CLAUSE_IT,
  ELASTIC_EVENT_PRESETS,
  SEMI_ESCLUSIVA_FORMULE,
  SEMI_ESCLUSIVA_PREZZO,
  ESCLUSIVA_TARIFFA_100_PLUS,
  ESCLUSIVA_TARIFFA_70_99,
  type SemiFormulaKey,
} from "@/lib/contractMeta";

type TipoEvento = "wedding" | "eventi";
type Turno = "pranzo" | "cena";
type TipoEsclusiva = "esclusiva" | "semi_esclusiva";
type TipoCliente = "privato" | "azienda";
type EsclusivaTier = "" | "100" | "70";

const CAPARRA_STANDARD = 1500;
const SECONDO_ACCONTO_STANDARD = 3000;

/** Chiave localStorage dell'autosave continuo del form contratto rapido. */
const DRAFT_KEY = "tda_contract_draft_v1";

/** Snapshot dei campi del form, salvato/recuperato per non perdere bozze interrotte. */
interface ContractDraft {
  tipoEvento: TipoEvento;
  tipoCliente: TipoCliente;
  nome: string;
  cognome: string;
  telefono: string;
  email: string;
  partnerNome: string;
  partnerCognome: string;
  ragioneSociale: string;
  partitaIva: string;
  codiceFiscale: string;
  sdi: string;
  pec: string;
  dataEvento: string;
  turno: Turno;
  tipoEsclusiva: TipoEsclusiva;
  semiFormula: SemiFormulaKey | "";
  esclusivaTier: EsclusivaTier;
  ospitiInput: string;
  prezzoInput: string;
  caparraInput: string | null;
  secondoInput: string | null;
  updatedAt: string;
}

/** Legge una bozza da localStorage, restituendo `null` se assente/vuota/corrotta. */
function readDraft(): ContractDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ContractDraft>;
    if (!parsed || typeof parsed !== "object") return null;
    const hasContent = Boolean(
      parsed.nome || parsed.cognome || parsed.telefono || parsed.email || parsed.dataEvento || parsed.prezzoInput
    );
    if (!hasContent) return null;
    return parsed as ContractDraft;
  } catch {
    return null;
  }
}

const ANTHRACITE = "#1e1b18";
const AMBER = "#e58c2c";
const GOLD = "#c9a24b";
const BORDER = "#e0ddd9";
const CREAM = "#faf8f5";

/** Importo digitato → numero (virgola o punto), con minimo 0. */
function parseAmount(raw: string): number {
  const n = Number(String(raw).replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** "Mario Rossi" → { nome: "Mario", cognome: "Rossi" }; i nomi composti ("A & B") restano interi per verifica manuale. */
function splitNomeCompleto(full: string): { nome: string; cognome: string } {
  const value = full.trim();
  if (!value) return { nome: "", cognome: "" };
  if (/[&]/.test(value)) return { nome: value, cognome: "" };
  const idx = value.indexOf(" ");
  if (idx === -1) return { nome: value, cognome: "" };
  return { nome: value.slice(0, idx), cognome: value.slice(idx + 1).trim() };
}

/**
 * Estrae nome, cognome dello sposo e del partner supportando:
 * 1) Parametri espliciti: nome="Mario Rossi" & partner_nome="Elena Bianchi"
 * 2) Nomi composti congiunti: nome="Mario & Elena" o "Mario e Elena"
 */
function parseSposiParams(nomeParam: string | null, partnerParam: string | null): {
  nome: string;
  cognome: string;
  partnerNome: string;
  partnerCognome: string;
} {
  const explicitPartner = (partnerParam ?? "").trim();
  const rawNome = (nomeParam ?? "").trim();

  let partnerNome = "";
  let partnerCognome = "";
  if (explicitPartner) {
    const s = splitNomeCompleto(explicitPartner);
    partnerNome = s.nome;
    partnerCognome = s.cognome;
  }

  if (!rawNome) {
    return { nome: "", cognome: "", partnerNome, partnerCognome };
  }

  if (!partnerNome && /\s+(?:e|&)\s+/i.test(rawNome)) {
    const parts = rawNome.split(/\s+(?:e|&)\s+/i);
    const s1 = splitNomeCompleto(parts[0]);
    const s2 = splitNomeCompleto(parts[1]);
    return {
      nome: s1.nome,
      cognome: s1.cognome,
      partnerNome: s2.nome,
      partnerCognome: s2.cognome,
    };
  }

  const s1 = splitNomeCompleto(rawNome);
  return {
    nome: s1.nome,
    cognome: s1.cognome,
    partnerNome,
    partnerCognome,
  };
}

interface GeneratedContract {
  absoluteUrl: string;
  qrCodeDataUrl: string;
  preventivo: string;
  whatsappText: string;
  telefono?: string;
  intestatari: string;
  prezzo: number;
}

const euro = (value: number) =>
  new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);

function todayIso(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

const sectionTitle = {
  fontSize: "0.72rem",
  letterSpacing: "0.16em",
  textTransform: "uppercase",
  fontWeight: 700,
  color: "#8a6a2f",
  margin: "0 0 0.8rem 0",
} as const;

const fieldGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: "1rem",
} as const;

function SegmentedButton({
  active,
  onClick,
  children,
  hint,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        flex: "1 1 160px",
        textAlign: "left",
        padding: "0.8rem 1rem",
        borderRadius: "12px",
        cursor: "pointer",
        fontFamily: "inherit",
        border: `1.5px solid ${active ? AMBER : BORDER}`,
        background: active ? "#fff7ed" : "#ffffff",
        color: ANTHRACITE,
        boxShadow: active ? "0 4px 14px rgba(229,140,44,0.18)" : "none",
        transition: "all 0.15s ease",
      }}
    >
      <div style={{ fontWeight: 600, color: active ? "#b45f0c" : ANTHRACITE }}>{children}</div>
      {hint && <div style={{ fontSize: "0.8rem", color: "#6a6764", marginTop: "0.15rem" }}>{hint}</div>}
    </button>
  );
}

const cashRowStyle = (withBorder: boolean) =>
  ({
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "0.8rem 1rem",
    padding: "0.6rem 0",
    borderTop: withBorder ? `1px dashed ${BORDER}` : "none",
  }) as const;

function AmountInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
      <span style={{ fontWeight: 700, color: "#8a6a2f" }}>€</span>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{
          width: 130,
          padding: "0.55rem 0.7rem",
          borderRadius: "10px",
          border: `1.5px solid ${AMBER}`,
          background: "#fff7ed",
          color: ANTHRACITE,
          fontWeight: 700,
          fontSize: "1.05rem",
          textAlign: "right",
          fontVariantNumeric: "tabular-nums",
          fontFamily: "inherit",
        }}
      />
    </div>
  );
}

export interface AvailableClientOption {
  id: string;
  nome: string;
  cognome: string;
  email: string;
  telefono: string;
  partnerNome?: string;
  partnerCognome?: string;
  ragioneSociale?: string;
  codiceFiscale?: string;
  partitaIva?: string;
}

export default function QuickContractPanel({
  availableClients = [],
}: {
  availableClients?: AvailableClientOption[];
}) {
  const searchParams = useSearchParams();

  const hasPrefilledParams = Boolean(
    searchParams.get("nome") ||
      searchParams.get("partner_nome") ||
      searchParams.get("partner") ||
      searchParams.get("telefono") ||
      searchParams.get("email") ||
      searchParams.get("data")
  );
  // Di default parte chiuso. Si apre al click su "Crea Nuovo Contratto" o quando si arriva precompilati da Preventivo/Appuntamento/Calendario/Cliente.
  const [isOpen, setIsOpen] = useState(
    () => searchParams.get("open") === "1" || searchParams.get("open") === "true" || hasPrefilledParams
  );
  const [selectedClientId, setSelectedClientId] = useState<string>(
    () => searchParams.get("clientId") ?? ""
  );
  const [crmSearch, setCrmSearch] = useState("");
  const [showCrmDropdown, setShowCrmDropdown] = useState(false);
  const crmDropdownRef = useRef<HTMLDivElement | null>(null);

  const parsedSposi = useMemo(() => {
    return parseSposiParams(
      searchParams.get("nome"),
      searchParams.get("partner_nome") ?? searchParams.get("partner")
    );
  }, [searchParams]);

  const [tipoEvento, setTipoEvento] = useState<TipoEvento>(() =>
    searchParams.get("tipo_evento") === "eventi" ? "eventi" : "wedding"
  );
  const [sottoTipoEvento, setSottoTipoEvento] = useState<string>(
    () => searchParams.get("sotto_tipo_evento") || "Comunione"
  );
  const [orarioInizio, setOrarioInizio] = useState<string>("13:00");
  const [orarioFine, setOrarioFine] = useState<string>("19:00");
  const [elasticPricingMode, setElasticPricingMode] = useState<"corpo" | "persona">("corpo");
  const [elasticUnitPrice, setElasticUnitPrice] = useState<string>("");
  const [clausolePersonalizzate, setClausolePersonalizzate] = useState<string>("");
  const [includeAllergyClause, setIncludeAllergyClause] = useState<boolean>(true);
  const [clausolaAllergie, setClausolaAllergie] = useState<string>(DEFAULT_SEVERE_ALLERGY_CLAUSE_IT);
  const [tipoCliente, setTipoCliente] = useState<TipoCliente>(() =>
    searchParams.get("tipo_cliente") === "azienda" ? "azienda" : "privato"
  );
  const [nome, setNome] = useState(() => parsedSposi.nome);
  const [cognome, setCognome] = useState(() => searchParams.get("cognome") ?? parsedSposi.cognome);
  const [telefono, setTelefono] = useState(() => searchParams.get("telefono") ?? "");
  const [email, setEmail] = useState(() => searchParams.get("email") ?? "");
  const [partnerNome, setPartnerNome] = useState(() => parsedSposi.partnerNome);
  const [partnerCognome, setPartnerCognome] = useState(
    () => searchParams.get("partner_cognome") ?? parsedSposi.partnerCognome
  );
  const [ragioneSociale, setRagioneSociale] = useState(
    () => searchParams.get("ragione_sociale") ?? ""
  );
  const [partitaIva, setPartitaIva] = useState(() => searchParams.get("partita_iva") ?? "");
  const [codiceFiscale, setCodiceFiscale] = useState("");
  const [sdi, setSdi] = useState("");
  const [pec, setPec] = useState("");
  const [dataEvento, setDataEvento] = useState(() => searchParams.get("data") ?? "");
  const [turno, setTurno] = useState<Turno>(() => (searchParams.get("turno") === "cena" ? "cena" : "pranzo"));
  const [tipoEsclusiva, setTipoEsclusiva] = useState<TipoEsclusiva>(() =>
    searchParams.get("tipo_esclusiva") === "semi_esclusiva" ? "semi_esclusiva" : "esclusiva"
  );
  const [semiFormula, setSemiFormula] = useState<SemiFormulaKey | "">(() => {
    const f = searchParams.get("formula");
    return f === "sala_bianca" || f === "sala_tufo" || f === "evento_in_giardino" ? f : "";
  });
  const [esclusivaTier, setEsclusivaTier] = useState<EsclusivaTier>("");
  const [ospitiInput, setOspitiInput] = useState("");
  const [prezzoInput, setPrezzoInput] = useState(() => {
    const pParam = searchParams.get("prezzo");
    if (pParam && Number(pParam) > 0) return pParam;
    const f = searchParams.get("formula");
    return f === "sala_bianca" || f === "sala_tufo" ? String(SEMI_ESCLUSIVA_PREZZO) : "";
  });
  // null = valore di default (non toccato da Roberto)
  const [caparraInput, setCaparraInput] = useState<string | null>(() => {
    const c = searchParams.get("caparra");
    return c !== null && c !== "" && Number.isFinite(Number(c)) && Number(c) >= 0 ? c : null;
  });
  const [secondoInput, setSecondoInput] = useState<string | null>(null);
  const [opzioneId] = useState(() => searchParams.get("opzione") ?? "");

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<GeneratedContract | null>(null);
  const [recoveredDraft, setRecoveredDraft] = useState<ContractDraft | null>(null);
  const autosaveReadyRef = useRef(false);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (crmDropdownRef.current && !crmDropdownRef.current.contains(e.target as Node)) {
        setShowCrmDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const crmMatches = useMemo(
    () => filterCrmContacts(availableClients, crmSearch, 15),
    [availableClients, crmSearch]
  );

  const selectedClientObj = useMemo(
    () => availableClients.find((item) => item.id === selectedClientId) || null,
    [availableClients, selectedClientId]
  );

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    setShowCrmDropdown(false);
    setCrmSearch("");
    if (!clientId) return;
    const c = availableClients.find((item) => item.id === clientId);
    if (!c) return;
    if (c.ragioneSociale) {
      setTipoCliente("azienda");
      setRagioneSociale(c.ragioneSociale);
    } else {
      setTipoCliente("privato");
    }
    if (c.nome) setNome(c.nome);
    if (c.cognome) setCognome(c.cognome);
    if (c.telefono) setTelefono(c.telefono);
    if (c.email) setEmail(c.email);
    if (c.partnerNome) setPartnerNome(c.partnerNome);
    if (c.partnerCognome) setPartnerCognome(c.partnerCognome);
    if (c.codiceFiscale) setCodiceFiscale(c.codiceFiscale);
    if (c.partitaIva) setPartitaIva(c.partitaIva);
  };

  // Recupero bozza: all'apertura del form, se esiste una bozza non vuota la
  // propone all'utente solo se non stiamo aprendo un cliente specifico tramite URL.
  useEffect(() => {
    if (hasPrefilledParams) return;
    const draft = readDraft();
    if (draft) {
      setRecoveredDraft(draft);
      // Non forziamo l'apertura automatica: il form resta chiuso di default finché l'utente non clicca.
    }
  }, [hasPrefilledParams]);

  // Autosave continuo dei campi: non sovrascrive mai una bozza in attesa di
  // "Ripristina / Scarta" e non scrive nulla finché il form è vuoto.
  useEffect(() => {
    if (!autosaveReadyRef.current) {
      autosaveReadyRef.current = true;
      return;
    }
    if (recoveredDraft) return;
    if (typeof window === "undefined") return;

    const draft: ContractDraft = {
      tipoEvento,
      tipoCliente,
      nome,
      cognome,
      telefono,
      email,
      partnerNome,
      partnerCognome,
      ragioneSociale,
      partitaIva,
      codiceFiscale,
      sdi,
      pec,
      dataEvento,
      turno,
      tipoEsclusiva,
      semiFormula,
      esclusivaTier,
      ospitiInput,
      prezzoInput,
      caparraInput,
      secondoInput,
      updatedAt: new Date().toISOString(),
    };

    const hasContent = Boolean(
      nome || cognome || telefono || email || dataEvento || prezzoInput
    );
    try {
      if (hasContent) window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      else window.localStorage.removeItem(DRAFT_KEY);
    } catch {
      // localStorage non disponibile: l'autosave resta best-effort.
    }
  }, [
    tipoEvento,
    tipoCliente,
    nome,
    cognome,
    telefono,
    email,
    partnerNome,
    partnerCognome,
    ragioneSociale,
    partitaIva,
    codiceFiscale,
    sdi,
    pec,
    dataEvento,
    turno,
    tipoEsclusiva,
    semiFormula,
    esclusivaTier,
    ospitiInput,
    prezzoInput,
    caparraInput,
    secondoInput,
    recoveredDraft,
  ]);

  const isWedding = tipoEvento === "wedding";
  const isAzienda = tipoCliente === "azienda";
  const prezzo = parseAmount(prezzoInput);
  const spazi = semiFormula ? SEMI_ESCLUSIVA_FORMULE[semiFormula].spazi : [];

  const cashflow = useMemo(() => {
    const defaultCaparra = isWedding ? CAPARRA_STANDARD : prezzo > 0 ? Math.min(1000, prezzo) : 1000;
    const caparra = caparraInput === null ? defaultCaparra : parseAmount(caparraInput);
    const secondoAcconto =
      secondoInput === null ? (isWedding ? SECONDO_ACCONTO_STANDARD : 0) : parseAmount(secondoInput);
    const saldo = Math.max(0, prezzo - caparra - secondoAcconto);
    const overflow = prezzo > 0 && caparra + secondoAcconto > prezzo;
    return { caparra, secondoAcconto, saldo, overflow };
  }, [prezzo, caparraInput, secondoInput, isWedding]);

  const selectSemiFormula = (key: SemiFormulaKey) => {
    setSemiFormula(key);
    if (key !== "evento_in_giardino" && isWedding) {
      setPrezzoInput(String(SEMI_ESCLUSIVA_PREZZO));
    }
  };

  const chooseEsclusiva = () => {
    setTipoEsclusiva("esclusiva");
    if (prezzoInput === String(SEMI_ESCLUSIVA_PREZZO)) setPrezzoInput("");
  };

  const applyEsclusivaPricing = (tier: EsclusivaTier, ospiti: string) => {
    const persone = Number(ospiti);
    if (tier && Number.isFinite(persone) && persone > 0) {
      const tariffa = tier === "100" ? ESCLUSIVA_TARIFFA_100_PLUS : ESCLUSIVA_TARIFFA_70_99;
      setPrezzoInput(String(persone * tariffa));
    }
  };

  const selectEsclusivaTier = (tier: Exclude<EsclusivaTier, "">) => {
    const next = esclusivaTier === tier ? "" : tier;
    setEsclusivaTier(next);
    applyEsclusivaPricing(next, ospitiInput);
  };

  const changeOspiti = (value: string) => {
    setOspitiInput(value);
    applyEsclusivaPricing(esclusivaTier, value);
  };

  const resetForm = () => {
    setSelectedClientId("");
    setCrmSearch("");
    setShowCrmDropdown(false);
    setTipoEvento("wedding");
    setSottoTipoEvento("Comunione");
    setOrarioInizio("13:00");
    setOrarioFine("19:00");
    setElasticPricingMode("corpo");
    setElasticUnitPrice("");
    setClausolePersonalizzate("");
    setIncludeAllergyClause(true);
    setClausolaAllergie(DEFAULT_SEVERE_ALLERGY_CLAUSE_IT);
    setTipoCliente("privato");
    setNome("");
    setCognome("");
    setTelefono("");
    setEmail("");
    setPartnerNome("");
    setPartnerCognome("");
    setRagioneSociale("");
    setPartitaIva("");
    setCodiceFiscale("");
    setSdi("");
    setPec("");
    setDataEvento("");
    setTurno("pranzo");
    setTipoEsclusiva("esclusiva");
    setSemiFormula("");
    setEsclusivaTier("");
    setOspitiInput("");
    setPrezzoInput("");
    setCaparraInput(null);
    setSecondoInput(null);
    setError("");
    setResult(null);
  };

  const closePanel = () => {
    resetForm();
    setIsOpen(false);
  };

  /** Ripristina nei campi tutti i valori della bozza recuperata. */
  const restoreDraft = () => {
    const draft = recoveredDraft;
    if (!draft) return;
    if (draft.tipoEvento === "wedding" || draft.tipoEvento === "eventi") setTipoEvento(draft.tipoEvento);
    if (draft.tipoCliente === "privato" || draft.tipoCliente === "azienda") setTipoCliente(draft.tipoCliente);
    setNome(draft.nome ?? "");
    setCognome(draft.cognome ?? "");
    setTelefono(draft.telefono ?? "");
    setEmail(draft.email ?? "");
    setPartnerNome(draft.partnerNome ?? "");
    setPartnerCognome(draft.partnerCognome ?? "");
    setRagioneSociale(draft.ragioneSociale ?? "");
    setPartitaIva(draft.partitaIva ?? "");
    setCodiceFiscale(draft.codiceFiscale ?? "");
    setSdi(draft.sdi ?? "");
    setPec(draft.pec ?? "");
    setDataEvento(draft.dataEvento ?? "");
    if (draft.turno === "pranzo" || draft.turno === "cena") setTurno(draft.turno);
    if (draft.tipoEsclusiva === "esclusiva" || draft.tipoEsclusiva === "semi_esclusiva") {
      setTipoEsclusiva(draft.tipoEsclusiva);
    }
    if (
      draft.semiFormula === "sala_bianca" ||
      draft.semiFormula === "sala_tufo" ||
      draft.semiFormula === "evento_in_giardino"
    ) {
      setSemiFormula(draft.semiFormula);
    } else {
      setSemiFormula("");
    }
    if (draft.esclusivaTier === "100" || draft.esclusivaTier === "70" || draft.esclusivaTier === "") {
      setEsclusivaTier(draft.esclusivaTier);
    }
    setOspitiInput(draft.ospitiInput ?? "");
    setPrezzoInput(draft.prezzoInput ?? "");
    setCaparraInput(draft.caparraInput ?? null);
    setSecondoInput(draft.secondoInput ?? null);
    setRecoveredDraft(null);
  };

  /** Scarta la bozza recuperata e la rimuove da localStorage. */
  const discardDraft = () => {
    setRecoveredDraft(null);
    try {
      window.localStorage.removeItem(DRAFT_KEY);
    } catch {
      // ignore
    }
  };

  const toggleButtonStyle: React.CSSProperties = isOpen
    ? {
        padding: "0.85rem 1.6rem",
        fontSize: "1.05rem",
        fontWeight: 800,
        fontFamily: "inherit",
        borderRadius: "12px",
        border: `1.5px solid ${BORDER}`,
        background: "#f1efec",
        color: ANTHRACITE,
        cursor: "pointer",
        whiteSpace: "nowrap",
      }
    : {
        padding: "0.85rem 1.6rem",
        fontSize: "1.05rem",
        fontWeight: 800,
        fontFamily: "inherit",
        borderRadius: "12px",
        border: "none",
        background: `linear-gradient(135deg, ${AMBER} 0%, #d17a22 100%)`,
        color: "#ffffff",
        cursor: "pointer",
        boxShadow: "0 10px 24px rgba(229,140,44,0.32)",
        whiteSpace: "nowrap",
      };

  const topBar = (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: "1rem",
        marginBottom: "1.5rem",
      }}
    >
      <Link href="/admin" style={{ color: "#666", textDecoration: "none", fontWeight: 600 }}>
        ← Torna alla Dashboard Direzionale
      </Link>
      <button
        type="button"
        onClick={() => setIsOpen((value) => !value)}
        aria-expanded={isOpen}
        style={toggleButtonStyle}
      >
        {isOpen ? "▲ Chiudi Form Contratto" : "➕ Crea Nuovo Contratto"}
      </button>
    </div>
  );

  const validate = (): string => {
    if (!dataEvento) return "Seleziona la data dell'evento.";
    if (tipoEsclusiva === "semi_esclusiva" && !semiFormula) {
      return "Per la formula semi-esclusiva scegli Sala Bianca, Sala Tufo oppure Evento in giardino.";
    }
    if (isAzienda && ragioneSociale.trim().length === 0 && (nome.trim() || cognome.trim())) {
      return "Inserisci la Ragione Sociale dell'azienda.";
    }
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) {
      return "Inserisci un indirizzo email valido.";
    }
    if (!isWedding && !(prezzo > 0)) {
      return "Per gli eventi privati inserisci il prezzo concordato.";
    }
    if (prezzo > 0 && cashflow.overflow) {
      return "La somma di caparra e 2° acconto supera il prezzo: correggi gli importi.";
    }
    return "";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setError("");
    setIsLoading(true);

    try {
      const finalNome = nome.trim() || (isWedding ? "Sposi TDA" : "Cliente TDA");
      const finalCognome = cognome.trim();

      const res = await createQuickContract({
        clientId: selectedClientId || undefined,
        nome: finalNome,
        cognome: finalCognome,
        telefono: telefono.trim(),
        email: email.trim(),
        partnerNome: isWedding && !isAzienda ? partnerNome.trim() : undefined,
        partnerCognome: isWedding && !isAzienda ? partnerCognome.trim() : undefined,
        tipoEvento,
        sottoTipoEvento: !isWedding ? sottoTipoEvento.trim() || "Evento Privato" : "Matrimonio",
        dataEvento,
        turno,
        orarioInizio: !isWedding ? orarioInizio : undefined,
        orarioFine: !isWedding ? orarioFine : undefined,
        numeroOspiti: Number(ospitiInput) || undefined,
        tipoEsclusiva,
        spaziRiservati: tipoEsclusiva === "semi_esclusiva" ? spazi : [],
        prezzo: prezzo > 0 ? prezzo : 0,
        clausolePersonalizzate: !isWedding ? clausolePersonalizzate.trim() : undefined,
        clausolaAllergie: includeAllergyClause ? clausolaAllergie.trim() : undefined,
        tipoCliente,
        ragioneSociale: isAzienda && ragioneSociale.trim() ? ragioneSociale.trim() : undefined,
        partitaIva: isAzienda && partitaIva.trim() ? partitaIva.trim() : undefined,
        codiceFiscale: codiceFiscale.trim() ? codiceFiscale.trim() : undefined,
        sdi: isAzienda && sdi.trim() ? sdi.trim() : undefined,
        pec: isAzienda && pec.trim() ? pec.trim() : undefined,
        caparraPersonalizzata: cashflow.caparra,
        secondoAccontoPersonalizzato: cashflow.secondoAcconto,
        opzioneDaConvertireId: opzioneId || undefined,
      });

      if (!res.success) {
        setError(res.error || "Impossibile generare il contratto. Riprova.");
        return;
      }

      const referente = [nome.trim(), cognome.trim()].filter(Boolean).join(" ") || "Cliente (Self-Service)";
      const intestatari = isAzienda && ragioneSociale.trim()
        ? `${ragioneSociale.trim()} (rif. ${referente})`
        : isWedding && partnerNome.trim()
          ? `${referente} & ${partnerNome.trim()} ${partnerCognome.trim()}`
          : referente;

      // Contratto generato con successo: la bozza non serve più.
      try {
        window.localStorage.removeItem(DRAFT_KEY);
      } catch {
        // ignore
      }
      setRecoveredDraft(null);

      setResult({
        absoluteUrl: res.absoluteUrl,
        qrCodeDataUrl: res.qrCodeDataUrl,
        preventivo: res.preventivo,
        whatsappText: res.whatsappText,
        telefono: telefono.trim(),
        intestatari,
        prezzo,
      });
    } catch (err) {
      console.error("Errore generazione contratto rapido:", err);
      setError("Errore di connessione durante la generazione del contratto. Riprova tra qualche istante.");
    } finally {
      setIsLoading(false);
    }
  };

  if (result) {
    return (
      <>
        {topBar}
        <ContractLinkShare
          url={result.absoluteUrl}
          qrCodeDataUrl={result.qrCodeDataUrl}
          preventivo={result.preventivo}
          whatsappText={result.whatsappText}
          telefono={result.telefono}
          intestatari={result.intestatari}
          prezzo={result.prezzo}
          onClose={closePanel}
        />
      </>
    );
  }

  return (
    <>
      {topBar}
      {isOpen && (
        <form
          onSubmit={handleSubmit}
          noValidate
          aria-busy={isLoading}
          style={{
            background: "#ffffff",
            borderRadius: "18px",
            border: `1px solid ${BORDER}`,
            boxShadow: "0 18px 50px rgba(30,27,24,0.08)",
            overflow: "hidden",
            marginBottom: "2rem",
          }}
        >
      <header
        style={{
          background: `linear-gradient(135deg, ${ANTHRACITE} 0%, #2e2924 100%)`,
          padding: "1.4rem 1.8rem",
          borderBottom: `3px solid ${GOLD}`,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
          <div>
            <div
              style={{ fontSize: "0.7rem", letterSpacing: "0.18em", textTransform: "uppercase", color: GOLD, fontWeight: 600 }}
            >
              Accordo diretto · Canale B
            </div>
            <h1
              style={{
                margin: "0.15rem 0 0 0",
                textAlign: "left",
                fontFamily: "Georgia, 'Times New Roman', serif",
                fontWeight: 400,
                fontSize: "1.7rem",
                color: "#ffffff",
              }}
            >
              Contratto Rapido
            </h1>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Chiudi form contratto rapido"
            style={{
              background: "rgba(255,255,255,0.1)",
              border: "1px solid rgba(255,255,255,0.25)",
              color: "#ffffff",
              borderRadius: "10px",
              padding: "0.45rem 0.8rem",
              fontFamily: "inherit",
              fontSize: "0.82rem",
              fontWeight: 600,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            ✖ Chiudi Form
          </button>
        </div>
        <p style={{ margin: "0.3rem 0 0 0", color: "#bdb5aa", fontSize: "0.95rem" }}>
          Compila i dati concordati con gli sposi: il contratto, il link di firma e il QR Code si generano in un solo passaggio.
        </p>
      </header>

      <div style={{ padding: "1.8rem", background: CREAM, display: "grid", gap: "1.8rem" }}>
        {recoveredDraft && (
          <div
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "1rem",
              flexWrap: "wrap",
              padding: "0.9rem 1.1rem",
              borderRadius: "12px",
              background: "#fffbeb",
              border: `1px solid ${AMBER}`,
              color: "#92400e",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "0.15rem" }}>
              <strong style={{ fontSize: "0.98rem" }}>💾 Bozza non completata recuperata</strong>
              <span style={{ fontSize: "0.86rem" }}>
                {[recoveredDraft.nome, recoveredDraft.cognome].filter(Boolean).join(" ") || "Cliente senza nome"}
                {recoveredDraft.partnerNome ? ` & ${recoveredDraft.partnerNome}` : ""}
                {recoveredDraft.dataEvento ? ` · evento del ${recoveredDraft.dataEvento}` : ""}
              </span>
            </div>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={restoreDraft}
                style={{
                  padding: "0.5rem 0.95rem",
                  borderRadius: "10px",
                  border: "none",
                  background: `linear-gradient(135deg, ${AMBER} 0%, #d17a22 100%)`,
                  color: "#ffffff",
                  fontFamily: "inherit",
                  fontSize: "0.86rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                ↩️ Ripristina Bozza
              </button>
              <button
                type="button"
                onClick={discardDraft}
                style={{
                  padding: "0.5rem 0.95rem",
                  borderRadius: "10px",
                  border: `1px solid ${BORDER}`,
                  background: "#ffffff",
                  color: ANTHRACITE,
                  fontFamily: "inherit",
                  fontSize: "0.86rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                🗑️ Scarta Bozza
              </button>
            </div>
          </div>
        )}

        {opzioneId && (
          <div
            style={{
              padding: "0.8rem 1rem",
              borderRadius: "12px",
              background: "#fff7ed",
              border: `1px solid ${AMBER}`,
              color: "#92400e",
              fontSize: "0.9rem",
              fontWeight: 600,
            }}
          >
            ⚡ Stai formalizzando un&apos;opzione rapida: i dati di contatto, la data e la formula sono precompilati.
            Verifica nome e cognome, poi inserisci il prezzo concordato.
          </div>
        )}

        {availableClients.length > 0 && (
          <section
            style={{
              background: "#ffffff",
              padding: "1.1rem 1.3rem",
              borderRadius: "14px",
              border: `1.5px solid ${GOLD}`,
              boxShadow: "0 4px 14px rgba(201,162,75,0.12)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.5rem" }}>
              <h3 style={{ ...sectionTitle, margin: 0, color: "#92400e" }}>
                👤 Aggancia Lead CRM / Google Calendar (Opzionale)
              </h3>
              {selectedClientId && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClientId("");
                    setCrmSearch("");
                    setShowCrmDropdown(false);
                    setNome("");
                    setCognome("");
                    setTelefono("");
                    setEmail("");
                    setPartnerNome("");
                    setPartnerCognome("");
                    setRagioneSociale("");
                  }}
                  style={{ fontSize: "0.78rem", color: "#666", background: "none", border: "none", cursor: "pointer", textDecoration: "underline" }}
                >
                  ✕ Scollega Lead
                </button>
              )}
            </div>
            <p style={{ margin: "0 0 0.8rem 0", fontSize: "0.85rem", color: "#6a6764" }}>
              Cerca per nome, cognome, partner, numero di telefono o email ({availableClients.length} contatti CRM): precompila i dati e collega il contratto senza duplicare la scheda cliente.
            </p>

            {selectedClientObj && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                  padding: "0.65rem 0.9rem",
                  marginBottom: "0.65rem",
                  borderRadius: "10px",
                  background: "#ecfdf5",
                  border: "1px solid #a7f3d0",
                  color: "#065f46",
                  fontSize: "0.84rem",
                }}
              >
                <div>
                  <strong>
                    ✅ Lead collegato:{" "}
                    {selectedClientObj.ragioneSociale ||
                      `${selectedClientObj.nome} ${selectedClientObj.cognome}`.trim() ||
                      selectedClientObj.email ||
                      selectedClientObj.telefono}
                  </strong>
                  <span style={{ marginLeft: "0.5rem", fontSize: "0.78rem", opacity: 0.9 }}>
                    {[selectedClientObj.telefono, selectedClientObj.email].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <span style={{ fontSize: "0.72rem", fontWeight: 700, padding: "0.15rem 0.5rem", borderRadius: "999px", background: "#d1fae5" }}>
                  ID CRM Collegato
                </span>
              </div>
            )}

            <div ref={crmDropdownRef} style={{ position: "relative" }}>
              <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                <input
                  type="text"
                  value={crmSearch}
                  onFocus={() => setShowCrmDropdown(true)}
                  onChange={(e) => {
                    setCrmSearch(e.target.value);
                    setShowCrmDropdown(true);
                  }}
                  placeholder="🔍 Cerca cliente CRM per nome, telefono o email..."
                  aria-label="Cerca cliente CRM"
                  style={{
                    width: "100%",
                    padding: "0.75rem 2.4rem 0.75rem 1rem",
                    borderRadius: "10px",
                    border: `1.5px solid ${BORDER}`,
                    background: "#faf8f5",
                    fontSize: "0.95rem",
                    fontWeight: 500,
                    color: ANTHRACITE,
                    fontFamily: "inherit",
                    boxSizing: "border-box",
                  }}
                />
                {crmSearch && (
                  <button
                    type="button"
                    onClick={() => setCrmSearch("")}
                    aria-label="Pulisci ricerca CRM"
                    style={{
                      position: "absolute",
                      right: "0.65rem",
                      background: "transparent",
                      border: "none",
                      cursor: "pointer",
                      color: "#78716c",
                      fontWeight: 700,
                      fontSize: "0.9rem",
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>

              {showCrmDropdown && (
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: "calc(100% + 4px)",
                    zIndex: 50,
                    background: "#ffffff",
                    border: `1px solid ${BORDER}`,
                    borderRadius: "10px",
                    boxShadow: "0 12px 32px rgba(0,0,0,0.14)",
                    maxHeight: "260px",
                    overflowY: "auto",
                  }}
                >
                  <div
                    style={{
                      padding: "0.45rem 0.85rem",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      color: "#78716c",
                      background: "#faf8f5",
                      borderBottom: "1px solid #f0ece6",
                    }}
                  >
                    {crmMatches.totalMatches === 0
                      ? `Nessun contatto trovato per "${crmSearch}"`
                      : `Mostrati ${crmMatches.matches.length} di ${crmMatches.totalMatches} contatti CRM`}
                  </div>
                  {crmMatches.matches.map((c) => {
                    const label =
                      c.ragioneSociale ||
                      `${c.nome} ${c.cognome}`.trim() ||
                      c.email ||
                      c.telefono ||
                      "Contatto senza nome";
                    const partnerTxt = [c.partnerNome, c.partnerCognome].filter(Boolean).join(" ").trim();
                    const details = [c.telefono, c.email].filter(Boolean).join(" · ");
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectClient(c.id)}
                        style={{
                          width: "100%",
                          textAlign: "left",
                          padding: "0.65rem 0.9rem",
                          background: c.id === selectedClientId ? "#fffbeb" : "#ffffff",
                          border: "none",
                          borderBottom: "1px solid #f5f2ec",
                          cursor: "pointer",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "0.5rem",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: "0.88rem", color: "#1c1917" }}>
                            {label}
                            {partnerTxt && (
                              <span style={{ fontWeight: 500, color: "#78716c" }}> &amp; {partnerTxt}</span>
                            )}
                          </div>
                          {details && (
                            <div style={{ fontSize: "0.76rem", color: "#57534e", marginTop: "0.15rem" }}>
                              {details}
                            </div>
                          )}
                        </div>
                        <span style={{ fontSize: "0.72rem", color: "#92400e", fontWeight: 700, flexShrink: 0 }}>
                          Seleziona
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        <section>
          <h3 style={sectionTitle}>Tipo di cliente</h3>
          <div style={{ display: "flex", gap: "0.8rem", flexWrap: "wrap" }}>
            <SegmentedButton active={!isAzienda} onClick={() => setTipoCliente("privato")} hint="Persona fisica">
              👤 Privato
            </SegmentedButton>
            <SegmentedButton
              active={isAzienda}
              onClick={() => setTipoCliente("azienda")}
              hint="Ragione sociale, P.IVA, SDI / PEC"
            >
              🏢 Azienda
            </SegmentedButton>
          </div>
        </section>

        <section>
          <h3 style={sectionTitle}>Tipo di evento</h3>
          <div style={{ display: "flex", gap: "0.8rem", flexWrap: "wrap" }}>
            <SegmentedButton active={isWedding} onClick={() => setTipoEvento("wedding")} hint="Ricevimento di matrimonio">
              💍 Wedding
            </SegmentedButton>
            <SegmentedButton active={!isWedding} onClick={() => setTipoEvento("eventi")} hint="Eventi privati e aziendali">
              🥂 Eventi
            </SegmentedButton>
          </div>
        </section>

        {isAzienda && (
          <section>
            <h3 style={sectionTitle}>Dati aziendali</h3>
            <div style={fieldGrid}>
              <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                <label htmlFor="qc-ragione-sociale">Ragione Sociale *</label>
                <input
                  id="qc-ragione-sociale"
                  type="text"
                  autoComplete="organization"
                  value={ragioneSociale}
                  onChange={(e) => setRagioneSociale(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label htmlFor="qc-piva">Partita IVA</label>
                <input id="qc-piva" type="text" inputMode="numeric" value={partitaIva} onChange={(e) => setPartitaIva(e.target.value)} />
              </div>
              <div className="form-group">
                <label htmlFor="qc-cf">Codice Fiscale</label>
                <input id="qc-cf" type="text" value={codiceFiscale} onChange={(e) => setCodiceFiscale(e.target.value.toUpperCase())} />
              </div>
              <div className="form-group">
                <label htmlFor="qc-sdi">Codice SDI</label>
                <input id="qc-sdi" type="text" maxLength={7} value={sdi} onChange={(e) => setSdi(e.target.value.toUpperCase())} />
              </div>
              <div className="form-group">
                <label htmlFor="qc-pec">PEC</label>
                <input id="qc-pec" type="email" value={pec} onChange={(e) => setPec(e.target.value)} />
              </div>
            </div>
          </section>
        )}

        <section>
          <h3 style={sectionTitle}>
            {isAzienda ? "Referente (legale rappresentante)" : isWedding ? "Intestatario del contratto (o vuoto per Self-Service)" : "Cliente"}
          </h3>
          <div style={fieldGrid}>
            <div className="form-group">
              <label htmlFor="qc-nome">{isAzienda ? "Nome referente" : "Nome (opzionale se Self-Service)"}</label>
              <input id="qc-nome" type="text" autoComplete="given-name" placeholder="Es. Mario" value={nome} onChange={(e) => setNome(e.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="qc-cognome">{isAzienda ? "Cognome referente" : "Cognome (opzionale se Self-Service)"}</label>
              <input id="qc-cognome" type="text" autoComplete="family-name" placeholder="Es. Rossi" value={cognome} onChange={(e) => setCognome(e.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="qc-telefono">Telefono</label>
              <input
                id="qc-telefono"
                type="text"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+39 333 1234567"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label htmlFor="qc-email">Email</label>
              <input id="qc-email" type="email" autoComplete="email" placeholder="mario.rossi@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
        </section>

        {isWedding && !isAzienda && (
          <section>
            <h3 style={sectionTitle}>Partner (opzionale se compilato dagli sposi)</h3>
            <div style={fieldGrid}>
              <div className="form-group">
                <label htmlFor="qc-partner-nome">Nome partner</label>
                <input id="qc-partner-nome" type="text" placeholder="Es. Elena" value={partnerNome} onChange={(e) => setPartnerNome(e.target.value)} />
              </div>
              <div className="form-group">
                <label htmlFor="qc-partner-cognome">Cognome partner</label>
                <input id="qc-partner-cognome" type="text" placeholder="Es. Bianchi" value={partnerCognome} onChange={(e) => setPartnerCognome(e.target.value)} />
              </div>
            </div>
          </section>
        )}

        <section>
          <h3 style={sectionTitle}>Data e turno</h3>
          <div style={fieldGrid}>
            <div className="form-group">
              <label htmlFor="qc-data">Data evento *</label>
              <input id="qc-data" type="date" min={todayIso()} value={dataEvento} onChange={(e) => setDataEvento(e.target.value)} />
            </div>
            <div className="form-group">
              <label>Turno *</label>
              <div style={{ display: "flex", gap: "0.6rem" }}>
                <SegmentedButton active={turno === "pranzo"} onClick={() => setTurno("pranzo")}>
                  ☀️ Pranzo
                </SegmentedButton>
                <SegmentedButton active={turno === "cena"} onClick={() => setTurno("cena")}>
                  🌙 Cena
                </SegmentedButton>
              </div>
            </div>
          </div>
        </section>

        <section>
          <h3 style={sectionTitle}>Formula di concessione</h3>
          <div style={{ display: "flex", gap: "0.8rem", flexWrap: "wrap" }}>
            <SegmentedButton
              active={tipoEsclusiva === "esclusiva"}
              onClick={chooseEsclusiva}
              hint="Intera location, intera giornata"
            >
              Esclusiva
            </SegmentedButton>
            <SegmentedButton
              active={tipoEsclusiva === "semi_esclusiva" && semiFormula !== "evento_in_giardino"}
              onClick={() => {
                setTipoEsclusiva("semi_esclusiva");
                if (semiFormula === "evento_in_giardino") setSemiFormula("");
              }}
              hint="Un turno, una sala e i relativi giardini"
            >
              Semi-esclusiva
            </SegmentedButton>
            {!isWedding && (
              <SegmentedButton
                active={tipoEsclusiva === "semi_esclusiva" && semiFormula === "evento_in_giardino"}
                onClick={() => {
                  setTipoEsclusiva("semi_esclusiva");
                  selectSemiFormula("evento_in_giardino");
                }}
                hint="Non esclusivo · fino a 3 eventi nei giardini"
              >
                🌿 Evento in giardino
              </SegmentedButton>
            )}
          </div>

          {tipoEsclusiva === "semi_esclusiva" && (
            <div style={{ marginTop: "1rem" }}>
              <div style={{ fontSize: "0.9rem", fontWeight: 500, marginBottom: "0.5rem" }}>Formula spazi *</div>
              <div style={{ display: "flex", gap: "0.8rem", flexWrap: "wrap" }}>
                <SegmentedButton
                  active={semiFormula === "sala_bianca"}
                  onClick={() => selectSemiFormula("sala_bianca")}
                  hint={`${SEMI_ESCLUSIVA_FORMULE.sala_bianca.giardino}${isWedding ? " · € 7.000 fisse" : " · tariffa libera"}`}
                >
                  🏛️ Sala Bianca e relativi giardini
                </SegmentedButton>
                <SegmentedButton
                  active={semiFormula === "sala_tufo"}
                  onClick={() => selectSemiFormula("sala_tufo")}
                  hint={`${SEMI_ESCLUSIVA_FORMULE.sala_tufo.giardino}${isWedding ? " · € 7.000 fisse" : " · tariffa libera"}`}
                >
                  🏛️ Sala Tufo e relativi giardini
                </SegmentedButton>
                {!isWedding && (
                  <SegmentedButton
                    active={semiFormula === "evento_in_giardino"}
                    onClick={() => selectSemiFormula("evento_in_giardino")}
                    hint="Non esclusivo · fino a 3 eventi nei giardini"
                  >
                    🌿 Evento in giardino
                  </SegmentedButton>
                )}
              </div>
            </div>
          )}

          {/* Modalità Contratto Eventi Elastico (Comunioni, Battesimi, Lauree, Aziendali) */}
          {!isWedding && (
            <div
              style={{
                marginTop: "1.1rem",
                padding: "1.1rem 1.25rem",
                borderRadius: "12px",
                background: "#fffbeb",
                border: "1.5px solid #fcd34d",
              }}
            >
              <div style={{ fontSize: "0.8rem", fontWeight: 800, color: "#92400e", letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: "0.75rem" }}>
                ✨ Modalità Contratto Eventi Elastico (modificabile al volo)
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "0.8rem" }}>
                {ELASTIC_EVENT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSottoTipoEvento(preset)}
                    style={{
                      padding: "0.3rem 0.7rem",
                      borderRadius: "999px",
                      border: `1px solid ${sottoTipoEvento === preset ? AMBER : BORDER}`,
                      background: sottoTipoEvento === preset ? AMBER : "#fff",
                      color: sottoTipoEvento === preset ? "#fff" : ANTHRACITE,
                      fontSize: "0.78rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div style={fieldGrid}>
                <div className="form-group">
                  <label htmlFor="qc-sottotipo">Titolo / Occasione Evento *</label>
                  <input
                    id="qc-sottotipo"
                    type="text"
                    value={sottoTipoEvento}
                    onChange={(e) => setSottoTipoEvento(e.target.value)}
                    placeholder="Es. Comunione, Battesimo, Cena Aziendale..."
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="qc-ora-inizio">Orario inizio</label>
                  <input id="qc-ora-inizio" type="time" value={orarioInizio} onChange={(e) => setOrarioInizio(e.target.value)} />
                </div>
                <div className="form-group">
                  <label htmlFor="qc-ora-fine">Orario fine</label>
                  <input id="qc-ora-fine" type="time" value={orarioFine} onChange={(e) => setOrarioFine(e.target.value)} />
                </div>
              </div>

              <div style={{ ...fieldGrid, marginTop: "0.6rem" }}>
                <div className="form-group">
                  <label>Calcolo prezzo elastico</label>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <SegmentedButton active={elasticPricingMode === "corpo"} onClick={() => setElasticPricingMode("corpo")}>
                      A corpo
                    </SegmentedButton>
                    <SegmentedButton active={elasticPricingMode === "persona"} onClick={() => setElasticPricingMode("persona")}>
                      A persona
                    </SegmentedButton>
                  </div>
                </div>
                <div className="form-group">
                  <label htmlFor="qc-elastic-ospiti">Numero ospiti indicativo</label>
                  <input
                    id="qc-elastic-ospiti"
                    type="number"
                    min={1}
                    value={ospitiInput}
                    placeholder="Es. 60"
                    onChange={(e) => {
                      setOspitiInput(e.target.value);
                      if (elasticPricingMode === "persona") {
                        const tot = (Number(e.target.value) || 0) * (Number(elasticUnitPrice) || 0);
                        if (tot > 0) setPrezzoInput(String(tot));
                      }
                    }}
                  />
                </div>
                {elasticPricingMode === "persona" && (
                  <div className="form-group">
                    <label htmlFor="qc-elastic-unit">Quota per persona (€)</label>
                    <input
                      id="qc-elastic-unit"
                      type="number"
                      min={0}
                      value={elasticUnitPrice}
                      placeholder="Es. 85"
                      onChange={(e) => {
                        setElasticUnitPrice(e.target.value);
                        const tot = (Number(ospitiInput) || 0) * (Number(e.target.value) || 0);
                        if (tot > 0) setPrezzoInput(String(tot));
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="form-group" style={{ marginTop: "0.7rem" }}>
                <label htmlFor="qc-clausole-custom">Note / Clausole Particolari Concordate (inserite nel contratto & PDF)</label>
                <textarea
                  id="qc-clausole-custom"
                  rows={2}
                  value={clausolePersonalizzate}
                  onChange={(e) => setClausolePersonalizzate(e.target.value)}
                  placeholder="Es. Buffet in giardino fino alle 23:00, torta esterna a carico cliente, open bar incluso..."
                  style={{ width: "100%", padding: "0.65rem", borderRadius: "8px", border: `1px solid ${BORDER}`, fontFamily: "inherit" }}
                />
              </div>
            </div>
          )}

          {tipoEsclusiva === "esclusiva" && (
            <div style={{ marginTop: "1rem" }}>
              <div style={{ fontSize: "0.9rem", fontWeight: 500, marginBottom: "0.5rem" }}>
                Tariffa base suggerita (+ IVA a persona)
              </div>
              <div style={{ display: "flex", gap: "0.8rem", flexWrap: "wrap" }}>
                <SegmentedButton active={esclusivaTier === "100"} onClick={() => selectEsclusivaTier("100")}>
                  ≥ 100 persone (€{ESCLUSIVA_TARIFFA_100_PLUS}/persona base)
                </SegmentedButton>
                <SegmentedButton active={esclusivaTier === "70"} onClick={() => selectEsclusivaTier("70")}>
                  70-99 persone (€{ESCLUSIVA_TARIFFA_70_99}/persona base)
                </SegmentedButton>
              </div>
              {esclusivaTier && (
                <div className="form-group" style={{ maxWidth: 320, marginTop: "0.9rem" }}>
                  <label htmlFor="qc-ospiti">
                    Numero ospiti {esclusivaTier === "100" ? "(minimo 100)" : "(da 70 a 99)"}
                  </label>
                  <input
                    id="qc-ospiti"
                    type="number"
                    inputMode="numeric"
                    min={esclusivaTier === "100" ? 100 : 70}
                    max={esclusivaTier === "100" ? undefined : 99}
                    placeholder="Calcola il prezzo in automatico"
                    value={ospitiInput}
                    onChange={(e) => changeOspiti(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}
        </section>

        <section>
          <h3 style={sectionTitle}>Condizioni economiche</h3>
          <div className="form-group" style={{ maxWidth: 420 }}>
            <label htmlFor="qc-prezzo">
              {isWedding ? "Prezzo concordato (€) — opzionale (lascia vuoto per Tariffa Base Scalare)" : "Prezzo concordato (€) *"}
            </label>
            <input
              id="qc-prezzo"
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              placeholder={isWedding ? "Vuoto = Tariffa Scalare (€ 130/ospite 100+)" : "Es. 7000"}
              value={prezzoInput}
              onChange={(e) => setPrezzoInput(e.target.value)}
            />
            {isWedding && !prezzoInput && (
              <div style={{ fontSize: "0.82rem", color: "#6a6764", marginTop: "0.35rem" }}>
                💡 <strong>Tariffa Scalare Dinamica:</strong> la coppia blocca la data con la caparra di € 1.500; il saldo sarà calcolato sul numero effettivo di ospiti comunicato a 10 gg dall&apos;evento.
              </div>
            )}
          </div>

          <div
            style={{
              marginTop: "1.2rem",
              background: "#ffffff",
              border: `1px solid ${BORDER}`,
              borderLeft: `4px solid ${GOLD}`,
              borderRadius: "12px",
              padding: "1rem 1.2rem",
            }}
          >
            <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "#8a6a2f", marginBottom: "0.6rem", letterSpacing: "0.04em" }}>
              Ripartizione Pagamenti (importi modificabili)
            </div>

            <div style={cashRowStyle(false)}>
              <div style={{ flex: "1 1 220px" }}>
                <label htmlFor="qc-caparra" style={{ fontWeight: 600, color: ANTHRACITE }}>
                  Caparra confirmatoria (1° acconto)
                </label>
                <div style={{ fontSize: "0.8rem", color: "#6a6764" }}>Alla firma · bonifico a Santo Stefano S.r.l.</div>
              </div>
              <AmountInput
                id="qc-caparra"
                value={caparraInput ?? String(CAPARRA_STANDARD)}
                onChange={setCaparraInput}
              />
            </div>

            <div style={cashRowStyle(true)}>
              <div style={{ flex: "1 1 220px" }}>
                <label htmlFor="qc-secondo" style={{ fontWeight: 600, color: ANTHRACITE }}>
                  2° Acconto (a -6 mesi dall&apos;evento)
                </label>
                <div style={{ fontSize: "0.8rem", color: "#6a6764" }}>Destinato a Iovino Banqueting S.r.l.</div>
              </div>
              <AmountInput
                id="qc-secondo"
                value={secondoInput ?? String(isWedding ? SECONDO_ACCONTO_STANDARD : 0)}
                onChange={setSecondoInput}
              />
            </div>

            <div style={cashRowStyle(true)}>
              <div style={{ flex: "1 1 220px" }}>
                <div style={{ fontWeight: 600, color: ANTHRACITE }}>Saldo all&apos;evento</div>
                <div style={{ fontSize: "0.8rem", color: "#6a6764" }}>Prezzo − caparra − 2° acconto (ricalcolo immediato)</div>
              </div>
              <div
                style={{
                  fontWeight: 700,
                  fontSize: "1.15rem",
                  color: cashflow.overflow ? "#b91c1c" : "#b45f0c",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {euro(cashflow.saldo)}
              </div>
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                borderTop: `2px solid ${ANTHRACITE}`,
                marginTop: "0.4rem",
                paddingTop: "0.7rem",
                fontWeight: 700,
              }}
            >
              <span>Totale concordato</span>
              <span style={{ fontVariantNumeric: "tabular-nums" }}>{euro(prezzo)}</span>
            </div>

            {cashflow.overflow && (
              <div role="alert" style={{ marginTop: "0.6rem", fontSize: "0.82rem", fontWeight: 600, color: "#b91c1c" }}>
                ⚠️ La somma di caparra e 2° acconto supera il prezzo concordato.
              </div>
            )}

            <div style={{ marginTop: "0.8rem", paddingTop: "0.6rem", borderTop: `1px solid ${BORDER}`, fontSize: "0.78rem", color: "#6a6764", lineHeight: 1.4 }}>
              💡 <strong>Nota per Roberto:</strong> La caparra e il saldo location vanno al <strong>100% a Santo Stefano S.r.l.</strong>; il 2° acconto a -6 mesi è destinato a <strong>Iovino Banqueting S.r.l.</strong>
            </div>
          </div>

          {/* Box Clausola Allergie Alimentari Gravi (Art. 4-ter — editabile da Direzione) */}
          <div
            style={{
              marginTop: "1.1rem",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              borderRadius: "12px",
              padding: "1rem 1.2rem",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.55rem" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 700, fontSize: "0.88rem", color: "#991b1b", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={includeAllergyClause}
                  onChange={(e) => setIncludeAllergyClause(e.target.checked)}
                />
                🛡️ Includi Art. 4-ter — Clausola Esclusione Allergie Alimentari Gravi & Contaminazioni
              </label>
              <span style={{ fontSize: "0.72rem", fontWeight: 700, background: "#fee2e2", color: "#991b1b", padding: "2px 8px", borderRadius: "999px" }}>
                Modificabile · Bozza Direzione
              </span>
            </div>
            {includeAllergyClause && (
              <textarea
                rows={3}
                value={clausolaAllergie}
                onChange={(e) => setClausolaAllergie(e.target.value)}
                style={{
                  width: "100%",
                  padding: "0.65rem 0.8rem",
                  borderRadius: "8px",
                  border: "1px solid #fca5a5",
                  fontSize: "0.82rem",
                  lineHeight: 1.45,
                  color: "#450a0a",
                  background: "#fff",
                  fontFamily: "inherit",
                  boxSizing: "border-box",
                }}
              />
            )}
          </div>
        </section>

        {error && (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.7rem",
              padding: "0.9rem 1rem",
              borderRadius: "12px",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#991b1b",
            }}
          >
            <AlertTriangle size={20} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ flex: 1, fontWeight: 500 }}>{error}</div>
            <button
              type="button"
              onClick={() => setError("")}
              aria-label="Chiudi avviso"
              style={{ background: "none", border: "none", color: "#991b1b", cursor: "pointer", display: "flex", padding: 2 }}
            >
              <X size={18} />
            </button>
          </div>
        )}

        <button
          type="submit"
          disabled={isLoading}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "0.7rem",
            width: "100%",
            padding: "1.1rem 1.5rem",
            border: "none",
            borderRadius: "14px",
            fontFamily: "inherit",
            fontSize: "1.1rem",
            fontWeight: 600,
            color: "#ffffff",
            cursor: isLoading ? "wait" : "pointer",
            opacity: isLoading ? 0.8 : 1,
            background: `linear-gradient(135deg, ${AMBER} 0%, #d17a22 100%)`,
            boxShadow: "0 12px 28px rgba(229,140,44,0.32)",
          }}
        >
          {isLoading ? (
            <>
              <Loader2 size={20} style={{ animation: "qc-spin 0.9s linear infinite" }} />
              Generazione in corso…
            </>
          ) : (
            "⚡ Genera Contratto & Link per Roberto"
          )}
        </button>
      </div>

      <style>{`@keyframes qc-spin { to { transform: rotate(360deg); } }`}</style>
        </form>
      )}
    </>
  );
}
