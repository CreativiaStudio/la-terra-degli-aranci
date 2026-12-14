"use client";

import React, { useEffect, useMemo, useState } from "react";
import { SERVICES_CATALOG, ServiceCatalogItem } from "@/lib/servicesCatalog";
import { computeServiceLineTotal, filterCatalogServices } from "@/lib/crmSearchHelper";

export interface ServiceItem {
  id: string | number;
  descrizione: string;
  quantita: number;
  prezzo_unitario: number;
  totale?: number;
  code?: string;
  nome?: string;
  categoria?: string;
  is_custom?: boolean;
  unita_misura?: string;
  pricing_mode?: "corpo" | "persona";
  tariffa_persona?: number;
  persone_calcolo?: number;
  sync_ospiti?: boolean;
  splitKey?: string;
  splitLabel?: string;
}

interface ServiceItemsEditorProps {
  items: ServiceItem[];
  numeroOspiti?: number;
  onNumeroOspitiChange?: (n: number) => void;
  onChange: (items: ServiceItem[]) => void;
  readOnly?: boolean;
  restrictToCatalog?: boolean;
}

function getEffectiveLineTotal(item: ServiceItem): number {
  if (item.pricing_mode === "persona") {
    return computeServiceLineTotal(item);
  }
  return Math.round(Math.max(0, Number(item.totale ?? item.prezzo_unitario) || 0) * 100) / 100;
}

