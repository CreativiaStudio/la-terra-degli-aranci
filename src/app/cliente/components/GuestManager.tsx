"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DIETARY_COLOR_MAP,
  DIETARY_OPTIONS,
  GUEST_CATEGORIES,
  GUEST_GROUPS,
  GUEST_RSVP_OPTIONS,
  TABLE_SHAPES,
  TABLE_ZONES,
  autoAssignUnassignedGuests,
  computeSeatingSummary,
  createDefaultSeatingPlan,
  parseBulkGuestsText,
  sanitizeSeatingPlan,
  type GuestCategory,
  type GuestRsvp,
  type SeatingGuest,
  type SeatingPlanState,
  type SeatingTable,
  type TableShape,
} from "@/lib/seatingPlan";
import { saveSeatingPlanAction } from "../actions";

interface GuestManagerProps {
  lang?: "it" | "en";
  clientId?: string;
  quoteId?: string;
  coupleName?: string;
  eventDate?: string;
  isDemo?: boolean;
  isFrozen?: boolean;
  initialPlan?: SeatingPlanState | null;
}

type ViewTab = "compose" | "floorplan" | "kitchen";
type GuestFilter = "unassigned" | "all" | "dietary" | "kids" | "pending";
type SaveStatus = "idle" | "saving" | "saved" | "error";

function genId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function getShapeLabel(shape: TableShape, isEng: boolean): string {
  const found = TABLE_SHAPES.find((s) => s.value === shape);
  return found ? (isEng ? found.labelEn : found.labelIt) : shape;
}

function getRsvpLabel(rsvp: GuestRsvp, isEng: boolean): string {
  const found = GUEST_RSVP_OPTIONS.find((s) => s.value === rsvp);
  return found ? (isEng ? found.labelEn : found.labelIt) : rsvp;
}

function attachOutsideClickDismiss(dialog: HTMLDialogElement | null) {
  if (!dialog) return () => {};
  const supportsClosedBy = "closedBy" in HTMLDialogElement.prototype;
  if (supportsClosedBy) return () => {};

  let pressedOutside = false;
  const isOutside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  const onDown = (e: PointerEvent) => {
    pressedOutside = isOutside(e);
  };
  const onUp = (e: PointerEvent) => {
    if (pressedOutside && isOutside(e)) dialog.close();
  };
  dialog.addEventListener("pointerdown", onDown);
  dialog.addEventListener("pointerup", onUp);
  return () => {
    dialog.removeEventListener("pointerdown", onDown);
    dialog.removeEventListener("pointerup", onUp);
  };
}

/** Mini icona grafica dei posti (cerchi sedie occupate/libere con anello colore dieta). */
function TableSeatPreview({
  shape,
  capacity,
  guests,
}: {
  shape: TableShape;
  capacity: number;
  guests: SeatingGuest[];
}) {
  const slots = Math.min(Math.max(capacity, 2), 20);
  const w = shape === "imperial" ? 136 : shape === "sweetheart" ? 104 : 84;
  const h = shape === "imperial" ? 58 : shape === "sweetheart" ? 56 : 84;

  const seats: Array<{ cx: number; cy: number; guest?: SeatingGuest }> = [];
  if (shape === "round") {
    const r = 34;
    for (let i = 0; i < slots; i++) {
      const ang = (i / slots) * Math.PI * 2 - Math.PI / 2;
      seats.push({ cx: w / 2 + Math.cos(ang) * r, cy: h / 2 + Math.sin(ang) * r, guest: guests[i] });
    }
  } else if (shape === "sweetheart") {
    const topCount = Math.min(slots, Math.ceil(slots));
    for (let i = 0; i < topCount; i++) {
      const x = 18 + (topCount === 1 ? 34 : (i * (w - 36)) / (topCount - 1));
      seats.push({ cx: x, cy: 12, guest: guests[i] });
    }
  } else {
    const topCount = Math.ceil(slots / 2);
    const botCount = slots - topCount;
    for (let i = 0; i < topCount; i++) {
      const x = 18 + (topCount === 1 ? (w - 36) / 2 : (i * (w - 36)) / (topCount - 1));
      seats.push({ cx: x, cy: 10, guest: guests[i] });
    }
    for (let i = 0; i < botCount; i++) {
      const x = 18 + (botCount === 1 ? (w - 36) / 2 : (i * (w - 36)) / (botCount - 1));
      seats.push({ cx: x, cy: h - 10, guest: guests[topCount + i] });
    }
  }

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flexShrink: 0 }}>
      {shape === "round" ? (
        <circle cx={w / 2} cy={h / 2} r={21} fill="#fdfbf7" stroke="#d6c8b6" strokeWidth={2} />
      ) : shape === "sweetheart" ? (
        <rect x={12} y={24} width={w - 24} height={22} rx={11} fill="#fef3c7" stroke="#e58c2c" strokeWidth={2} />
      ) : (
        <rect x={10} y={19} width={w - 20} height={20} rx={6} fill="#fdfbf7" stroke="#d6c8b6" strokeWidth={2} />
      )}
      {seats.map((s, idx) => {
        const dietColor = s.guest && s.guest.dietary !== "Nessuna" ? DIETARY_COLOR_MAP[s.guest.dietary]?.dot || "#ea580c" : null;
        return (
          <circle
            key={idx}
            cx={s.cx}
            cy={s.cy}
            r={5.5}
            fill={s.guest ? (dietColor || "#166534") : "#f3eee6"}
            stroke={s.guest ? (dietColor ? "#ffffff" : "#14532d") : "#c7baa8"}
            strokeWidth={s.guest ? 1.4 : 1}
          />
        );
      })}
    </svg>
  );
}

