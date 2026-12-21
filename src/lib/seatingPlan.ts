export type TableShape = "round" | "imperial" | "sweetheart";
export type TableZone =
  | "Sala Bianca"
  | "Sala Tufo"
  | "Giardino degli Aranci"
  | "Terrazza"
  | "Altro";
export type GuestCategory =
  | "Adulto"
  | "Bambino (3-12)"
  | "Neonato / Seggiolone"
  | "Fornitore";
export type GuestRsvp = "confermato" | "in_attesa" | "rifiutato";

export const TABLE_ZONES: TableZone[] = [
  "Sala Bianca",
  "Sala Tufo",
  "Giardino degli Aranci",
  "Terrazza",
  "Altro",
];

export const TABLE_SHAPES: Array<{ value: TableShape; labelIt: string; labelEn: string }> = [
  { value: "round", labelIt: "Rotondo", labelEn: "Round" },
  { value: "imperial", labelIt: "Imperiale", labelEn: "Imperial" },
  { value: "sweetheart", labelIt: "Tavolo Sposi", labelEn: "Sweetheart" },
];

export const GUEST_GROUPS = [
  "Famiglia Sposa",
  "Famiglia Sposo",
  "Testimoni",
  "Amici",
  "Colleghi",
  "Bambini",
  "Fornitori",
  "Altro",
] as const;

export const GUEST_CATEGORIES: GuestCategory[] = [
  "Adulto",
  "Bambino (3-12)",
  "Neonato / Seggiolone",
  "Fornitore",
];

export const GUEST_RSVP_OPTIONS: Array<{ value: GuestRsvp; labelIt: string; labelEn: string }> = [
  { value: "confermato", labelIt: "Confermato", labelEn: "Confirmed" },
  { value: "in_attesa", labelIt: "In attesa", labelEn: "Pending" },
  { value: "rifiutato", labelIt: "Declinato", labelEn: "Declined" },
];

export const DIETARY_OPTIONS = [
  "Nessuna",
  "Vegetariano",
  "Vegano",
  "Senza Lattosio",
  "Senza Glutine (lieve)",
  "Senza Frutta a Guscio",
  "Menu Bambini",
  "Altro",
] as const;

export const DIETARY_COLOR_MAP: Record<string, { bg: string; color: string; dot: string; border: string }> = {
  Vegetariano: { bg: "#ecfdf5", color: "#065f46", dot: "#10b981", border: "#6ee7b7" },
  Vegano: { bg: "#f0fdf4", color: "#14532d", dot: "#16a34a", border: "#86efac" },
  "Senza Lattosio": { bg: "#eff6ff", color: "#1e40af", dot: "#3b82f6", border: "#93c5fd" },
  "Senza Glutine (lieve)": { bg: "#fffbeb", color: "#92400e", dot: "#f59e0b", border: "#fcd34d" },
  "Senza Frutta a Guscio": { bg: "#fef2f2", color: "#991b1b", dot: "#ef4444", border: "#fca5a5" },
  "Menu Bambini": { bg: "#f5f3ff", color: "#5b21b6", dot: "#8b5cf6", border: "#c4b5fd" },
  Altro: { bg: "#fff7ed", color: "#9a3412", dot: "#ea580c", border: "#fdba74" },
};

export interface SeatingTable {
  id: string;
  name: string;
  shape: TableShape;
  capacity: number;
  zone?: string;
  notes?: string;
}

export interface SeatingGuest {
  id: string;
  name: string;
  group: string;
  category: GuestCategory;
  rsvp: GuestRsvp;
  dietary: string;
  dietaryNote?: string;
  highChair?: boolean;
  tableId: string | null;
}

export interface SeatingPlanState {
  version: 1;
  updatedAt: string;
  tables: SeatingTable[];
  guests: SeatingGuest[];
}