export default function ServiceItemsEditor({
  items,
  numeroOspiti = 100,
  onChange,
  readOnly = false,
  restrictToCatalog = false,
}: ServiceItemsEditorProps) {
  const safeOspiti = Math.max(1, Math.round(Number(numeroOspiti) || 100));

  // Ricerca e filtri catalogo servizi
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogCategory, setCatalogCategory] = useState("Tutte");
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [modalSearch, setModalSearch] = useState("");
  const [modalCategory, setModalCategory] = useState("Tutte");
  const [recentlyAddedCode, setRecentlyAddedCode] = useState<string | null>(null);

  // Stato nuova voce personalizzata
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customNome, setCustomNome] = useState("");
  const [customPricingMode, setCustomPricingMode] = useState<"corpo" | "persona">("corpo");
  const [customPrezzo, setCustomPrezzo] = useState("");
  const [customTariffaPersona, setCustomTariffaPersona] = useState("");
  const [customPersone, setCustomPersone] = useState(String(safeOspiti));
  const [customSyncOspiti, setCustomSyncOspiti] = useState(true);
  const [customSplitKey, setCustomSplitKey] = useState<"40_60" | "i100" | "ss100">("40_60");
  const [customDesc, setCustomDesc] = useState("");

  // Sincronizza il numero ospiti su voci "persona" con sync_ospiti attivo
  useEffect(() => {
    if (readOnly) return;
    let changed = false;
    const next = items.map((item) => {
      if (item.pricing_mode === "persona" && item.sync_ospiti !== false) {
        const expectedPersone = safeOspiti;
        const expectedTotal = computeServiceLineTotal({
          pricing_mode: "persona",
          tariffa_persona: item.tariffa_persona,
          persone_calcolo: expectedPersone,
        });
        if (
          Number(item.persone_calcolo) !== expectedPersone ||
          Number(item.totale ?? item.prezzo_unitario) !== expectedTotal ||
          Number(item.prezzo_unitario) !== expectedTotal ||
          Number(item.quantita) !== 1
        ) {
          changed = true;
          return {
            ...item,
            persone_calcolo: expectedPersone,
            quantita: 1,
            prezzo_unitario: expectedTotal,
            totale: expectedTotal,
          };
        }
      }
      return item;
    });
    if (changed) {
      onChange(next);
    }
  }, [safeOspiti, items, onChange, readOnly]);

  // Se il form custom è in modalità "sync ospiti", mantieni aggiornato il campo persone
  useEffect(() => {
    if (customSyncOspiti) {
      setCustomPersone(String(safeOspiti));
    }
  }, [safeOspiti, customSyncOspiti]);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(SERVICES_CATALOG.map((s) => s.categoria))).filter(Boolean);
    return ["Tutte", ...unique];
  }, []);

  const filteredInlineCatalog = useMemo(
    () => filterCatalogServices(SERVICES_CATALOG, catalogSearch, catalogCategory),
    [catalogSearch, catalogCategory]
  );

  const filteredModalCatalog = useMemo(
    () => filterCatalogServices(SERVICES_CATALOG, modalSearch, modalCategory),
    [modalSearch, modalCategory]
  );

  const customPreviewTotal = useMemo(() => {
    if (customPricingMode === "persona") {
      return computeServiceLineTotal({
        pricing_mode: "persona",
        tariffa_persona: Number(customTariffaPersona) || 0,
        persone_calcolo: customSyncOspiti ? safeOspiti : Number(customPersone) || 0,
      });
    }
    return computeServiceLineTotal({
      pricing_mode: "corpo",
      prezzo_unitario: Number(customPrezzo) || 0,
    });
  }, [customPricingMode, customTariffaPersona, customPersone, customSyncOspiti, safeOspiti, customPrezzo]);

  const buildItemFromCatalog = (cat: ServiceCatalogItem): ServiceItem => {
    const isPax = cat.unita_misura === "pax";
    const isChild = cat.unita_misura === "child";
    const pricingMode: "corpo" | "persona" = isPax || isChild ? "persona" : "corpo";
    const personeCalcolo = isPax ? safeOspiti : isChild ? 10 : undefined;
    const tariffaPersona = pricingMode === "persona" ? Number(cat.prezzo_unitario) || 0 : undefined;

    const total = computeServiceLineTotal({
      pricing_mode: pricingMode,
      tariffa_persona: tariffaPersona,
      persone_calcolo: personeCalcolo,
      prezzo_unitario: Number(cat.prezzo_unitario) || 0,
    });

    return {
      id: `${cat.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      code: cat.code,
      nome: cat.nome,
      descrizione: cat.descrizione ? `${cat.nome} — ${cat.descrizione}` : cat.nome,
      categoria: cat.categoria,
      unita_misura: cat.unita_misura,
      pricing_mode: pricingMode,
      tariffa_persona: tariffaPersona,
      persone_calcolo: personeCalcolo,
      sync_ospiti: isPax,
      quantita: 1,
      prezzo_unitario: total,
      totale: total,
      splitKey: cat.splitKey,
      splitLabel: cat.splitLabel,
      is_custom: false,
    };
  };

  const handleAddCatalogItem = (cat: ServiceCatalogItem) => {
    const newItem = buildItemFromCatalog(cat);
    onChange([...items, newItem]);
    setRecentlyAddedCode(cat.code || cat.id);
    setTimeout(() => {
      setRecentlyAddedCode((prev) => (prev === (cat.code || cat.id) ? null : prev));
    }, 1200);
  };

  const handleAddCustomItem = () => {
    const nomeTrim = customNome.trim();
    if (!nomeTrim) return;

    const isPersona = customPricingMode === "persona";
    const tariffaVal = Number(customTariffaPersona);
    const fixedVal = Number(customPrezzo);

    if (isPersona && (isNaN(tariffaVal) || tariffaVal < 0)) return;
    if (!isPersona && (isNaN(fixedVal) || fixedVal < 0)) return;

    const personeVal = isPersona
      ? Math.max(1, Math.round(Number(customSyncOspiti ? safeOspiti : customPersone) || safeOspiti))
      : undefined;

    const total = computeServiceLineTotal({
      pricing_mode: customPricingMode,
      tariffa_persona: isPersona ? tariffaVal : undefined,
      persone_calcolo: personeVal,
      prezzo_unitario: isPersona ? undefined : fixedVal,
    });

    const splitLabelMap: Record<"40_60" | "i100" | "ss100", string> = {
      "40_60": "40% Santo Stefano (IVA 22%) / 60% Iovino (IVA 10%)",
      i100: "100% Iovino Catering (IVA 10%)",
      ss100: "100% Santo Stefano Location (IVA 22%)",
    };

    const customDescTrim = customDesc.trim();
    const newItem: ServiceItem = {
      id: `custom-${Date.now()}`,
      nome: nomeTrim,
      descrizione: customDescTrim ? `${nomeTrim} — ${customDescTrim}` : nomeTrim,
      categoria: "Personalizzato",
      is_custom: true,
      unita_misura: isPersona ? "pax" : "corpo",
      pricing_mode: customPricingMode,
      tariffa_persona: isPersona ? tariffaVal : undefined,
      persone_calcolo: personeVal,
      sync_ospiti: isPersona ? customSyncOspiti : false,
      quantita: 1,
      prezzo_unitario: total,
      totale: total,
      splitKey: customSplitKey,
      splitLabel: splitLabelMap[customSplitKey],
    };

    onChange([...items, newItem]);
    setCustomNome("");
    setCustomPrezzo("");
    setCustomTariffaPersona("");
    setCustomPersone(String(safeOspiti));
    setCustomSyncOspiti(true);
    setCustomDesc("");
    setShowCustomForm(false);
  };

  const handleUpdateLineItem = (idx: number, patch: Partial<ServiceItem>) => {
    const next = items.map((item, i) => {
      if (i !== idx) return item;
      const merged: ServiceItem = { ...item, ...patch };
      const total = computeServiceLineTotal(merged);
      return {
        ...merged,
        unita_misura: merged.pricing_mode === "persona" ? "pax" : "corpo",
        quantita: 1,
        prezzo_unitario: total,
        totale: total,
      };
    });
    onChange(next);
  };

  const handleRemoveItem = (idx: number) => {
    onChange(items.filter((_, i) => i !== idx));
  };

  const subTotale = items.reduce((acc, item) => acc + getEffectiveLineTotal(item), 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* Lista servizi inseriti */}
      {items.length === 0 ? (
        <div
          style={{
            padding: "1.25rem",
            background: "#faf8f5",
            borderRadius: "10px",
            border: "1px dashed #d6d3d1",
            color: "#78716c",
            textAlign: "center",
            fontSize: "0.9rem",
          }}
        >
          Nessun servizio extra selezionato. Cerca nel catalogo o aggiungi una voce personalizzata.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
          {items.map((item, idx) => {
            const lineTotal = getEffectiveLineTotal(item);
            const isPersona = item.pricing_mode === "persona";
            return (
              <div
                key={item.id || `${item.nome}-${idx}`}
                className="tda-service-item-row"
                style={{
                  padding: "0.85rem 1rem",
                  background: "#ffffff",
                  border: "1px solid #e7e5e4",
                  borderRadius: "10px",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "0.45rem",
                    }}
                  >
                    <strong style={{ color: "#1c1917", fontSize: "0.95rem" }}>
                      {item.nome || item.descrizione}
                    </strong>
                    {item.categoria && (
                      <span
                        style={{
                          fontSize: "0.7rem",
                          padding: "0.15rem 0.5rem",
                          borderRadius: "999px",
                          background: item.is_custom ? "#fef3c7" : "#f5f5f4",
                          color: item.is_custom ? "#92400e" : "#57534e",
                          fontWeight: 600,
                        }}
                      >
                        {item.categoria}
                      </span>
                    )}
                    {isPersona && (
                      <span
                        style={{
                          fontSize: "0.72rem",
                          padding: "0.15rem 0.5rem",
                          borderRadius: "999px",
                          background: "#ecfdf5",
                          color: "#065f46",
                          fontWeight: 600,
                        }}
                      >
                        € {(Number(item.tariffa_persona) || 0).toLocaleString("it-IT")} / pax ×{" "}
                        {Number(item.persone_calcolo) || safeOspiti} pers.
                      </span>
                    )}
                  </div>
                  {item.nome && item.descrizione && item.descrizione !== item.nome && (
                    <div
                      style={{
                        fontSize: "0.8rem",
                        color: "#78716c",
                        marginTop: "0.25rem",
                        lineHeight: 1.4,
                      }}
                    >
                      {item.descrizione}
                    </div>
                  )}

                  {/* Controlli inline modalità persona / fisso */}
                  {!readOnly && (
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: "0.5rem",
                        marginTop: "0.55rem",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (isPersona) {
                            handleUpdateLineItem(idx, {
                              pricing_mode: "corpo",
                              prezzo_unitario: lineTotal,
                              sync_ospiti: false,
                            });
                          } else {
                            const paxCount = safeOspiti;
                            const perPax = Math.round((lineTotal / paxCount) * 100) / 100;
                            handleUpdateLineItem(idx, {
                              pricing_mode: "persona",
                              tariffa_persona: perPax,
                              persone_calcolo: paxCount,
                              sync_ospiti: true,
                            });
                          }
                        }}
                        style={{
                          padding: "0.2rem 0.55rem",
                          fontSize: "0.72rem",
                          borderRadius: "6px",
                          border: "1px solid #d6d3d1",
                          background: "#fafaf9",
                          color: "#44403c",
                          cursor: "pointer",
                          fontWeight: 600,
                        }}
                        title="Cambia calcolo tra fisso e a persona"
                      >
                        {isPersona ? "⇄ Passa a fisso" : "⇄ Passa a €/persona"}
                      </button>

                      {isPersona ? (
                        <>
                          <label
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.25rem",
                              fontSize: "0.75rem",
                              color: "#57534e",
                            }}
                          >
                            <span>€/pax:</span>
                            <input
                              type="number"
                              min={0}
                              step="0.5"
                              value={item.tariffa_persona ?? 0}
                              onChange={(e) =>
                                handleUpdateLineItem(idx, {
                                  tariffa_persona: Number(e.target.value) || 0,
                                })
                              }
                              style={{
                                width: "70px",
                                padding: "0.2rem 0.4rem",
                                fontSize: "0.78rem",
                                borderRadius: "6px",
                                border: "1px solid #d6d3d1",
                              }}
                            />
                          </label>
                          <label
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "0.25rem",
                              fontSize: "0.75rem",
                              color: "#57534e",
                            }}
                          >
                            <span>Persone:</span>
                            <input
                              type="number"
                              min={1}
                              value={item.persone_calcolo ?? safeOspiti}
                              onChange={(e) =>
                                handleUpdateLineItem(idx, {
                                  persone_calcolo: Math.max(1, Number(e.target.value) || 1),
                                  sync_ospiti: false,
                                })
                              }
                              style={{
                                width: "65px",
                                padding: "0.2rem 0.4rem",
                                fontSize: "0.78rem",
                                borderRadius: "6px",
                                border: "1px solid #d6d3d1",
                              }}
                            />
                          </label>
                          {item.sync_ospiti === false && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateLineItem(idx, {
                                  persone_calcolo: safeOspiti,
                                  sync_ospiti: true,
                                })
                              }
                              style={{
                                padding: "0.18rem 0.45rem",
                                fontSize: "0.7rem",
                                borderRadius: "6px",
                                border: "1px solid #bae6fd",
                                background: "#f0f9ff",
                                color: "#0369a1",
                                cursor: "pointer",
                                fontWeight: 600,
                              }}
                            >
                              Sync ospiti ({safeOspiti})
                            </button>
                          )}
                        </>
                      ) : (
                        <label
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                            fontSize: "0.75rem",
                            color: "#57534e",
                          }}
                        >
                          <span>Fisso €:</span>
                          <input
                            type="number"
                            min={0}
                            value={lineTotal}
                            onChange={(e) =>
                              handleUpdateLineItem(idx, {
                                prezzo_unitario: Number(e.target.value) || 0,
                              })
                            }
                            style={{
                              width: "85px",
                              padding: "0.2rem 0.4rem",
                              fontSize: "0.78rem",
                              borderRadius: "6px",
                              border: "1px solid #d6d3d1",
                            }}
                          />
                        </label>
                      )}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "flex-end",
                    gap: "0.85rem",
                  }}
                >
                  <div style={{ textAlign: "right" }}>
                    <div
                      style={{
                        fontWeight: 700,
                        color: "#2d4536",
                        fontSize: "1.05rem",
                        whiteSpace: "nowrap",
                      }}
                    >
                      € {lineTotal.toLocaleString("it-IT", { minimumFractionDigits: 2 })}
                    </div>
                    {item.splitLabel && (
                      <div style={{ fontSize: "0.68rem", color: "#78716c" }}>
                        {item.splitKey === "ss100"
                          ? "IVA 22%"
                          : item.splitKey === "i100"
                          ? "IVA 10%"
                          : "IVA 40/60"}
                      </div>
                    )}
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => handleRemoveItem(idx)}
                      style={{
                        background: "#fef2f2",
                        color: "#dc2626",
                        border: "1px solid #fecaca",
                        borderRadius: "7px",
                        padding: "0.35rem 0.65rem",
                        cursor: "pointer",
                        fontSize: "0.8rem",
                        fontWeight: 600,
                      }}
                      title="Rimuovi servizio"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: "0.75rem",
              padding: "0.75rem 1rem",
              background: "#faf8f5",
              borderRadius: "8px",
              border: "1px solid #e7e5e4",
              marginTop: "0.15rem",
            }}
          >
            <span style={{ fontSize: "0.85rem", color: "#57534e", fontWeight: 600 }}>
              Totale Servizi Aggiuntivi ({items.length}):
            </span>
            <strong style={{ fontSize: "1.1rem", color: "#1c1917" }}>
              € {subTotale.toLocaleString("it-IT", { minimumFractionDigits: 2 })}
            </strong>
          </div>
        </div>
      )}

      {/* Controlli aggiunta catalogo con ricerca live + modale arioso */}
      {!readOnly && (
        <div
          style={{
            background: "#fdfbf7",
            padding: "1rem",
            borderRadius: "12px",
            border: "1px solid #e7e5e4",
            display: "flex",
            flexDirection: "column",
            gap: "0.85rem",
          }}
        >
          <div
            className="tda-prev-grid-3"
            style={{ alignItems: "center", gap: "0.65rem" }}
          >
            <input
              type="text"
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="🔍 Cerca servizio per nome, parola chiave..."
              aria-label="Cerca servizio nel catalogo"
              style={{ marginBottom: 0, width: "100%" }}
            />
            <select
              value={catalogCategory}
              onChange={(e) => setCatalogCategory(e.target.value)}
              aria-label="Filtra categoria servizi"
              style={{ marginBottom: 0, width: "100%" }}
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === "Tutte" ? "Tutte le categorie" : cat}
                </option>
              ))}
            </select>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button
                type="button"
                onClick={() => {
                  setModalSearch(catalogSearch);
                  setModalCategory(catalogCategory);
                  setShowCatalogModal(true);
                }}
                style={{
                  flex: 1,
                  padding: "0.6rem 0.85rem",
                  background: "#ffffff",
                  color: "#1c1917",
                  border: "1px solid #d6d3d1",
                  borderRadius: "8px",
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: "0.84rem",
                  whiteSpace: "nowrap",
                }}
              >
                📂 Sfoglia Catalogo ({SERVICES_CATALOG.length})
              </button>
              {!restrictToCatalog && (
                <button
                  type="button"
                  onClick={() => setShowCustomForm((prev) => !prev)}
                  style={{
                    flex: 1,
                    padding: "0.6rem 0.85rem",
                    background: showCustomForm ? "#1c1917" : "#ffffff",
                    color: showCustomForm ? "#ffffff" : "#d97706",
                    border: "1px solid #d97706",
                    borderRadius: "8px",
                    cursor: "pointer",
                    fontWeight: 600,
                    fontSize: "0.84rem",
                    whiteSpace: "nowrap",
                  }}
                >
                  {showCustomForm ? "✕ Chiudi Voce" : "+ Voce Personalizzata"}
                </button>
              )}
            </div>
          </div>

          {/* Lista rapida filtrata (ariosa e leggibile, al posto della tendina infinita) */}
          <div
            style={{
              maxHeight: "230px",
              overflowY: "auto",
              border: "1px solid #e7e5e4",
              borderRadius: "10px",
              background: "#ffffff",
              padding: "0.45rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.4rem",
            }}
          >
            {filteredInlineCatalog.length === 0 ? (
              <div
                style={{
                  padding: "1rem",
                  textAlign: "center",
                  color: "#78716c",
                  fontSize: "0.84rem",
                }}
              >
                Nessun servizio trovato per "{catalogSearch}".
              </div>
            ) : (
              filteredInlineCatalog.map((cat) => {
                const isJustAdded = recentlyAddedCode === (cat.code || cat.id);
                const priceUnitLabel =
                  cat.unita_misura === "pax"
                    ? "€ / persona"
                    : cat.unita_misura === "child"
                    ? "€ / bambino"
                    : "fisso";
                return (
                  <div
                    key={cat.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "0.75rem",
                      padding: "0.55rem 0.7rem",
                      borderRadius: "8px",
                      border: "1px solid #f5f5f4",
                      background: isJustAdded ? "#ecfdf5" : "#fafaf9",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.45rem",
                          flexWrap: "wrap",
                        }}
                      >
                        <strong style={{ fontSize: "0.86rem", color: "#1c1917" }}>
                          {cat.nome}
                        </strong>
                        <span
                          style={{
                            fontSize: "0.68rem",
                            background: "#e7e5e4",
                            color: "#44403c",
                            padding: "0.1rem 0.45rem",
                            borderRadius: "999px",
                            fontWeight: 600,
                          }}
                        >
                          {cat.categoria}
                        </span>
                      </div>
                      {cat.descrizione && (
                        <div
                          style={{
                            fontSize: "0.76rem",
                            color: "#78716c",
                            marginTop: "0.15rem",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {cat.descrizione}
                        </div>
                      )}
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.65rem",
                        flexShrink: 0,
                      }}
                    >
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: "0.85rem", fontWeight: 700, color: "#2d4536" }}>
                          € {cat.prezzo_unitario.toLocaleString("it-IT")}
                        </div>
                        <div style={{ fontSize: "0.66rem", color: "#78716c" }}>{priceUnitLabel}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddCatalogItem(cat)}
                        style={{
                          padding: "0.38rem 0.75rem",
                          background: isJustAdded ? "#059669" : "#2d4536",
                          color: "#ffffff",
                          border: "none",
                          borderRadius: "7px",
                          cursor: "pointer",
                          fontWeight: 600,
                          fontSize: "0.78rem",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {isJustAdded ? "✓ Aggiunto" : "+ Aggiungi"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Form Voce Personalizzata con modalità Per Servizio / Per Persona */}
          {showCustomForm && !restrictToCatalog && (
            <div
              style={{
                background: "#ffffff",
                padding: "1rem",
                borderRadius: "10px",
                border: "1px solid #fed7aa",
                display: "flex",
                flexDirection: "column",
                gap: "0.85rem",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                }}
              >
                <strong style={{ color: "#9a3412", fontSize: "0.92rem" }}>
                  Nuova Voce Personalizzata
                </strong>
                <div
                  style={{
                    display: "inline-flex",
                    background: "#f5f5f4",
                    padding: "0.2rem",
                    borderRadius: "8px",
                    border: "1px solid #e7e5e4",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setCustomPricingMode("corpo")}
                    style={{
                      padding: "0.32rem 0.75rem",
                      fontSize: "0.78rem",
                      fontWeight: 600,
                      borderRadius: "6px",
                      border: "none",
                      cursor: "pointer",
                      background: customPricingMode === "corpo" ? "#ffffff" : "transparent",
                      color: customPricingMode === "corpo" ? "#1c1917" : "#78716c",
                      boxShadow:
                        customPricingMode === "corpo" ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
                    }}
                  >
                    Per servizio (fisso)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomPricingMode("persona")}
                    style={{
                      padding: "0.32rem 0.75rem",
                      fontSize: "0.78rem",
                      fontWeight: 600,
                      borderRadius: "6px",
                      border: "none",
                      cursor: "pointer",
                      background: customPricingMode === "persona" ? "#ffffff" : "transparent",
                      color: customPricingMode === "persona" ? "#1c1917" : "#78716c",
                      boxShadow:
                        customPricingMode === "persona" ? "0 1px 2px rgba(0,0,0,0.08)" : "none",
                    }}
                  >
                    Per persona (€/pax)
                  </button>
                </div>
              </div>

              <div className="tda-prev-grid-2">
                <div>
                  <label style={{ fontSize: "0.78rem", fontWeight: 600, display: "block", marginBottom: "0.3rem" }}>
                    Nome voce *
                  </label>
                  <input
                    type="text"
                    placeholder="Es. Angolo Cuoppo Napoletano"
                    value={customNome}
                    onChange={(e) => setCustomNome(e.target.value)}
                    style={{ marginBottom: 0, width: "100%" }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: "0.78rem", fontWeight: 600, display: "block", marginBottom: "0.3rem" }}>
                    Regime IVA / Ripartizione
                  </label>
                  <select
                    value={customSplitKey}
                    onChange={(e) => setCustomSplitKey(e.target.value as "40_60" | "i100" | "ss100")}
                    style={{ marginBottom: 0, width: "100%" }}
                  >
                    <option value="40_60">40% Santo Stefano (22%) / 60% Iovino (10%)</option>
                    <option value="i100">100% Iovino Catering (IVA 10%)</option>
                    <option value="ss100">100% Santo Stefano Location (IVA 22%)</option>
                  </select>
                </div>
              </div>

              {customPricingMode === "corpo" ? (
                <div className="tda-prev-grid-2">
                  <div>
                    <label style={{ fontSize: "0.78rem", fontWeight: 600, display: "block", marginBottom: "0.3rem" }}>
                      Prezzo fisso totale (€) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      placeholder="Es. 800"
                      value={customPrezzo}
                      onChange={(e) => setCustomPrezzo(e.target.value)}
                      style={{ marginBottom: 0, width: "100%" }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: "0.78rem", fontWeight: 600, display: "block", marginBottom: "0.3rem" }}>
                      Descrizione (opzionale)
                    </label>
                    <input
                      type="text"
                      placeholder="Dettagli per il cliente..."
                      value={customDesc}
                      onChange={(e) => setCustomDesc(e.target.value)}
                      style={{ marginBottom: 0, width: "100%" }}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div className="tda-prev-grid-3">
                    <div>
                      <label style={{ fontSize: "0.78rem", fontWeight: 600, display: "block", marginBottom: "0.3rem" }}>
                        Tariffa a persona (€/pax) *
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        placeholder="Es. 12"
                        value={customTariffaPersona}
                        onChange={(e) => setCustomTariffaPersona(e.target.value)}
                        style={{ marginBottom: 0, width: "100%" }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: "0.78rem", fontWeight: 600, display: "block", marginBottom: "0.3rem" }}>
                        N° Persone
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={customSyncOspiti ? safeOspiti : customPersone}
                        onChange={(e) => {
                          setCustomSyncOspiti(false);
                          setCustomPersone(e.target.value);
                        }}
                        style={{ marginBottom: 0, width: "100%" }}
                      />
                      <label
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.35rem",
                          fontSize: "0.72rem",
                          color: "#57534e",
                          marginTop: "0.3rem",
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={customSyncOspiti}
                          onChange={(e) => setCustomSyncOspiti(e.target.checked)}
                          style={{ width: "auto", margin: 0 }}
                        />
                        Usa ospiti evento ({safeOspiti})
                      </label>
                    </div>
                    <div>
                      <label style={{ fontSize: "0.78rem", fontWeight: 600, display: "block", marginBottom: "0.3rem" }}>
                        Descrizione (opzionale)
                      </label>
                      <input
                        type="text"
                        placeholder="Dettagli per il cliente..."
                        value={customDesc}
                        onChange={(e) => setCustomDesc(e.target.value)}
                        style={{ marginBottom: 0, width: "100%" }}
                      />
                    </div>
                  </div>
                  <div
                    style={{
                      padding: "0.55rem 0.85rem",
                      borderRadius: "8px",
                      background: "#fffbeb",
                      border: "1px solid #fde68a",
                      fontSize: "0.84rem",
                      color: "#92400e",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <span>
                      Calcolo automatico ({Number(customTariffaPersona) || 0} € ×{" "}
                      {customSyncOspiti ? safeOspiti : Number(customPersone) || 0} persone)
                    </span>
                    <strong>
                      € {customPreviewTotal.toLocaleString("it-IT", { minimumFractionDigits: 2 })}
                    </strong>
                  </div>
                </>
              )}

              <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => setShowCustomForm(false)}
                  style={{
                    padding: "0.5rem 0.9rem",
                    background: "transparent",
                    border: "1px solid #d6d3d1",
                    borderRadius: "8px",
                    cursor: "pointer",
                    fontSize: "0.85rem",
                  }}
                >
                  Annulla
                </button>
                <button
                  type="button"
                  onClick={handleAddCustomItem}
                  style={{
                    padding: "0.5rem 1.1rem",
                    background: "#d97706",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: "8px",
                    cursor: "pointer",
                    fontWeight: 600,
                    fontSize: "0.85rem",
                  }}
                >
                  + Aggiungi Voce al Preventivo
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modale arioso Catalogo Servizi */}
      {showCatalogModal && !readOnly && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Catalogo Servizi"
          onClick={() => setShowCatalogModal(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1200,
            background: "rgba(28, 25, 23, 0.58)",
            backdropFilter: "blur(3px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "1rem",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: "920px",
              maxHeight: "88vh",
              background: "#ffffff",
              borderRadius: "16px",
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {/* Header modale sticky */}
            <div
              style={{
                padding: "1.15rem 1.35rem",
                borderBottom: "1px solid #e7e5e4",
                background: "#fdfbf7",
                display: "flex",
                flexDirection: "column",
                gap: "0.75rem",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <h4 style={{ margin: 0, fontSize: "1.15rem", color: "#1c1917" }}>
                    Catalogo Servizi &amp; Extra
                  </h4>
                  <div style={{ fontSize: "0.78rem", color: "#78716c" }}>
                    Cerca per nome, fase o descrizione e aggiungi direttamente al preventivo
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCatalogModal(false)}
                  aria-label="Chiudi catalogo"
                  style={{
                    background: "#ffffff",
                    border: "1px solid #d6d3d1",
                    borderRadius: "8px",
                    padding: "0.4rem 0.7rem",
                    cursor: "pointer",
                    fontWeight: 700,
                    color: "#44403c",
                  }}
                >
                  ✕
                </button>
              </div>

              <input
                type="text"
                autoFocus
                value={modalSearch}
                onChange={(e) => setModalSearch(e.target.value)}
                placeholder="🔍 Cerca servizio (es. Finger Food, Violini, Open Bar, Fuochi...)"
                style={{ marginBottom: 0, width: "100%" }}
              />

              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
                {categories.map((cat) => {
                  const active = modalCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setModalCategory(cat)}
                      style={{
                        padding: "0.3rem 0.7rem",
                        borderRadius: "999px",
                        border: active ? "1px solid #2d4536" : "1px solid #e7e5e4",
                        background: active ? "#2d4536" : "#ffffff",
                        color: active ? "#ffffff" : "#57534e",
                        fontSize: "0.75rem",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Body scrollabile con card ariose a 2 colonne */}
            <div style={{ padding: "1.15rem 1.35rem", overflowY: "auto", flex: 1 }}>
              {filteredModalCatalog.length === 0 ? (
                <div style={{ textAlign: "center", padding: "2rem", color: "#78716c" }}>
                  Nessun servizio corrisponde ai filtri selezionati.
                </div>
              ) : (
                <div className="tda-catalog-modal-grid">
                  {filteredModalCatalog.map((cat) => {
                    const isJustAdded = recentlyAddedCode === (cat.code || cat.id);
                    const unitDesc =
                      cat.unita_misura === "pax"
                        ? `€ / persona (× ${safeOspiti} ospiti = € ${(
                            cat.prezzo_unitario * safeOspiti
                          ).toLocaleString("it-IT")})`
                        : cat.unita_misura === "child"
                        ? "€ / bambino"
                        : "tariffa fissa";
                    return (
                      <div
                        key={cat.id}
                        style={{
                          padding: "1rem",
                          borderRadius: "12px",
                          border: isJustAdded ? "1px solid #10b981" : "1px solid #e7e5e4",
                          background: isJustAdded ? "#ecfdf5" : "#ffffff",
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "space-between",
                          gap: "0.75rem",
                        }}
                      >
                        <div>
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "flex-start",
                              gap: "0.5rem",
                              marginBottom: "0.35rem",
                            }}
                          >
                            <strong style={{ fontSize: "0.95rem", color: "#1c1917" }}>
                              {cat.nome}
                            </strong>
                            <span
                              style={{
                                fontSize: "0.68rem",
                                padding: "0.15rem 0.5rem",
                                borderRadius: "999px",
                                background: "#f5f5f4",
                                color: "#57534e",
                                fontWeight: 600,
                                whiteSpace: "nowrap",
                              }}
                            >
                              {cat.categoria}
                            </span>
                          </div>
                          {cat.fase_evento && (
                            <div
                              style={{
                                fontSize: "0.72rem",
                                color: "#9a3412",
                                fontWeight: 600,
                                marginBottom: "0.3rem",
                              }}
                            >
                              {cat.fase_evento}
                            </div>
                          )}
                          <div style={{ fontSize: "0.82rem", color: "#57534e", lineHeight: 1.45 }}>
                            {cat.descrizione}
                          </div>
                        </div>

                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            paddingTop: "0.6rem",
                            borderTop: "1px solid #f5f5f4",
                            gap: "0.5rem",
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 700, color: "#2d4536", fontSize: "1rem" }}>
                              € {cat.prezzo_unitario.toLocaleString("it-IT")}
                            </div>
                            <div style={{ fontSize: "0.7rem", color: "#78716c" }}>{unitDesc}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAddCatalogItem(cat)}
                            style={{
                              padding: "0.45rem 0.85rem",
                              background: isJustAdded ? "#059669" : "#2d4536",
                              color: "#ffffff",
                              border: "none",
                              borderRadius: "8px",
                              cursor: "pointer",
                              fontWeight: 600,
                              fontSize: "0.82rem",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {isJustAdded ? "✓ Aggiunto" : "+ Aggiungi"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer modale */}
            <div
              style={{
                padding: "0.85rem 1.35rem",
                borderTop: "1px solid #e7e5e4",
                background: "#faf8f5",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <div style={{ fontSize: "0.84rem", color: "#57534e" }}>
                Servizi inseriti nel preventivo: <strong>{items.length}</strong> · Totale extra:{" "}
                <strong>€ {subTotale.toLocaleString("it-IT", { minimumFractionDigits: 2 })}</strong>
              </div>
              <button
                type="button"
                onClick={() => setShowCatalogModal(false)}
                style={{
                  padding: "0.5rem 1.15rem",
                  background: "#1c1917",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "8px",
                  cursor: "pointer",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                }}
              >
                Fatto
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