export default function GuestManager({
  lang = "it",
  clientId = "",
  quoteId = "",
  coupleName = "",
  eventDate = "",
  isDemo = false,
  isFrozen = false,
  initialPlan = null,
}: GuestManagerProps) {
  const isEng = lang === "en";

  const [plan, setPlan] = useState<SeatingPlanState>(() => {
    if (initialPlan && typeof initialPlan === "object" && Array.isArray(initialPlan.tables)) {
      return sanitizeSeatingPlan(initialPlan);
    }
    return createDefaultSeatingPlan({ isDemo, coupleName });
  });

  const [viewTab, setViewTab] = useState<ViewTab>("compose");
  const [guestFilter, setGuestFilter] = useState<GuestFilter>("unassigned");
  const [searchQuery, setSearchQuery] = useState("");
  const [dragOverTableId, setDragOverTableId] = useState<string | "unassigned" | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(initialPlan?.updatedAt || null);
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);

  // Rinomina rapida inline tavolo
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleValue, setEditingTitleValue] = useState("");

  // Dialog refs (Modern Web Guidance: native <dialog> + showModal())
  const tableDialogRef = useRef<HTMLDialogElement | null>(null);
  const guestDialogRef = useRef<HTMLDialogElement | null>(null);
  const bulkDialogRef = useRef<HTMLDialogElement | null>(null);

  // Form Stato Modale Tavolo
  const [tableFormMode, setTableFormMode] = useState<"create" | "edit">("create");
  const [tableFormId, setTableFormId] = useState<string | null>(null);
  const [tableName, setTableName] = useState("");
  const [tableShape, setTableShape] = useState<TableShape>("round");
  const [tableCapacity, setTableCapacity] = useState(10);
  const [tableZone, setTableZone] = useState<string>("Sala Bianca");
  const [tableNotes, setTableNotes] = useState("");

  // Form Stato Modale Invitato
  const [guestFormMode, setGuestFormMode] = useState<"create" | "edit">("create");
  const [guestFormId, setGuestFormId] = useState<string | null>(null);
  const [guestName, setGuestName] = useState("");
  const [guestGroup, setGuestGroup] = useState<string>("Amici");
  const [guestCategory, setGuestCategory] = useState<GuestCategory>("Adulto");
  const [guestRsvp, setGuestRsvp] = useState<GuestRsvp>("confermato");
  const [guestDietary, setGuestDietary] = useState<string>("Nessuna");
  const [guestDietaryNote, setGuestDietaryNote] = useState("");
  const [guestHighChair, setGuestHighChair] = useState(false);
  const [guestTableId, setGuestTableId] = useState<string>("");

  // Form Importazione Rapida Lista
  const [bulkText, setBulkText] = useState("");
  const [bulkDefaultGroup, setBulkDefaultGroup] = useState<string>("Amici");

  // Auto-save debounce tracker
  const isFirstRender = useRef(true);
  const canPersist = Boolean(clientId || quoteId) && !isFrozen;

  useEffect(() => {
    const cleanups = [
      attachOutsideClickDismiss(tableDialogRef.current),
      attachOutsideClickDismiss(guestDialogRef.current),
      attachOutsideClickDismiss(bulkDialogRef.current),
    ];
    return () => cleanups.forEach((fn) => fn());
  }, []);

  const persistPlanNow = useCallback(
    async (targetPlan: SeatingPlanState) => {
      if (!canPersist) return;
      setSaveStatus("saving");
      setSaveErrorText(null);
      const res = await saveSeatingPlanAction({
        clientId,
        quoteId,
        seatingPlan: targetPlan,
      });
      if (res.success) {
        setSaveStatus("saved");
        setLastSavedAt(res.data.updatedAt);
      } else {
        setSaveStatus("error");
        setSaveErrorText(res.error || (isEng ? "Unable to save" : "Errore nel salvataggio"));
      }
    },
    [canPersist, clientId, quoteId, isEng]
  );

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (!canPersist) return;
    const timer = window.setTimeout(() => {
      void persistPlanNow(plan);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [plan, canPersist, persistPlanNow]);

  const showToast = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    setFeedback({ kind, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const summary = useMemo(() => computeSeatingSummary(plan), [plan]);

  const filteredGuests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plan.guests.filter((g) => {
      if (guestFilter === "unassigned" && (g.tableId !== null || g.rsvp === "rifiutato")) return false;
      if (guestFilter === "dietary" && g.dietary === "Nessuna") return false;
      if (guestFilter === "kids" && g.category !== "Bambino (3-12)" && g.category !== "Neonato / Seggiolone") return false;
      if (guestFilter === "pending" && g.rsvp !== "in_attesa") return false;

      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.group.toLowerCase().includes(q) ||
        g.dietary.toLowerCase().includes(q) ||
        (g.dietaryNote || "").toLowerCase().includes(q)
      );
    });
  }, [plan.guests, guestFilter, searchQuery]);

  const unassignedActiveGuests = useMemo(
    () => plan.guests.filter((g) => g.tableId === null && g.rsvp !== "rifiutato"),
    [plan.guests]
  );

  const tablesByZone = useMemo(() => {
    const map = new Map<string, SeatingTable[]>();
    for (const t of plan.tables) {
      const z = t.zone || "Sala Bianca";
      if (!map.has(z)) map.set(z, []);
      map.get(z)!.push(t);
    }
    return Array.from(map.entries());
  }, [plan.tables]);

  const bulkPreview = useMemo(() => parseBulkGuestsText(bulkText, bulkDefaultGroup), [bulkText, bulkDefaultGroup]);

  // --- Dialog Openers ---
  const openCreateTableDialog = () => {
    if (isFrozen) return;
    setTableFormMode("create");
    setTableFormId(null);
    setTableName(`${isEng ? "Table" : "Tavolo"} ${plan.tables.length + 1}`);
    setTableShape("round");
    setTableCapacity(10);
    setTableZone("Sala Bianca");
    setTableNotes("");
    tableDialogRef.current?.showModal();
  };

  const openEditTableDialog = (t: SeatingTable) => {
    if (isFrozen) return;
    setTableFormMode("edit");
    setTableFormId(t.id);
    setTableName(t.name);
    setTableShape(t.shape);
    setTableCapacity(t.capacity);
    setTableZone(t.zone || "Sala Bianca");
    setTableNotes(t.notes || "");
    tableDialogRef.current?.showModal();
  };

  const openCreateGuestDialog = (presetTableId: string | null = null) => {
    if (isFrozen) return;
    setGuestFormMode("create");
    setGuestFormId(null);
    setGuestName("");
    setGuestGroup("Amici");
    setGuestCategory("Adulto");
    setGuestRsvp("confermato");
    setGuestDietary("Nessuna");
    setGuestDietaryNote("");
    setGuestHighChair(false);
    setGuestTableId(presetTableId || "");
    guestDialogRef.current?.showModal();
  };

  const openEditGuestDialog = (g: SeatingGuest) => {
    if (isFrozen) return;
    setGuestFormMode("edit");
    setGuestFormId(g.id);
    setGuestName(g.name);
    setGuestGroup(g.group);
    setGuestCategory(g.category);
    setGuestRsvp(g.rsvp);
    setGuestDietary(g.dietary);
    setGuestDietaryNote(g.dietaryNote || "");
    setGuestHighChair(Boolean(g.highChair));
    setGuestTableId(g.tableId || "");
    guestDialogRef.current?.showModal();
  };

  const openBulkDialog = () => {
    if (isFrozen) return;
    setBulkText("");
    bulkDialogRef.current?.showModal();
  };

  // --- Mutations ---
  const handleSaveTableForm = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = tableName.trim();
    if (!cleanName) return;
    const cap = Math.max(2, Math.min(40, Math.round(Number(tableCapacity) || 10)));
    if (tableFormMode === "create") {
      const next: SeatingTable = {
        id: genId("t"),
        name: cleanName.slice(0, 80),
        shape: tableShape,
        capacity: cap,
        zone: tableZone,
        ...(tableNotes.trim() ? { notes: tableNotes.trim().slice(0, 240) } : {}),
      };
      setPlan((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        tables: [...prev.tables, next],
      }));
      showToast(isEng ? `Table "${next.name}" added` : `Tavolo "${next.name}" aggiunto`);
    } else if (tableFormId) {
      setPlan((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        tables: prev.tables.map((t) =>
          t.id === tableFormId
            ? {
                ...t,
                name: cleanName.slice(0, 80),
                shape: tableShape,
                capacity: cap,
                zone: tableZone,
                notes: tableNotes.trim().slice(0, 240) || undefined,
              }
            : t
        ),
      }));
      showToast(isEng ? `Table updated` : `Tavolo aggiornato`);
    }
    tableDialogRef.current?.close();
  };

  const handleDeleteTable = (t: SeatingTable) => {
    if (isFrozen) return;
    const seated = plan.guests.filter((g) => g.tableId === t.id).length;
    const msg = seated > 0
      ? isEng
        ? `Remove "${t.name}"? ${seated} assigned guests will move back to unassigned.`
        : `Eliminare "${t.name}"? I ${seated} invitati assegnati torneranno tra "Da assegnare" senza essere cancellati.`
      : isEng
        ? `Remove "${t.name}"?`
        : `Eliminare "${t.name}"?`;
    if (!window.confirm(msg)) return;
    setPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      tables: prev.tables.filter((x) => x.id !== t.id),
      guests: prev.guests.map((g) => (g.tableId === t.id ? { ...g, tableId: null } : g)),
    }));
    showToast(isEng ? "Table removed" : "Tavolo rimosso");
  };

  const adjustTableCapacity = (tableId: string, delta: number) => {
    if (isFrozen) return;
    setPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      tables: prev.tables.map((t) =>
        t.id === tableId ? { ...t, capacity: Math.max(2, Math.min(40, t.capacity + delta)) } : t
      ),
    }));
  };

  const commitInlineRename = (tableId: string) => {
    const clean = editingTitleValue.trim().slice(0, 80);
    setEditingTitleId(null);
    if (!clean || isFrozen) return;
    setPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      tables: prev.tables.map((t) => (t.id === tableId ? { ...t, name: clean } : t)),
    }));
  };

  const handleSaveGuestForm = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = guestName.trim();
    if (!cleanName) return;
    const targetTableId = guestRsvp === "rifiutato" ? null : guestTableId || null;

    if (guestFormMode === "create") {
      const next: SeatingGuest = {
        id: genId("g"),
        name: cleanName.slice(0, 100),
        group: guestGroup,
        category: guestCategory,
        rsvp: guestRsvp,
        dietary: guestDietary,
        ...(guestDietaryNote.trim() ? { dietaryNote: guestDietaryNote.trim().slice(0, 200) } : {}),
        ...(guestHighChair || guestCategory === "Neonato / Seggiolone" ? { highChair: true } : {}),
        tableId: targetTableId,
      };
      setPlan((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        guests: [...prev.guests, next],
      }));
      showToast(isEng ? `Guest "${next.name}" added` : `Invitato "${next.name}" aggiunto`);
    } else if (guestFormId) {
      setPlan((prev) => ({
        ...prev,
        updatedAt: new Date().toISOString(),
        guests: prev.guests.map((g) =>
          g.id === guestFormId
            ? {
                ...g,
                name: cleanName.slice(0, 100),
                group: guestGroup,
                category: guestCategory,
                rsvp: guestRsvp,
                dietary: guestDietary,
                dietaryNote: guestDietaryNote.trim().slice(0, 200) || undefined,
                highChair: Boolean(guestHighChair || guestCategory === "Neonato / Seggiolone"),
                tableId: targetTableId,
              }
            : g
        ),
      }));
      showToast(isEng ? "Guest updated" : "Invitato aggiornato");
    }
    guestDialogRef.current?.close();
  };

  const handleDeleteGuest = (g: SeatingGuest) => {
    if (isFrozen) return;
    if (!window.confirm(isEng ? `Remove "${g.name}" from guest list?` : `Eliminare "${g.name}" dalla lista invitati?`)) {
      return;
    }
    setPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      guests: prev.guests.filter((x) => x.id !== g.id),
    }));
  };

  const assignGuestToTable = (guestId: string, tableId: string | null) => {
    if (isFrozen) return;
    setPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      guests: prev.guests.map((g) => (g.id === guestId ? { ...g, tableId } : g)),
    }));
  };

  const handleBulkImport = (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkPreview.length === 0) return;
    const newGuests: SeatingGuest[] = bulkPreview.map((item) => ({
      ...item,
      id: genId("g"),
      tableId: null,
    }));
    setPlan((prev) => ({
      ...prev,
      updatedAt: new Date().toISOString(),
      guests: [...prev.guests, ...newGuests],
    }));
    setGuestFilter("unassigned");
    bulkDialogRef.current?.close();
    showToast(
      isEng
        ? `Imported ${newGuests.length} guests`
        : `Importati ${newGuests.length} invitati nella lista "Da assegnare"`
    );
  };

  const handleAutoAssign = () => {
    if (isFrozen) return;
    const res = autoAssignUnassignedGuests(plan);
    if (res.assignedNow === 0) {
      showToast(
        res.remainingUnassigned > 0
          ? isEng
            ? "No free seats left. Add a table or raise capacity."
            : "Nessun posto libero disponibile. Aggiungi un tavolo o aumenta la capienza."
          : isEng
            ? "All confirmed guests are already seated!"
            : "Tutti gli invitati confermati hanno già un tavolo!",
        res.remainingUnassigned > 0 ? "err" : "ok"
      );
      return;
    }
    setPlan(res.plan);
    showToast(
      isEng
        ? `Auto-seated ${res.assignedNow} guests by group`
        : `Assegnati automaticamente ${res.assignedNow} invitati per gruppo` +
            (res.remainingUnassigned > 0 ? ` (${res.remainingUnassigned} senza posto libero)` : "")
    );
  };

  // Drag & Drop handlers
  const handleDragStart = (e: React.DragEvent, guestId: string) => {
    if (isFrozen) return;
    e.dataTransfer.setData("guestId", guestId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDrop = (e: React.DragEvent, tableId: string | null) => {
    e.preventDefault();
    setDragOverTableId(null);
    if (isFrozen) return;
    const guestId = e.dataTransfer.getData("guestId");
    if (guestId) assignGuestToTable(guestId, tableId);
  };

  const dietaryEntries = Object.entries(summary.dietaryCounts).sort((a, b) => b[1] - a[1]);

  return (
    <div className="tda-seating-root" style={{ display: "grid", gap: "1.25rem", fontFamily: "'Outfit', sans-serif" }}>
      <style>{`
        dialog.tda-seating-dialog {
          border: 1px solid #e7ddd0;
          border-radius: 20px;
          padding: 0;
          width: min(94vw, 520px);
          max-height: 90vh;
          background: #ffffff;
          color: #1e1b18;
          box-shadow: 0 24px 60px rgba(30, 27, 24, 0.25);
        }
        dialog.tda-seating-dialog:modal {
          overscroll-behavior: contain;
        }
        dialog.tda-seating-dialog::backdrop {
          overflow: hidden;
          overscroll-behavior: contain;
          background: rgba(28, 25, 23, 0.52);
          backdrop-filter: blur(4px);
        }
        .tda-seating-input {
          width: 100%;
          padding: 0.62rem 0.85rem;
          border-radius: 10px;
          border: 1px solid #d6cbbd;
          background: #fdfbf7;
          color: #1e1b18;
          font-size: 0.9rem;
          font-family: inherit;
        }
        .tda-seating-input:focus {
          outline: 2px solid #e58c2c;
          outline-offset: 1px;
          background: #ffffff;
        }
        .tda-seating-compose-grid {
          display: grid;
          grid-template-columns: minmax(290px, 340px) minmax(0, 1fr);
          gap: 1.25rem;
          align-items: start;
        }
        @media (max-width: 860px) {
          .tda-seating-compose-grid {
            grid-template-columns: 1fr;
          }
        }
        @media print {
          .tda-no-print { display: none !important; }
          .tda-print-sheet {
            box-shadow: none !important;
            border: none !important;
            padding: 0 !important;
          }
          body { background: #ffffff !important; }
        }
      `}</style>

      {/* Toast Feedback */}
      {feedback && (
        <div
          className="tda-no-print"
          role="status"
          aria-live="polite"
          style={{
            padding: "0.75rem 1.1rem",
            borderRadius: "12px",
            fontWeight: 600,
            fontSize: "0.88rem",
            background: feedback.kind === "ok" ? "#ecfdf5" : "#fef2f2",
            color: feedback.kind === "ok" ? "#065f46" : "#991b1b",
            border: `1px solid ${feedback.kind === "ok" ? "#a7f3d0" : "#fecaca"}`,
          }}
        >
          {feedback.kind === "ok" ? "✓ " : "⚠️ "}
          {feedback.text}
        </div>
      )}

      {/* Freeze -10gg Notice */}
      {isFrozen && (
        <div
          className="tda-no-print"
          style={{
            padding: "0.95rem 1.25rem",
            borderRadius: "14px",
            background: "#fef2f2",
            border: "1px solid #fecaca",
            borderLeft: "4px solid #dc2626",
            color: "#991b1b",
            fontSize: "0.9rem",
            fontWeight: 600,
          }}
        >
          🔒{" "}
          {isEng
            ? "Within 10 days of the event, table seating is frozen in read-only mode for kitchen and service orders. You can still print the Kitchen & Maitre sheet."
            : "A meno di 10 giorni dall'evento la disposizione tavoli è congelata in sola lettura per ordini cucina e sala. Potete comunque stampare la Scheda Cucina & Maitre."}
        </div>
      )}

      {/* KPI Summary Strip */}
      <div
        className="tda-no-print"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "0.9rem",
        }}
      >
        <div style={{ background: "#ffffff", border: "1px solid #eae2d6", borderRadius: "16px", padding: "1rem 1.15rem" }}>
          <div style={{ fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px", color: "#e58c2c" }}>
            {isEng ? "Guests" : "Invitati"}
          </div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "#1e1b18", marginTop: "0.2rem" }}>
            {summary.confirmedGuests} <span style={{ fontSize: "0.92rem", color: "#78716c", fontWeight: 500 }}>/ {summary.totalGuests}</span>
          </div>
          <div style={{ fontSize: "0.76rem", color: "#6a6764", marginTop: "0.2rem" }}>
            {summary.adultsCount} {isEng ? "adults" : "adulti"} · {summary.childrenCount} {isEng ? "kids" : "bimbi"} · {summary.highChairsCount} {isEng ? "high chairs" : "seggioloni"}
          </div>
        </div>

        <div style={{ background: "#ffffff", border: "1px solid #eae2d6", borderRadius: "16px", padding: "1rem 1.15rem" }}>
          <div style={{ fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px", color: "#166534" }}>
            {isEng ? "Seating Progress" : "Sistemazione"}
          </div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "#1e1b18", marginTop: "0.2rem" }}>
            {summary.assignedCount} <span style={{ fontSize: "0.92rem", color: "#78716c", fontWeight: 500 }}>{isEng ? "seated" : "seduti"}</span>
          </div>
          <div style={{ fontSize: "0.76rem", marginTop: "0.2rem", color: summary.unassignedCount > 0 ? "#c2410c" : "#166534", fontWeight: 700 }}>
            {summary.unassignedCount > 0
              ? `${summary.unassignedCount} ${isEng ? "to assign" : "da assegnare"}`
              : isEng ? "All guests seated!" : "Tutti sistemati!"}
          </div>
        </div>

        <div style={{ background: "#ffffff", border: "1px solid #eae2d6", borderRadius: "16px", padding: "1rem 1.15rem" }}>
          <div style={{ fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px", color: "#57534e" }}>
            {isEng ? "Tables & Capacity" : "Tavoli & Capienza"}
          </div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "#1e1b18", marginTop: "0.2rem" }}>
            {plan.tables.length} <span style={{ fontSize: "0.92rem", color: "#78716c", fontWeight: 500 }}>{isEng ? "tables" : "tavoli"}</span>
          </div>
          <div style={{ fontSize: "0.76rem", marginTop: "0.2rem", color: summary.overCapacityTables.length > 0 ? "#dc2626" : "#6a6764", fontWeight: summary.overCapacityTables.length > 0 ? 700 : 500 }}>
            {summary.assignedCount} / {summary.totalCapacity} {isEng ? "seats used" : "posti occupati"}
            {summary.overCapacityTables.length > 0
              ? ` · ${summary.overCapacityTables.length} ${isEng ? "over limit!" : "oltre capienza!"}`
              : ""}
          </div>
        </div>

        <div style={{ background: "#ffffff", border: "1px solid #eae2d6", borderRadius: "16px", padding: "1rem 1.15rem" }}>
          <div style={{ fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "1px", color: "#b45309" }}>
            {isEng ? "Dietary Notes" : "Esigenze Alimentari"}
          </div>
          <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "#1e1b18", marginTop: "0.2rem" }}>
            {Object.values(summary.dietaryCounts).reduce((a, b) => a + b, 0)}
          </div>
          <div style={{ fontSize: "0.74rem", color: "#6a6764", marginTop: "0.2rem", display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            {dietaryEntries.length === 0 ? (
              <span>{isEng ? "None recorded" : "Nessuna segnalata"}</span>
            ) : (
              dietaryEntries.slice(0, 3).map(([label, cnt]) => (
                <span key={label} style={{ background: DIETARY_COLOR_MAP[label]?.bg || "#fff7ed", color: DIETARY_COLOR_MAP[label]?.color || "#9a3412", padding: "0.08rem 0.4rem", borderRadius: "999px", fontWeight: 700 }}>
                  {cnt} {label}
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      {/* View Switcher + Quick Actions Bar */}
      <div
        className="tda-no-print"
        style={{
          background: "#ffffff",
          border: "1px solid #eae2d6",
          borderRadius: "18px",
          padding: "0.85rem 1.1rem",
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {(
            [
              { id: "compose", label: isEng ? "🪑 Compose Tables" : "🪑 Composizione Tavoli" },
              { id: "floorplan", label: isEng ? "🗺️ Visual Floor Plan" : "🗺️ Pianta Sala Visuale" },
              { id: "kitchen", label: isEng ? "🍽️ Kitchen & Maitre Sheet" : "🍽️ Scheda Cucina & Maitre" },
            ] as Array<{ id: ViewTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setViewTab(t.id)}
              style={{
                padding: "0.52rem 0.95rem",
                borderRadius: "10px",
                border: "none",
                cursor: "pointer",
                fontSize: "0.84rem",
                fontWeight: 700,
                background: viewTab === t.id ? "#1e1b18" : "#f5f1ea",
                color: viewTab === t.id ? "#ffffff" : "#57534e",
                fontFamily: "inherit",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.45rem" }}>
          {!isFrozen && (
            <>
              <button
                type="button"
                onClick={openCreateTableDialog}
                style={{ padding: "0.52rem 0.95rem", borderRadius: "10px", border: "none", background: "#166534", color: "#fff", fontWeight: 700, fontSize: "0.82rem", cursor: "pointer", fontFamily: "inherit" }}
              >
                + {isEng ? "New Table" : "Nuovo Tavolo"}
              </button>
              <button
                type="button"
                onClick={() => openCreateGuestDialog(null)}
                style={{ padding: "0.52rem 0.95rem", borderRadius: "10px", border: "1px solid #e58c2c", background: "#fffbeb", color: "#9a5a10", fontWeight: 700, fontSize: "0.82rem", cursor: "pointer", fontFamily: "inherit" }}
              >
                + {isEng ? "Add Guest" : "Aggiungi Invitato"}
              </button>
              <button
                type="button"
                onClick={openBulkDialog}
                style={{ padding: "0.52rem 0.85rem", borderRadius: "10px", border: "1px solid #dcd3c5", background: "#ffffff", color: "#1e1b18", fontWeight: 600, fontSize: "0.82rem", cursor: "pointer", fontFamily: "inherit" }}
              >
                📋 {isEng ? "Bulk Import" : "Importa Lista"}
              </button>
              <button
                type="button"
                onClick={handleAutoAssign}
                style={{ padding: "0.52rem 0.85rem", borderRadius: "10px", border: "1px solid #d8b4fe", background: "#faf5ff", color: "#6b21a8", fontWeight: 700, fontSize: "0.82rem", cursor: "pointer", fontFamily: "inherit" }}
              >
                ✨ {isEng ? "Auto-Seat Groups" : "Auto-Assegna"}
              </button>
            </>
          )}

          {canPersist && (
            <button
              type="button"
              onClick={() => void persistPlanNow(plan)}
              disabled={saveStatus === "saving"}
              style={{
                padding: "0.52rem 0.85rem",
                borderRadius: "10px",
                border: `1px solid ${saveStatus === "error" ? "#fca5a5" : "#d6cbbd"}`,
                background: saveStatus === "error" ? "#fef2f2" : saveStatus === "saved" ? "#ecfdf5" : "#faf8f5",
                color: saveStatus === "error" ? "#991b1b" : saveStatus === "saved" ? "#065f46" : "#44403c",
                fontWeight: 700,
                fontSize: "0.78rem",
                cursor: saveStatus === "saving" ? "wait" : "pointer",
                fontFamily: "inherit",
              }}
              title={saveErrorText || (lastSavedAt ? `${isEng ? "Last saved" : "Ultimo salvataggio"}: ${new Date(lastSavedAt).toLocaleTimeString("it-IT")}` : "")}
            >
              {saveStatus === "saving"
                ? isEng ? "⏳ Saving..." : "⏳ Salvataggio..."
                : saveStatus === "error"
                  ? isEng ? "⚠️ Retry Save" : "⚠️ Riprova Salva"
                  : saveStatus === "saved"
                    ? isEng ? "✓ Saved" : "✓ Salvato"
                    : isEng ? "💾 Save Now" : "💾 Salva"}
            </button>
          )}
        </div>
      </div>

      {/* ================= VIEW 1: COMPOSIZIONE TAVOLI ================= */}
      {viewTab === "compose" && (
        <div className="tda-seating-compose-grid">
          {/* Colonna Sinistra: Lista Invitati */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isFrozen) setDragOverTableId("unassigned");
            }}
            onDragLeave={() => setDragOverTableId((prev) => (prev === "unassigned" ? null : prev))}
            onDrop={(e) => handleDrop(e, null)}
            style={{
              background: dragOverTableId === "unassigned" ? "#fff7ed" : "#ffffff",
              borderRadius: "20px",
              border: dragOverTableId === "unassigned" ? "2px dashed #e58c2c" : "1px solid #eae2d6",
              boxShadow: "0 8px 24px rgba(0,0,0,0.03)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              maxHeight: "760px",
            }}
          >
            <div style={{ padding: "1.1rem 1.2rem", borderBottom: "1px solid #eee7de", background: "#fdfbf7" }}>
              <div style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "1px", color: "#e58c2c", fontWeight: 800 }}>
                {isEng ? "GUEST LIST" : "LISTA INVITATI"}
              </div>
              <input
                type="search"
                className="tda-seating-input"
                aria-label={isEng ? "Search guests" : "Cerca invitati"}
                placeholder={isEng ? "Search name, group, diet..." : "Cerca nome, gruppo o dieta..."}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ marginTop: "0.6rem" }}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.6rem" }}>
                {(
                  [
                    { id: "unassigned", label: `${isEng ? "Unassigned" : "Da assegnare"} (${summary.unassignedCount})` },
                    { id: "all", label: `${isEng ? "All" : "Tutti"} (${plan.guests.length})` },
                    { id: "dietary", label: isEng ? "Dietary" : "Diete" },
                    { id: "kids", label: isEng ? "Kids" : "Bimbi" },
                    { id: "pending", label: isEng ? "Pending" : "In attesa" },
                  ] as Array<{ id: GuestFilter; label: string }>
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setGuestFilter(pill.id)}
                    style={{
                      padding: "0.24rem 0.55rem",
                      borderRadius: "999px",
                      border: guestFilter === pill.id ? "1px solid #e58c2c" : "1px solid #e2d7c7",
                      background: guestFilter === pill.id ? "#e58c2c" : "#ffffff",
                      color: guestFilter === pill.id ? "#ffffff" : "#5a554e",
                      fontSize: "0.72rem",
                      fontWeight: 700,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ flex: 1, padding: "0.9rem", overflowY: "auto", background: "#faf8f5", display: "grid", gap: "0.6rem", alignContent: "start" }}>
              {filteredGuests.map((guest) => {
                const dietStyle = guest.dietary !== "Nessuna" ? DIETARY_COLOR_MAP[guest.dietary] : null;
                return (
                  <div
                    key={guest.id}
                    draggable={!isFrozen && guest.rsvp !== "rifiutato"}
                    onDragStart={(e) => handleDragStart(e, guest.id)}
                    style={{
                      background: "#ffffff",
                      padding: "0.75rem 0.85rem",
                      borderRadius: "12px",
                      border: "1px solid #e7ddd0",
                      cursor: isFrozen ? "default" : "grab",
                      opacity: guest.rsvp === "rifiutato" ? 0.55 : 1,
                      display: "grid",
                      gap: "0.45rem",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.4rem" }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, color: "#1e1b18", fontSize: "0.9rem", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {guest.name}
                        </div>
                        <div style={{ fontSize: "0.73rem", color: "#6a6764", display: "flex", flexWrap: "wrap", gap: "0.3rem", marginTop: "0.1rem" }}>
                          <span>{guest.group}</span>
                          {guest.category !== "Adulto" && <span>· {guest.category}</span>}
                          {guest.rsvp !== "confermato" && (
                            <span style={{ color: guest.rsvp === "rifiutato" ? "#dc2626" : "#b45309", fontWeight: 700 }}>
                              · {getRsvpLabel(guest.rsvp, isEng)}
                            </span>
                          )}
                        </div>
                      </div>
                      {!isFrozen && (
                        <div style={{ display: "flex", gap: "0.2rem", flexShrink: 0 }}>
                          <button
                            type="button"
                            onClick={() => openEditGuestDialog(guest)}
                            aria-label={`${isEng ? "Edit" : "Modifica"} ${guest.name}`}
                            style={{ border: "none", background: "transparent", cursor: "pointer", padding: "0.15rem 0.3rem", fontSize: "0.82rem" }}
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGuest(guest)}
                            aria-label={`${isEng ? "Delete" : "Elimina"} ${guest.name}`}
                            style={{ border: "none", background: "transparent", cursor: "pointer", padding: "0.15rem 0.3rem", fontSize: "0.82rem", color: "#dc2626" }}
                          >
                            🗑️
                          </button>
                        </div>
                      )}
                    </div>

                    {dietStyle && (
                      <span
                        style={{
                          justifySelf: "start",
                          background: dietStyle.bg,
                          color: dietStyle.color,
                          border: `1px solid ${dietStyle.border}`,
                          fontSize: "0.7rem",
                          padding: "0.14rem 0.45rem",
                          borderRadius: "999px",
                          fontWeight: 700,
                        }}
                      >
                        ● {guest.dietary}
                        {guest.dietaryNote ? ` (${guest.dietaryNote})` : ""}
                      </span>
                    )}

                    {/* Selezione diretta tavolo (accessibile da tastiera e mobile/iPad) */}
                    {!isFrozen && guest.rsvp !== "rifiutato" && (
                      <select
                        aria-label={`${isEng ? "Assign table for" : "Assegna tavolo per"} ${guest.name}`}
                        value={guest.tableId || ""}
                        onChange={(e) => assignGuestToTable(guest.id, e.target.value || null)}
                        style={{
                          width: "100%",
                          padding: "0.34rem 0.5rem",
                          borderRadius: "8px",
                          border: "1px solid #dfd6c9",
                          background: "#fcfaf6",
                          fontSize: "0.76rem",
                          color: "#1e1b18",
                          fontFamily: "inherit",
                        }}
                      >
                        <option value="">{isEng ? "— Unassigned —" : "— Da assegnare —"}</option>
                        {plan.tables.map((t) => {
                          const occ = plan.guests.filter((x) => x.tableId === t.id && x.rsvp !== "rifiutato").length;
                          return (
                            <option key={t.id} value={t.id}>
                              {t.name} ({occ}/{t.capacity})
                            </option>
                          );
                        })}
                      </select>
                    )}
                  </div>
                );
              })}

              {filteredGuests.length === 0 && (
                <div style={{ textAlign: "center", padding: "1.8rem 1rem", color: "#8c8479", fontSize: "0.86rem", border: "2px dashed #e2d7c7", borderRadius: "12px" }}>
                  {guestFilter === "unassigned" && plan.guests.length > 0
                    ? isEng ? "All guests have been seated!" : "Tutti gli invitati confermati hanno un posto!"
                    : plan.guests.length === 0
                      ? isEng ? "No guests yet. Click '+ Add Guest' or 'Bulk Import'." : "Nessun invitato inserito. Usa '+ Aggiungi Invitato' o 'Importa Lista'."
                      : isEng ? "No guests match this filter." : "Nessun invitato corrisponde ai filtri."}
                </div>
              )}
            </div>
          </div>

          {/* Colonna Destra: Griglia Tavoli */}
          <div
            style={{
              background: "#ffffff",
              borderRadius: "20px",
              border: "1px solid #eae2d6",
              boxShadow: "0 8px 24px rgba(0,0,0,0.03)",
              overflow: "hidden",
            }}
          >
            <div style={{ padding: "1.1rem 1.35rem", borderBottom: "1px solid #eee7de", background: "#fdfbf7", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
              <div>
                <div style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "1px", color: "#166534", fontWeight: 800 }}>
                  {isEng ? "TABLE LAYOUT" : "DISPOSIZIONE TAVOLI"}
                </div>
                <h3 style={{ margin: "0.15rem 0 0 0", fontSize: "1.2rem", fontFamily: "serif", color: "#1e1b18" }}>
                  {isEng ? "Drag or select guests to compose each table" : "Trascina o assegna gli invitati a ogni tavolo"}
                </h3>
              </div>
              {!isFrozen && (
                <button
                  type="button"
                  onClick={openCreateTableDialog}
                  style={{ padding: "0.45rem 0.9rem", borderRadius: "10px", border: "none", background: "#166534", color: "#fff", fontSize: "0.82rem", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
                >
                  + {isEng ? "Add Table" : "Nuovo Tavolo"}
                </button>
              )}
            </div>

            <div style={{ padding: "1.25rem", background: "#faf8f5", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: "1rem", alignContent: "start" }}>
              {plan.tables.map((table) => {
                const tableGuests = plan.guests.filter((g) => g.tableId === table.id && g.rsvp !== "rifiutato");
                const isOver = tableGuests.length > table.capacity;
                const isFull = tableGuests.length === table.capacity;
                const isDragHover = dragOverTableId === table.id;
                const dietaryInTable = tableGuests.filter((g) => g.dietary !== "Nessuna");

                return (
                  <div
                    key={table.id}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!isFrozen) setDragOverTableId(table.id);
                    }}
                    onDragLeave={() => setDragOverTableId((prev) => (prev === table.id ? null : prev))}
                    onDrop={(e) => handleDrop(e, table.id)}
                    style={{
                      background: "#ffffff",
                      borderRadius: "16px",
                      border: `2px solid ${isDragHover ? "#e58c2c" : isOver ? "#dc2626" : isFull ? "#166534" : "#e7ddd0"}`,
                      boxShadow: isDragHover ? "0 10px 24px rgba(229,140,44,0.2)" : "0 4px 12px rgba(0,0,0,0.03)",
                      display: "flex",
                      flexDirection: "column",
                      overflow: "hidden",
                    }}
                  >
                    {/* Header Tavolo con Anteprima Posti & Rinomina Inline */}
                    <div
                      style={{
                        padding: "0.95rem 1rem",
                        borderBottom: "1px solid #eee7de",
                        background: isOver ? "#fef2f2" : isFull ? "#f0fdf4" : "#fdfbf7",
                        display: "grid",
                        gap: "0.55rem",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5rem" }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          {editingTitleId === table.id ? (
                            <div style={{ display: "flex", gap: "0.3rem", alignItems: "center" }}>
                              <input
                                type="text"
                                autoFocus
                                className="tda-seating-input"
                                aria-label={isEng ? "Table name" : "Nome tavolo"}
                                value={editingTitleValue}
                                onChange={(e) => setEditingTitleValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    if (e.nativeEvent.isComposing || (e as any).keyCode === 229) return;
                                    commitInlineRename(table.id);
                                  } else if (e.key === "Escape") {
                                    setEditingTitleId(null);
                                  }
                                }}
                                onBlur={() => commitInlineRename(table.id)}
                                style={{ padding: "0.28rem 0.5rem", fontSize: "0.92rem", fontWeight: 700 }}
                              />
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isFrozen}
                              onClick={() => {
                                setEditingTitleId(table.id);
                                setEditingTitleValue(table.name);
                              }}
                              title={isFrozen ? "" : isEng ? "Click to rename table" : "Clicca per rinominare il tavolo"}
                              style={{
                                border: "none",
                                background: "transparent",
                                padding: 0,
                                margin: 0,
                                textAlign: "left",
                                fontSize: "1.05rem",
                                fontWeight: 700,
                                color: "#1e1b18",
                                cursor: isFrozen ? "default" : "pointer",
                                fontFamily: "serif",
                              }}
                            >
                              {table.name} {!isFrozen && <span style={{ fontSize: "0.72rem", color: "#9c9286" }}>✎</span>}
                            </button>
                          )}
                          <div style={{ fontSize: "0.72rem", color: "#6a6764", marginTop: "0.2rem", display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
                            <span style={{ background: "#f3ede3", padding: "0.08rem 0.45rem", borderRadius: "999px", fontWeight: 600 }}>
                              {getShapeLabel(table.shape, isEng)}
                            </span>
                            {table.zone && (
                              <span style={{ background: "#f5f5f4", padding: "0.08rem 0.45rem", borderRadius: "999px", fontWeight: 600 }}>
                                {table.zone}
                              </span>
                            )}
                          </div>
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.25rem" }}>
                          <span style={{ fontSize: "0.86rem", fontWeight: 800, color: isOver ? "#dc2626" : isFull ? "#166534" : "#44403c" }}>
                            {tableGuests.length} / {table.capacity}
                          </span>
                          {!isFrozen && (
                            <div style={{ display: "flex", gap: "0.2rem", alignItems: "center" }}>
                              <button
                                type="button"
                                onClick={() => adjustTableCapacity(table.id, -1)}
                                aria-label={isEng ? "Decrease seats" : "Riduci posti"}
                                style={{ width: "22px", height: "22px", borderRadius: "6px", border: "1px solid #d6cbbd", background: "#fff", cursor: "pointer", fontWeight: 700, lineHeight: 1 }}
                              >
                                −
                              </button>
                              <button
                                type="button"
                                onClick={() => adjustTableCapacity(table.id, 1)}
                                aria-label={isEng ? "Increase seats" : "Aumenta posti"}
                                style={{ width: "22px", height: "22px", borderRadius: "6px", border: "1px solid #d6cbbd", background: "#fff", cursor: "pointer", fontWeight: 700, lineHeight: 1 }}
                              >
                                +
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditTableDialog(table)}
                                aria-label={`${isEng ? "Edit table" : "Modifica tavolo"} ${table.name}`}
                                style={{ width: "24px", height: "22px", borderRadius: "6px", border: "1px solid #d6cbbd", background: "#fff", cursor: "pointer", fontSize: "0.72rem" }}
                              >
                                ✏️
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteTable(table)}
                                aria-label={`${isEng ? "Delete table" : "Elimina tavolo"} ${table.name}`}
                                style={{ width: "24px", height: "22px", borderRadius: "6px", border: "1px solid #fecaca", background: "#fef2f2", color: "#dc2626", cursor: "pointer", fontSize: "0.72rem" }}
                              >
                                🗑️
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.6rem" }}>
                        <TableSeatPreview shape={table.shape} capacity={table.capacity} guests={tableGuests} />
                        {dietaryInTable.length > 0 && (
                          <div style={{ fontSize: "0.7rem", color: "#9a3412", background: "#fff7ed", border: "1px solid #fed7aa", borderRadius: "8px", padding: "0.3rem 0.5rem", fontWeight: 600 }}>
                            🍽️ {dietaryInTable.length} {isEng ? "dietary" : "esigenze"}: {Array.from(new Set(dietaryInTable.map((g) => g.dietary))).join(", ")}
                          </div>
                        )}
                      </div>
                      {table.notes && (
                        <div style={{ fontSize: "0.73rem", color: "#78716c", fontStyle: "italic" }}>
                          📝 {table.notes}
                        </div>
                      )}
                    </div>

                    {/* Lista Partecipanti nel Tavolo */}
                    <div style={{ flex: 1, padding: "0.85rem", display: "grid", gap: "0.45rem", alignContent: "start", minHeight: "120px" }}>
                      {tableGuests.map((guest) => {
                        const dietColor = guest.dietary !== "Nessuna" ? DIETARY_COLOR_MAP[guest.dietary] : null;
                        return (
                          <div
                            key={guest.id}
                            draggable={!isFrozen}
                            onDragStart={(e) => handleDragStart(e, guest.id)}
                            style={{
                              background: "#faf8f5",
                              padding: "0.48rem 0.7rem",
                              borderRadius: "9px",
                              border: "1px solid #e7ddd0",
                              fontSize: "0.84rem",
                              color: "#1e1b18",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "0.4rem",
                              cursor: isFrozen ? "default" : "grab",
                            }}
                          >
                            <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
                              {dietColor && (
                                <span
                                  title={`${guest.dietary}${guest.dietaryNote ? ` — ${guest.dietaryNote}` : ""}`}
                                  style={{ width: "8px", height: "8px", borderRadius: "999px", background: dietColor.dot, display: "inline-block", flexShrink: 0 }}
                                />
                              )}
                              <span style={{ fontWeight: 600 }}>{guest.name}</span>
                              {guest.category !== "Adulto" && (
                                <span style={{ fontSize: "0.68rem", color: "#6b21a8", background: "#f5f3ff", padding: "0.05rem 0.35rem", borderRadius: "999px", fontWeight: 700 }}>
                                  {guest.category === "Bambino (3-12)" ? "Bimbo" : guest.category === "Neonato / Seggiolone" ? "Seggiolone" : "Forn."}
                                </span>
                              )}
                            </div>
                            {!isFrozen && (
                              <div style={{ display: "flex", gap: "0.18rem", flexShrink: 0 }}>
                                <button
                                  type="button"
                                  onClick={() => openEditGuestDialog(guest)}
                                  aria-label={`${isEng ? "Edit" : "Modifica"} ${guest.name}`}
                                  style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: "0.75rem", padding: "0.1rem 0.25rem" }}
                                >
                                  ✏️
                                </button>
                                <button
                                  type="button"
                                  onClick={() => assignGuestToTable(guest.id, null)}
                                  aria-label={`${isEng ? "Unseat" : "Togli dal tavolo"} ${guest.name}`}
                                  title={isEng ? "Move back to unassigned" : "Riporta tra Da assegnare"}
                                  style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: "0.82rem", fontWeight: 800, color: "#78716c", padding: "0.1rem 0.25rem" }}
                                >
                                  ✕
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {tableGuests.length === 0 && (
                        <div style={{ textAlign: "center", color: "#9c9286", fontSize: "0.82rem", padding: "1rem 0.5rem", border: "1px dashed #e2d7c7", borderRadius: "10px" }}>
                          {isEng ? "Drop guests here or choose below" : "Trascina qui gli invitati o seleziona qui sotto"}
                        </div>
                      )}
                    </div>

                    {/* Aggiunta Rapida Ospite Direttamente nel Tavolo */}
                    {!isFrozen && (
                      <div style={{ padding: "0.65rem 0.85rem", borderTop: "1px solid #f1ece4", background: "#fcfaf6", display: "flex", gap: "0.4rem", alignItems: "center" }}>
                        <select
                          aria-label={`${isEng ? "Add existing guest to" : "Aggiungi invitato esistente a"} ${table.name}`}
                          value=""
                          onChange={(e) => {
                            if (e.target.value) assignGuestToTable(e.target.value, table.id);
                          }}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            padding: "0.35rem 0.5rem",
                            borderRadius: "8px",
                            border: "1px solid #dcd3c5",
                            background: "#ffffff",
                            fontSize: "0.76rem",
                            fontFamily: "inherit",
                            color: "#1e1b18",
                          }}
                        >
                          <option value="">
                            {unassignedActiveGuests.length > 0
                              ? isEng ? `+ Assign guest (${unassignedActiveGuests.length})…` : `+ Inserisci invitato (${unassignedActiveGuests.length})…`
                              : isEng ? "No unassigned guests" : "Nessun invitato libero"}
                          </option>
                          {unassignedActiveGuests.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} ({u.group})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => openCreateGuestDialog(table.id)}
                          title={isEng ? "Create new guest at this table" : "Crea un nuovo invitato direttamente qui"}
                          style={{
                            padding: "0.34rem 0.6rem",
                            borderRadius: "8px",
                            border: "1px solid #e58c2c",
                            background: "#fffbeb",
                            color: "#9a5a10",
                            fontSize: "0.74rem",
                            fontWeight: 700,
                            cursor: "pointer",
                            whiteSpace: "nowrap",
                            fontFamily: "inherit",
                          }}
                        >
                          + {isEng ? "New" : "Nuovo"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {plan.tables.length === 0 && (
                <div style={{ gridColumn: "1 / -1", textAlign: "center", padding: "3rem 1.5rem", color: "#78716c", border: "2px dashed #e2d7c7", borderRadius: "16px" }}>
                  <p style={{ margin: "0 0 0.8rem 0" }}>
                    {isEng ? "No tables created yet." : "Nessun tavolo presente. Inizia creando il primo tavolo!"}
                  </p>
                  {!isFrozen && (
                    <button
                      type="button"
                      onClick={openCreateTableDialog}
                      style={{ padding: "0.6rem 1.2rem", borderRadius: "10px", border: "none", background: "#166534", color: "#fff", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      + {isEng ? "New Table" : "Nuovo Tavolo"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================= VIEW 2: PIANTA SALA VISUALE ================= */}
      {viewTab === "floorplan" && (
        <div style={{ background: "#ffffff", border: "1px solid #eae2d6", borderRadius: "20px", padding: "1.5rem", display: "grid", gap: "1.5rem" }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
            <div>
              <h3 style={{ margin: 0, fontSize: "1.3rem", fontFamily: "serif", color: "#1e1b18" }}>
                {isEng ? "Visual Room Layout by Area" : "Pianta Sala Visuale per Area"}
              </h3>
              <p style={{ margin: "0.2rem 0 0 0", fontSize: "0.84rem", color: "#6a6764" }}>
                {isEng
                  ? "Colored seat dots highlight dietary needs at a glance. Click any table to edit or rename."
                  : "I pallini colorati evidenziano a colpo d'occhio le esigenze alimentari ai tavoli. Clicca un tavolo per modificarlo."}
              </p>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem", fontSize: "0.74rem", fontWeight: 700 }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}><i style={{ width: 9, height: 9, borderRadius: "999px", background: "#166534", display: "inline-block" }} /> Standard</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}><i style={{ width: 9, height: 9, borderRadius: "999px", background: "#f3eee6", border: "1px solid #c7baa8", display: "inline-block" }} /> {isEng ? "Free seat" : "Posto libero"}</span>
              {Object.entries(DIETARY_COLOR_MAP).slice(0, 4).map(([label, style]) => (
                <span key={label} style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                  <i style={{ width: 9, height: 9, borderRadius: "999px", background: style.dot, display: "inline-block" }} /> {label}
                </span>
              ))}
            </div>
          </div>

          {tablesByZone.map(([zone, zoneTables]) => (
            <div key={zone} style={{ background: "#faf8f5", border: "1px solid #ece3d5", borderRadius: "18px", padding: "1.2rem" }}>
              <div style={{ fontSize: "0.78rem", textTransform: "uppercase", letterSpacing: "1.4px", color: "#b8761f", fontWeight: 800, marginBottom: "1rem" }}>
                🏛️ {zone} ({zoneTables.length} {zoneTables.length === 1 ? (isEng ? "table" : "tavolo") : (isEng ? "tables" : "tavoli")})
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "1rem" }}>
                {zoneTables.map((t) => {
                  const tGuests = plan.guests.filter((g) => g.tableId === t.id && g.rsvp !== "rifiutato");
                  const over = tGuests.length > t.capacity;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => (isFrozen ? setViewTab("compose") : openEditTableDialog(t))}
                      style={{
                        background: "#ffffff",
                        border: `2px solid ${over ? "#dc2626" : t.shape === "sweetheart" ? "#e58c2c" : "#e5dacb"}`,
                        borderRadius: "18px",
                        padding: "1rem",
                        display: "grid",
                        justifyItems: "center",
                        gap: "0.55rem",
                        cursor: "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      <div style={{ fontFamily: "serif", fontSize: "1.02rem", fontWeight: 700, color: "#1e1b18" }}>{t.name}</div>
                      <TableSeatPreview shape={t.shape} capacity={t.capacity} guests={tGuests} />
                      <div style={{ fontSize: "0.78rem", fontWeight: 700, color: over ? "#dc2626" : "#166534" }}>
                        {tGuests.length} / {t.capacity} {isEng ? "seats" : "posti"} · {getShapeLabel(t.shape, isEng)}
                      </div>
                      {tGuests.length > 0 && (
                        <div style={{ fontSize: "0.7rem", color: "#6a6764", textAlign: "center", lineHeight: 1.4 }}>
                          {tGuests.slice(0, 4).map((g) => g.name.split(" ")[0]).join(", ")}
                          {tGuests.length > 4 ? ` +${tGuests.length - 4}` : ""}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ================= VIEW 3: SCHEDA CUCINA & MAITRE ================= */}
      {viewTab === "kitchen" && (
        <div
          className="tda-print-sheet"
          style={{
            background: "#ffffff",
            border: "1px solid #eae2d6",
            borderRadius: "20px",
            padding: "1.8rem",
            display: "grid",
            gap: "1.4rem",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "1rem", borderBottom: "2px solid #f0e8dc", paddingBottom: "1rem" }}>
            <div>
              <div style={{ fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "1.6px", color: "#e58c2c", fontWeight: 800 }}>
                La Terra degli Aranci · {isEng ? "Kitchen & Maitre Sheet" : "Scheda Cucina & Maitre"}
              </div>
              <h3 style={{ margin: "0.25rem 0", fontFamily: "serif", fontSize: "1.45rem", color: "#1e1b18" }}>
                {coupleName || (isEng ? "Wedding Reception" : "Ricevimento Matrimonio")}
                {eventDate ? ` — ${new Date(eventDate).toLocaleDateString(isEng ? "en-US" : "it-IT", { day: "numeric", month: "long", year: "numeric" })}` : ""}
              </h3>
              <div style={{ fontSize: "0.86rem", color: "#57534e" }}>
                {summary.confirmedGuests} {isEng ? "confirmed" : "confermati"} · {summary.adultsCount} {isEng ? "adults" : "adulti"} · {summary.childrenCount} {isEng ? "children (3-12)" : "bambini (3-12)"} · {summary.highChairsCount} {isEng ? "high chairs" : "seggioloni"} · {summary.vendorsCount} {isEng ? "vendors" : "fornitori"}
              </div>
            </div>
            <button
              type="button"
              className="tda-no-print"
              onClick={() => window.print()}
              style={{
                padding: "0.6rem 1.15rem",
                borderRadius: "10px",
                border: "none",
                background: "#1e1b18",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: "0.84rem",
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              🖨️ {isEng ? "Print / Save PDF" : "Stampa / Salva PDF"}
            </button>
          </div>

          {dietaryEntries.length > 0 && (
            <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "12px", padding: "0.95rem 1.1rem" }}>
              <div style={{ fontSize: "0.82rem", fontWeight: 800, color: "#92400e", marginBottom: "0.45rem" }}>
                {isEng ? "Dietary summary for kitchen" : "Riepilogo esigenze alimentari per cucina"}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                {dietaryEntries.map(([label, cnt]) => (
                  <span key={label} style={{ background: "#ffffff", border: "1px solid #fcd34d", color: "#78350f", padding: "0.22rem 0.65rem", borderRadius: "999px", fontSize: "0.8rem", fontWeight: 700 }}>
                    {cnt}× {label}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.86rem" }}>
              <thead>
                <tr style={{ borderBottom: "2px solid #e7ddd0", textAlign: "left", color: "#57534e", fontSize: "0.76rem", textTransform: "uppercase" }}>
                  <th style={{ padding: "0.6rem 0.5rem" }}>{isEng ? "Table" : "Tavolo"}</th>
                  <th style={{ padding: "0.6rem 0.5rem" }}>{isEng ? "Area" : "Zona"}</th>
                  <th style={{ padding: "0.6rem 0.5rem" }}>{isEng ? "Counts" : "Coperti"}</th>
                  <th style={{ padding: "0.6rem 0.5rem" }}>{isEng ? "Guests & Dietary Notes" : "Invitati & Note Cucina"}</th>
                </tr>
              </thead>
              <tbody>
                {summary.kitchenByTable.map((row) => (
                  <tr key={row.tableId} style={{ borderBottom: "1px solid #f0e8dc", verticalAlign: "top" }}>
                    <td style={{ padding: "0.7rem 0.5rem", fontWeight: 700, color: "#1e1b18", whiteSpace: "nowrap" }}>
                      {row.name}
                      <div style={{ fontSize: "0.72rem", fontWeight: 500, color: "#78716c" }}>{getShapeLabel(row.shape, isEng)}</div>
                    </td>
                    <td style={{ padding: "0.7rem 0.5rem", color: "#57534e", whiteSpace: "nowrap" }}>{row.zone}</td>
                    <td style={{ padding: "0.7rem 0.5rem", color: "#1e1b18", whiteSpace: "nowrap" }}>
                      <strong>{row.occupied}/{row.capacity}</strong>
                      <div style={{ fontSize: "0.72rem", color: "#6a6764" }}>
                        {row.adults} Ad · {row.children} B · {row.highChairs} S
                      </div>
                    </td>
                    <td style={{ padding: "0.7rem 0.5rem", color: "#292524" }}>
                      {row.allGuests.length === 0 ? (
                        <span style={{ color: "#a8a29e" }}>—</span>
                      ) : (
                        <div style={{ display: "grid", gap: "0.2rem" }}>
                          <div>{row.allGuests.map((g) => g.name).join(", ")}</div>
                          {row.dietaryGuests.length > 0 && (
                            <div style={{ fontSize: "0.78rem", color: "#9a3412", fontWeight: 700 }}>
                              {row.dietaryGuests
                                .map((dg) => `${dg.name}: ${dg.dietary}${dg.dietaryNote ? ` (${dg.dietaryNote})` : ""}`)
                                .join(" · ")}
                            </div>
                          )}
                          {row.notes && <div style={{ fontSize: "0.75rem", color: "#78716c", fontStyle: "italic" }}>{row.notes}</div>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ fontSize: "0.78rem", color: "#78716c", background: "#faf8f5", padding: "0.75rem 1rem", borderRadius: "10px", border: "1px solid #ece3d5" }}>
            <strong>{isEng ? "Art. 4-ter Notice:" : "Nota Art. 4-ter:"}</strong>{" "}
            {isEng
              ? "For severe food allergies or medical dietary requirements, please notify Management directly before final kitchen orders."
              : "Per allergie alimentari gravi o esigenze mediche particolari si prega di informare direttamente la Direzione prima dell'ordine finale cucina."}
          </div>
        </div>
      )}

      {/* ================= NATIVE DIALOG: NUOVO / MODIFICA TAVOLO ================= */}
      <dialog
        ref={tableDialogRef}
        className="tda-seating-dialog"
        aria-labelledby="tda-table-dialog-title"
        {...({ closedby: "any" } as any)}
      >
        <form onSubmit={handleSaveTableForm} style={{ padding: "1.4rem 1.5rem", display: "grid", gap: "0.95rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h1 id="tda-table-dialog-title" style={{ margin: 0, fontSize: "1.3rem", fontFamily: "serif", color: "#1e1b18" }}>
              {tableFormMode === "create"
                ? isEng ? "New Table" : "Nuovo Tavolo"
                : isEng ? "Edit Table" : "Modifica Tavolo"}
            </h1>
            <button
              type="button"
              onClick={() => tableDialogRef.current?.close()}
              aria-label={isEng ? "Close dialog" : "Chiudi finestra"}
              style={{ border: "none", background: "#f5f1ea", width: "32px", height: "32px", borderRadius: "999px", cursor: "pointer", fontWeight: 700 }}
            >
              ✕
            </button>
          </div>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Table Name" : "Nome del Tavolo"}
            <input
              type="text"
              required
              autoFocus
              maxLength={80}
              className="tda-seating-input"
              placeholder={isEng ? "e.g. Table Posillipo" : "Es. Tavolo Posillipo"}
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
            />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
              {isEng ? "Shape" : "Forma"}
              <select className="tda-seating-input" value={tableShape} onChange={(e) => setTableShape(e.target.value as TableShape)}>
                {TABLE_SHAPES.map((s) => (
                  <option key={s.value} value={s.value}>{isEng ? s.labelEn : s.labelIt}</option>
                ))}
              </select>
            </label>
            <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
              {isEng ? "Seats (2–40)" : "Posti (2–40)"}
              <input
                type="number"
                min={2}
                max={40}
                required
                className="tda-seating-input"
                value={tableCapacity}
                onChange={(e) => setTableCapacity(Number(e.target.value))}
              />
            </label>
          </div>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Venue Area" : "Zona Location"}
            <select className="tda-seating-input" value={tableZone} onChange={(e) => setTableZone(e.target.value)}>
              {TABLE_ZONES.map((z) => (
                <option key={z} value={z}>{z}</option>
              ))}
            </select>
          </label>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Notes (optional)" : "Note allestimento (opzionale)"}
            <input
              type="text"
              maxLength={240}
              className="tda-seating-input"
              placeholder={isEng ? "e.g. Near the garden archway" : "Es. Vicino all'arco del giardino"}
              value={tableNotes}
              onChange={(e) => setTableNotes(e.target.value)}
            />
          </label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "0.4rem" }}>
            <button
              type="button"
              onClick={() => tableDialogRef.current?.close()}
              style={{ padding: "0.6rem 1.05rem", borderRadius: "10px", border: "1px solid #d6cbbd", background: "#fff", color: "#44403c", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
            >
              {isEng ? "Cancel" : "Annulla"}
            </button>
            <button
              type="submit"
              style={{ padding: "0.6rem 1.25rem", borderRadius: "10px", border: "none", background: "#166534", color: "#fff", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
            >
              {tableFormMode === "create"
                ? isEng ? "Create Table" : "Crea Tavolo"
                : isEng ? "Save Changes" : "Salva Modifiche"}
            </button>
          </div>
        </form>
      </dialog>

      {/* ================= NATIVE DIALOG: NUOVO / MODIFICA INVITATO ================= */}
      <dialog
        ref={guestDialogRef}
        className="tda-seating-dialog"
        aria-labelledby="tda-guest-dialog-title"
        {...({ closedby: "any" } as any)}
      >
        <form onSubmit={handleSaveGuestForm} style={{ padding: "1.4rem 1.5rem", display: "grid", gap: "0.9rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h1 id="tda-guest-dialog-title" style={{ margin: 0, fontSize: "1.3rem", fontFamily: "serif", color: "#1e1b18" }}>
              {guestFormMode === "create"
                ? isEng ? "Add Guest" : "Aggiungi Invitato"
                : isEng ? "Edit Guest" : "Modifica Invitato"}
            </h1>
            <button
              type="button"
              onClick={() => guestDialogRef.current?.close()}
              aria-label={isEng ? "Close dialog" : "Chiudi finestra"}
              style={{ border: "none", background: "#f5f1ea", width: "32px", height: "32px", borderRadius: "999px", cursor: "pointer", fontWeight: 700 }}
            >
              ✕
            </button>
          </div>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Full Name" : "Nome e Cognome"}
            <input
              type="text"
              required
              autoFocus
              maxLength={100}
              className="tda-seating-input"
              placeholder={isEng ? "e.g. Anna Bianchi" : "Es. Anna Bianchi"}
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
            />
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
              {isEng ? "Group" : "Gruppo / Relazione"}
              <select className="tda-seating-input" value={guestGroup} onChange={(e) => setGuestGroup(e.target.value)}>
                {GUEST_GROUPS.map((grp) => (
                  <option key={grp} value={grp}>{grp}</option>
                ))}
              </select>
            </label>
            <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
              {isEng ? "Category" : "Tipologia"}
              <select className="tda-seating-input" value={guestCategory} onChange={(e) => setGuestCategory(e.target.value as GuestCategory)}>
                {GUEST_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
              RSVP
              <select className="tda-seating-input" value={guestRsvp} onChange={(e) => setGuestRsvp(e.target.value as GuestRsvp)}>
                {GUEST_RSVP_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{isEng ? opt.labelEn : opt.labelIt}</option>
                ))}
              </select>
            </label>
            <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
              {isEng ? "Dietary Preference" : "Esigenza Alimentare"}
              <select className="tda-seating-input" value={guestDietary} onChange={(e) => setGuestDietary(e.target.value)}>
                {DIETARY_OPTIONS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
          </div>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Kitchen Note (optional)" : "Nota cucina (opzionale)"}
            <input
              type="text"
              maxLength={200}
              className="tda-seating-input"
              placeholder={isEng ? "e.g. Mild lactose intolerance" : "Es. Intolleranza lieve, no cipolla..."}
              value={guestDietaryNote}
              onChange={(e) => setGuestDietaryNote(e.target.value)}
            />
          </label>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Assign Table (optional)" : "Assegna subito a un Tavolo (opzionale)"}
            <select
              className="tda-seating-input"
              value={guestTableId}
              disabled={guestRsvp === "rifiutato"}
              onChange={(e) => setGuestTableId(e.target.value)}
            >
              <option value="">{isEng ? "— Leave unassigned —" : "— Lascia tra Da assegnare —"}</option>
              {plan.tables.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.zone || "Sala"})</option>
              ))}
            </select>
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.84rem", fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={guestHighChair || guestCategory === "Neonato / Seggiolone"}
              onChange={(e) => setGuestHighChair(e.target.checked)}
            />
            {isEng ? "Needs high chair" : "Richiede seggiolone"}
          </label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "0.3rem" }}>
            <button
              type="button"
              onClick={() => guestDialogRef.current?.close()}
              style={{ padding: "0.6rem 1.05rem", borderRadius: "10px", border: "1px solid #d6cbbd", background: "#fff", color: "#44403c", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
            >
              {isEng ? "Cancel" : "Annulla"}
            </button>
            <button
              type="submit"
              style={{ padding: "0.6rem 1.25rem", borderRadius: "10px", border: "none", background: "#e58c2c", color: "#fff", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
            >
              {guestFormMode === "create"
                ? isEng ? "Add Guest" : "Aggiungi Invitato"
                : isEng ? "Save Changes" : "Salva Modifiche"}
            </button>
          </div>
        </form>
      </dialog>

      {/* ================= NATIVE DIALOG: IMPORTAZIONE RAPIDA LISTA ================= */}
      <dialog
        ref={bulkDialogRef}
        className="tda-seating-dialog"
        aria-labelledby="tda-bulk-dialog-title"
        {...({ closedby: "any" } as any)}
      >
        <form onSubmit={handleBulkImport} style={{ padding: "1.4rem 1.5rem", display: "grid", gap: "0.9rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h1 id="tda-bulk-dialog-title" style={{ margin: 0, fontSize: "1.3rem", fontFamily: "serif", color: "#1e1b18" }}>
              {isEng ? "Bulk Import Guest List" : "Importa Lista Rapida Invitati"}
            </h1>
            <button
              type="button"
              onClick={() => bulkDialogRef.current?.close()}
              aria-label={isEng ? "Close dialog" : "Chiudi finestra"}
              style={{ border: "none", background: "#f5f1ea", width: "32px", height: "32px", borderRadius: "999px", cursor: "pointer", fontWeight: 700 }}
            >
              ✕
            </button>
          </div>

          <p style={{ margin: 0, fontSize: "0.82rem", color: "#6a6764", lineHeight: 1.5 }}>
            {isEng
              ? "Paste one guest per line. Optionally add comma-separated group or dietary note (e.g. 'Mario Rossi, Amici, Vegetariano')."
              : "Incolla un invitato per riga. Opzionalmente puoi aggiungere gruppo ed esigenza alimentare separati da virgola (es. \"Mario Rossi, Amici, Vegetariano\" oppure \"Sofia Conti, Famiglia, Bambino\")."}
          </p>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Default Group" : "Gruppo predefinito"}
            <select className="tda-seating-input" value={bulkDefaultGroup} onChange={(e) => setBulkDefaultGroup(e.target.value)}>
              {GUEST_GROUPS.map((grp) => (
                <option key={grp} value={grp}>{grp}</option>
              ))}
            </select>
          </label>

          <label style={{ display: "grid", gap: "0.3rem", fontSize: "0.84rem", fontWeight: 600 }}>
            {isEng ? "Guest lines" : "Nomi invitati"}
            <textarea
              rows={7}
              autoFocus
              className="tda-seating-input"
              placeholder={"Mario Rossi, Famiglia Sposa\nLuigi Verdi, Amici, Vegetariano\nSofia Conti, Famiglia Sposo, Bambino"}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
            />
          </label>

          <div style={{ fontSize: "0.8rem", fontWeight: 700, color: bulkPreview.length > 0 ? "#166534" : "#78716c" }}>
            {isEng
              ? `Ready to import: ${bulkPreview.length} guests`
              : `Pronti per l'importazione: ${bulkPreview.length} invitati`}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={() => bulkDialogRef.current?.close()}
              style={{ padding: "0.6rem 1.05rem", borderRadius: "10px", border: "1px solid #d6cbbd", background: "#fff", color: "#44403c", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
            >
              {isEng ? "Cancel" : "Annulla"}
            </button>
            <button
              type="submit"
              disabled={bulkPreview.length === 0}
              style={{ padding: "0.6rem 1.25rem", borderRadius: "10px", border: "none", background: bulkPreview.length === 0 ? "#d6cbbd" : "#166534", color: "#fff", fontWeight: 700, cursor: bulkPreview.length === 0 ? "not-allowed" : "pointer", fontFamily: "inherit" }}
            >
              {isEng ? `Import (${bulkPreview.length})` : `Importa (${bulkPreview.length})`}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