export interface SeatingKitchenTableRow {
  tableId: string;
  name: string;
  zone: string;
  shape: TableShape;
  capacity: number;
  occupied: number;
  adults: number;
  children: number;
  infants: number;
  highChairs: number;
  vendors: number;
  notes?: string;
  dietaryGuests: Array<{ name: string; dietary: string; dietaryNote?: string; category: GuestCategory }>;
  allGuests: SeatingGuest[];
}

export interface SeatingSummary {
  totalGuests: number;
  confirmedGuests: number;
  pendingGuests: number;
  declinedGuests: number;
  adultsCount: number;
  childrenCount: number;
  infantsCount: number;
  highChairsCount: number;
  vendorsCount: number;
  assignedCount: number;
  unassignedCount: number;
  totalCapacity: number;
  overCapacityTables: string[];
  dietaryCounts: Record<string, number>;
  kitchenByTable: SeatingKitchenTableRow[];
}

function clampCapacity(value: unknown): number {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return 10;
  return Math.max(2, Math.min(40, num));
}

function normalizeShape(raw: unknown): TableShape {
  if (raw === "imperial" || raw === "sweetheart" || raw === "round") return raw;
  return "round";
}

function normalizeCategory(raw: unknown): GuestCategory {
  if (
    raw === "Adulto" ||
    raw === "Bambino (3-12)" ||
    raw === "Neonato / Seggiolone" ||
    raw === "Fornitore"
  ) {
    return raw;
  }
  return "Adulto";
}

function normalizeRsvp(raw: unknown): GuestRsvp {
  if (raw === "confermato" || raw === "in_attesa" || raw === "rifiutato") return raw;
  return "confermato";
}

function makeSafeId(prefix: string, raw: unknown, index: number): string {
  const clean = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 48);
  return clean || `${prefix}-${index + 1}`;
}

export function createDefaultSeatingPlan(opts?: {
  isDemo?: boolean;
  coupleName?: string;
}): SeatingPlanState {
  const nowIso = new Date().toISOString();
  const baseTables: SeatingTable[] = [
    {
      id: "t-sposi",
      name: "Tavolo Sposi",
      shape: "sweetheart",
      capacity: 6,
      zone: "Sala Bianca",
      notes: "Vista giardino agrumeto",
    },
    {
      id: "t-agrumeto",
      name: "Tavolo Agrumeto",
      shape: "round",
      capacity: 10,
      zone: "Sala Bianca",
    },
    {
      id: "t-posillipo",
      name: "Tavolo Posillipo",
      shape: "round",
      capacity: 10,
      zone: "Sala Bianca",
    },
    {
      id: "t-amici",
      name: "Tavolo Amici",
      shape: "imperial",
      capacity: 12,
      zone: "Giardino degli Aranci",
    },
  ];

  const demoGuests: SeatingGuest[] = opts?.isDemo
    ? [
        { id: "g-demo-1", name: "Mario Rossi", group: "Testimoni", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: "t-sposi" },
        { id: "g-demo-2", name: "Luigi Verdi", group: "Testimoni", category: "Adulto", rsvp: "confermato", dietary: "Vegetariano", dietaryNote: "No formaggi stagionati", tableId: "t-sposi" },
        { id: "g-demo-3", name: "Elena Esposito", group: "Famiglia Sposa", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: "t-agrumeto" },
        { id: "g-demo-4", name: "Paolo Esposito", group: "Famiglia Sposa", category: "Adulto", rsvp: "confermato", dietary: "Senza Lattosio", tableId: "t-agrumeto" },
        { id: "g-demo-5", name: "Sofia Conti", group: "Famiglia Sposa", category: "Bambino (3-12)", rsvp: "confermato", dietary: "Menu Bambini", tableId: "t-agrumeto" },
        { id: "g-demo-6", name: "Marco Gialli", group: "Famiglia Sposo", category: "Adulto", rsvp: "confermato", dietary: "Senza Glutine (lieve)", tableId: "t-posillipo" },
        { id: "g-demo-7", name: "Chiara Lombardi", group: "Famiglia Sposo", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: "t-posillipo" },
        { id: "g-demo-8", name: "Anna Bianchi", group: "Amici", category: "Adulto", rsvp: "confermato", dietary: "Vegano", tableId: null },
        { id: "g-demo-9", name: "Giulia Neri", group: "Amici", category: "Adulto", rsvp: "confermato", dietary: "Nessuna", tableId: null },
        { id: "g-demo-10", name: "Davide Greco", group: "Colleghi", category: "Adulto", rsvp: "in_attesa", dietary: "Nessuna", tableId: null },
      ]
    : [];

  return {
    version: 1,
    updatedAt: nowIso,
    tables: baseTables,
    guests: demoGuests,
  };
}

export function sanitizeSeatingPlan(raw: unknown): SeatingPlanState {
  const nowIso = new Date().toISOString();
  if (!raw || typeof raw !== "object") {
    return { version: 1, updatedAt: nowIso, tables: [], guests: [] };
  }
  const src = raw as Record<string, any>;
  const rawTables = Array.isArray(src.tables) ? src.tables.slice(0, 80) : [];
  const rawGuests = Array.isArray(src.guests) ? src.guests.slice(0, 500) : [];

  const seenTableIds = new Set<string>();
  const tables: SeatingTable[] = [];
  rawTables.forEach((t, idx) => {
    if (!t || typeof t !== "object") return;
    const name = String((t as any).name || "").trim().slice(0, 80);
    if (!name) return;
    let id = makeSafeId("t", (t as any).id, idx);
    while (seenTableIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    seenTableIds.add(id);
    const zone = String((t as any).zone || "").trim().slice(0, 60) || undefined;
    const notes = String((t as any).notes || "").trim().slice(0, 240) || undefined;
    tables.push({
      id,
      name,
      shape: normalizeShape((t as any).shape),
      capacity: clampCapacity((t as any).capacity),
      ...(zone ? { zone } : {}),
      ...(notes ? { notes } : {}),
    });
  });

  const seenGuestIds = new Set<string>();
  const guests: SeatingGuest[] = [];
  rawGuests.forEach((g, idx) => {
    if (!g || typeof g !== "object") return;
    const name = String((g as any).name || "").trim().slice(0, 100);
    if (!name) return;
    let id = makeSafeId("g", (g as any).id, idx);
    while (seenGuestIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    seenGuestIds.add(id);
    const rawTableId = (g as any).tableId ? String((g as any).tableId).trim() : "";
    const tableId = rawTableId && seenTableIds.has(rawTableId) ? rawTableId : null;
    const category = normalizeCategory((g as any).category);
    const dietary = String((g as any).dietary || "Nessuna").trim().slice(0, 60) || "Nessuna";
    const dietaryNote = String((g as any).dietaryNote || "").trim().slice(0, 200) || undefined;
    const highChair = Boolean((g as any).highChair || category === "Neonato / Seggiolone");

    guests.push({
      id,
      name,
      group: String((g as any).group || "Altro").trim().slice(0, 50) || "Altro",
      category,
      rsvp: normalizeRsvp((g as any).rsvp),
      dietary,
      ...(dietaryNote ? { dietaryNote } : {}),
      ...(highChair ? { highChair: true } : {}),
      tableId,
    });
  });

  return {
    version: 1,
    updatedAt:
      typeof src.updatedAt === "string" && src.updatedAt.trim()
        ? src.updatedAt
        : nowIso,
    tables,
    guests,
  };
}

export function computeSeatingSummary(plan: SeatingPlanState): SeatingSummary {
  const guests = Array.isArray(plan?.guests) ? plan.guests : [];
  const tables = Array.isArray(plan?.tables) ? plan.tables : [];
  const activeGuests = guests.filter((g) => g.rsvp !== "rifiutato");

  const dietaryCounts: Record<string, number> = {};
  let confirmedGuests = 0;
  let pendingGuests = 0;
  let declinedGuests = 0;
  let adultsCount = 0;
  let childrenCount = 0;
  let infantsCount = 0;
  let highChairsCount = 0;
  let vendorsCount = 0;
  let assignedCount = 0;
  let unassignedCount = 0;

  for (const g of guests) {
    if (g.rsvp === "confermato") confirmedGuests++;
    else if (g.rsvp === "in_attesa") pendingGuests++;
    else declinedGuests++;
  }

  for (const g of activeGuests) {
    if (g.category === "Adulto") adultsCount++;
    else if (g.category === "Bambino (3-12)") childrenCount++;
    else if (g.category === "Neonato / Seggiolone") infantsCount++;
    else if (g.category === "Fornitore") vendorsCount++;

    if (g.highChair || g.category === "Neonato / Seggiolone") highChairsCount++;
    if (g.tableId) assignedCount++;
    else unassignedCount++;

    if (g.dietary && g.dietary !== "Nessuna") {
      dietaryCounts[g.dietary] = (dietaryCounts[g.dietary] || 0) + 1;
    }
  }

  const totalCapacity = tables.reduce((acc, t) => acc + (Number(t.capacity) || 0), 0);
  const overCapacityTables: string[] = [];

  const kitchenByTable: SeatingKitchenTableRow[] = tables.map((t) => {
    const tGuests = activeGuests.filter((g) => g.tableId === t.id);
    if (tGuests.length > t.capacity) overCapacityTables.push(t.id);
    return {
      tableId: t.id,
      name: t.name,
      zone: t.zone || "Non specificata",
      shape: t.shape,
      capacity: t.capacity,
      occupied: tGuests.length,
      adults: tGuests.filter((g) => g.category === "Adulto").length,
      children: tGuests.filter((g) => g.category === "Bambino (3-12)").length,
      infants: tGuests.filter((g) => g.category === "Neonato / Seggiolone").length,
      highChairs: tGuests.filter((g) => g.highChair || g.category === "Neonato / Seggiolone").length,
      vendors: tGuests.filter((g) => g.category === "Fornitore").length,
      notes: t.notes,
      dietaryGuests: tGuests
        .filter((g) => g.dietary && g.dietary !== "Nessuna")
        .map((g) => ({
          name: g.name,
          dietary: g.dietary,
          dietaryNote: g.dietaryNote,
          category: g.category,
        })),
      allGuests: tGuests,
    };
  });

  return {
    totalGuests: guests.length,
    confirmedGuests,
    pendingGuests,
    declinedGuests,
    adultsCount,
    childrenCount,
    infantsCount,
    highChairsCount,
    vendorsCount,
    assignedCount,
    unassignedCount,
    totalCapacity,
    overCapacityTables,
    dietaryCounts,
    kitchenByTable,
  };
}

export function autoAssignUnassignedGuests(plan: SeatingPlanState): {
  plan: SeatingPlanState;
  assignedNow: number;
  remainingUnassigned: number;
} {
  const tables = plan.tables.map((t) => ({ ...t }));
  const guests = plan.guests.map((g) => ({ ...g }));

  const remainingSlots = new Map<string, number>();
  for (const t of tables) {
    const used = guests.filter((g) => g.tableId === t.id && g.rsvp !== "rifiutato").length;
    remainingSlots.set(t.id, Math.max(0, t.capacity - used));
  }

  const groupCounts = new Map<string, SeatingGuest[]>();
  for (const g of guests) {
    if (g.tableId !== null || g.rsvp === "rifiutato") continue;
    const grp = g.group || "Altro";
    if (!groupCounts.has(grp)) groupCounts.set(grp, []);
    groupCounts.get(grp)!.push(g);
  }

  const sortedGroups = Array.from(groupCounts.entries()).sort((a, b) => b[1].length - a[1].length);
  let assignedNow = 0;

  for (const [grp, members] of sortedGroups) {
    const grpLower = grp.toLowerCase();
    // 1. Prova prima a trovare un tavolo che contiene già membri dello stesso gruppo o ha spazio per tutto il gruppo
    const findBestTableForCount = (count: number): SeatingTable | undefined => {
      const withSameGroup = tables.find((t) => {
        const free = remainingSlots.get(t.id) || 0;
        if (free < count) return false;
        const alreadyHasGroup = guests.some(
          (g) => g.tableId === t.id && g.rsvp !== "rifiutato" && g.group === grp
        );
        const nameMatches = t.name.toLowerCase().includes(grpLower);
        return alreadyHasGroup || nameMatches;
      });
      if (withSameGroup) return withSameGroup;

      return tables
        .filter((t) => (remainingSlots.get(t.id) || 0) >= count)
        .sort((a, b) => (remainingSlots.get(b.id) || 0) - (remainingSlots.get(a.id) || 0))[0];
    };

    const wholeTable = findBestTableForCount(members.length);
    if (wholeTable) {
      for (const m of members) {
        m.tableId = wholeTable.id;
        remainingSlots.set(wholeTable.id, (remainingSlots.get(wholeTable.id) || 0) - 1);
        assignedNow++;
      }
      continue;
    }

    // 2. Fallback: distribuisci i membri nei tavoli con posti liberi preferendo lo stesso gruppo
    for (const m of members) {
      const singleTable = findBestTableForCount(1);
      if (!singleTable) break;
      m.tableId = singleTable.id;
      remainingSlots.set(singleTable.id, (remainingSlots.get(singleTable.id) || 0) - 1);
      assignedNow++;
    }
  }

  const remainingUnassigned = guests.filter((g) => g.tableId === null && g.rsvp !== "rifiutato").length;
  return {
    plan: {
      ...plan,
      updatedAt: new Date().toISOString(),
      tables,
      guests,
    },
    assignedNow,
    remainingUnassigned,
  };
}

function detectDietaryAndCategory(token: string): {
  dietary?: string;
  category?: GuestCategory;
  highChair?: boolean;
} {
  const low = token.toLowerCase().trim();
  if (!low) return {};
  if (/seggiolon|neonat|infant/.test(low)) {
    return { category: "Neonato / Seggiolone", highChair: true, dietary: "Menu Bambini" };
  }
  if (/bambin|bimb|child|kid/.test(low)) {
    return { category: "Bambino (3-12)", dietary: "Menu Bambini" };
  }
  if (/fornitor|fotograf|music|dj|vendor/.test(low)) {
    return { category: "Fornitore" };
  }
  if (/vegan/.test(low)) return { dietary: "Vegano" };
  if (/vegetar/.test(low)) return { dietary: "Vegetariano" };
  if (/lattosi|lactos/.test(low)) return { dietary: "Senza Lattosio" };
  if (/glutin|gluten/.test(low)) return { dietary: "Senza Glutine (lieve)" };
  if (/frutta a guscio|noc|arachid|mandorl|nut/.test(low)) return { dietary: "Senza Frutta a Guscio" };
  return {};
}

export function parseBulkGuestsText(
  rawText: string,
  defaultGroup: string = "Amici"
): Array<Omit<SeatingGuest, "id" | "tableId">> {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: Array<Omit<SeatingGuest, "id" | "tableId">> = [];
  for (const line of lines) {
    const parts = line
      .split(/[;,]/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) continue;

    const name = parts[0].slice(0, 100);
    if (!name) continue;

    let group = defaultGroup || "Amici";
    let category: GuestCategory = "Adulto";
    let dietary = "Nessuna";
    let highChair = false;

    for (const part of parts.slice(1)) {
      const detected = detectDietaryAndCategory(part);
      if (detected.dietary || detected.category || detected.highChair) {
        if (detected.dietary && dietary === "Nessuna") dietary = detected.dietary;
        if (detected.category && category === "Adulto") category = detected.category;
        if (detected.highChair) highChair = true;
      } else {
        group = part.slice(0, 50);
      }
    }

    parsed.push({
      name,
      group,
      category,
      rsvp: "confermato",
      dietary,
      ...(highChair ? { highChair: true } : {}),
    });
  }
  return parsed.slice(0, 200);
}
