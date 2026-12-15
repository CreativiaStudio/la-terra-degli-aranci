export interface SlugAnalytics {
  qrScansTotal: number;
  qrScansUnique: number;
  directViewsTotal: number;
  directViewsUnique: number;
  lastScanAt: string | null;
}

export interface ScanEventLog {
  timestamp: string;
  slug: string;
  source: "qr" | "direct";
  isUnique: boolean;
  device: string;
}

export interface MonthlySlugCounters {
  qrScansTotal: number;
  qrScansUnique: number;
  directViewsTotal: number;
  directViewsUnique: number;
}

export interface MonthlyPresentationStats {
  month: string; // "YYYY-MM" in Europe/Rome
  qrScansTotal: number;
  qrScansUnique: number;
  directViewsTotal: number;
  directViewsUnique: number;
  bySlug: Record<string, MonthlySlugCounters>;
}

export interface PresentationAnalyticsState {
  bySlug: Record<string, SlugAnalytics>;
  byMonth?: Record<string, MonthlyPresentationStats>;
  recentEvents: ScanEventLog[];
  updatedAt: string;
}

export interface MonthlyChartPoint {
  monthIndex: number; // 0..11
  monthKey: string; // "YYYY-MM"
  shortLabel: string; // "Gen".."Dic"
  fullLabel: string; // "Gennaio 2026".."Dicembre 2026"
  qrScansTotal: number;
  qrScansUnique: number;
  directViewsTotal: number;
  directViewsUnique: number;
  totalViews: number;
  bySlug: Record<string, MonthlySlugCounters>;
}

export const MONTH_SHORT_IT = [
  "Gen",
  "Feb",
  "Mar",
  "Apr",
  "Mag",
  "Giu",
  "Lug",
  "Ago",
  "Set",
  "Ott",
  "Nov",
  "Dic",
] as const;

export const MONTH_FULL_IT = [
  "Gennaio",
  "Febbraio",
  "Marzo",
  "Aprile",
  "Maggio",
  "Giugno",
  "Luglio",
  "Agosto",
  "Settembre",
  "Ottobre",
  "Novembre",
  "Dicembre",
] as const;

const romeYearMonthFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Rome",
  year: "numeric",
  month: "2-digit",
});

/** Converte un timestamp ISO in chiave mensile `"YYYY-MM"` nel fuso Europe/Rome. */
export function toRomeYearMonth(iso?: string): string {
  const parsedMs = iso ? Date.parse(iso) : NaN;
  const targetDate = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
  const parts = romeYearMonthFormatter.formatToParts(targetDate);
  const yearPart = parts.find((p) => p.type === "year")?.value;
  const monthPart = parts.find((p) => p.type === "month")?.value;

  if (yearPart && monthPart) {
    const candidate = `${yearPart}-${monthPart.padStart(2, "0")}`;
    if (/^\d{4}-\d{2}$/.test(candidate)) {
      return candidate;
    }
  }

  const fallback = targetDate.toISOString().slice(0, 7);
  return /^\d{4}-\d{2}$/.test(fallback) ? fallback : "2026-01";
}

export function createEmptyMonthlySlugCounters(): MonthlySlugCounters {
  return {
    qrScansTotal: 0,
    qrScansUnique: 0,
    directViewsTotal: 0,
    directViewsUnique: 0,
  };
}

export function createEmptyMonthlyBucket(month: string): MonthlyPresentationStats {
  return {
    month,
    qrScansTotal: 0,
    qrScansUnique: 0,
    directViewsTotal: 0,
    directViewsUnique: 0,
    bySlug: {},
  };
}

export function addEventToMonthlyMap(
  byMonth: Record<string, MonthlyPresentationStats>,
  monthKey: string,
  slug: string,
  source: "qr" | "direct",
  isUnique: boolean
): void {
  const bucket = byMonth[monthKey] || createEmptyMonthlyBucket(monthKey);
  const slugCounters = bucket.bySlug[slug] || createEmptyMonthlySlugCounters();

  if (source === "qr") {
    bucket.qrScansTotal += 1;
    slugCounters.qrScansTotal += 1;
    if (isUnique) {
      bucket.qrScansUnique += 1;
      slugCounters.qrScansUnique += 1;
    }
  } else {
    bucket.directViewsTotal += 1;
    slugCounters.directViewsTotal += 1;
    if (isUnique) {
      bucket.directViewsUnique += 1;
      slugCounters.directViewsUnique += 1;
    }
  }

  bucket.bySlug[slug] = slugCounters;
  byMonth[monthKey] = bucket;
}

/**
 * Preserva i contatori lifetime `bySlug` e assicura la presenza della mappa
 * permanente `byMonth`: se assente ma esistono `recentEvents` reali storici,
 * li aggrega una sola volta nei relativi mesi senza alterare i totali globali.
 */
export function ensureMonthlyBackfill(rawState: PresentationAnalyticsState): PresentationAnalyticsState {
  const bySlug = rawState?.bySlug ? { ...rawState.bySlug } : {};
  const recentEvents = Array.isArray(rawState?.recentEvents) ? [...rawState.recentEvents] : [];
  const rawByMonth = rawState?.byMonth && typeof rawState.byMonth === "object" ? rawState.byMonth : null;
  const hasExistingMonthly = Boolean(rawByMonth && Object.keys(rawByMonth).length > 0);

  const byMonth: Record<string, MonthlyPresentationStats> = {};
  if (hasExistingMonthly && rawByMonth) {
    for (const [key, val] of Object.entries(rawByMonth)) {
      if (!val || typeof val !== "object") continue;
      const clonedBySlug: Record<string, MonthlySlugCounters> = {};
      if (val.bySlug && typeof val.bySlug === "object") {
        for (const [slug, counters] of Object.entries(val.bySlug)) {
          clonedBySlug[slug] = {
            qrScansTotal: Number(counters?.qrScansTotal) || 0,
            qrScansUnique: Number(counters?.qrScansUnique) || 0,
            directViewsTotal: Number(counters?.directViewsTotal) || 0,
            directViewsUnique: Number(counters?.directViewsUnique) || 0,
          };
        }
      }
      byMonth[key] = {
        month: typeof val.month === "string" && /^\d{4}-\d{2}$/.test(val.month) ? val.month : key,
        qrScansTotal: Number(val.qrScansTotal) || 0,
        qrScansUnique: Number(val.qrScansUnique) || 0,
        directViewsTotal: Number(val.directViewsTotal) || 0,
        directViewsUnique: Number(val.directViewsUnique) || 0,
        bySlug: clonedBySlug,
      };
    }
  } else if (recentEvents.length > 0) {
    for (const ev of recentEvents) {
      if (!ev || !ev.timestamp || !Number.isFinite(Date.parse(ev.timestamp))) continue;
      const monthKey = toRomeYearMonth(ev.timestamp);
      const slug = typeof ev.slug === "string" && ev.slug.trim() ? ev.slug.trim() : "hub";
      const source = ev.source === "qr" ? "qr" : "direct";
      addEventToMonthlyMap(byMonth, monthKey, slug, source, Boolean(ev.isUnique));
    }
  }

  return {
    bySlug,
    byMonth,
    recentEvents,
    updatedAt: rawState?.updatedAt || new Date().toISOString(),
  };
}

/** Restituisce gli anni presenti nello storico mensile (più l'anno corrente), in ordine decrescente. */
export function getAvailableAnalyticsYears(
  analytics: PresentationAnalyticsState,
  currentYear?: number
): number[] {
  const fallbackYear = currentYear ?? Number(toRomeYearMonth().slice(0, 4));
  const years = new Set<number>([fallbackYear]);
  for (const key of Object.keys(analytics?.byMonth || {})) {
    const match = /^(\d{4})-\d{2}$/.exec(key);
    if (match) {
      years.add(Number(match[1]));
    }
  }
  return Array.from(years).sort((a, b) => b - a);
}

/** Costruisce la serie completa dei 12 mesi dell'anno richiesto per la dashboard. */
export function buildMonthlyChartSeries(
  analytics: PresentationAnalyticsState,
  year: number,
  slugFilter: string = "all"
): MonthlyChartPoint[] {
  const normalized = ensureMonthlyBackfill(analytics);
  const byMonth = normalized.byMonth || {};

  return MONTH_SHORT_IT.map((shortLabel, monthIndex) => {
    const monthNum = String(monthIndex + 1).padStart(2, "0");
    const monthKey = `${year}-${monthNum}`;
    const bucket = byMonth[monthKey];

    let qrScansTotal = 0;
    let qrScansUnique = 0;
    let directViewsTotal = 0;
    let directViewsUnique = 0;
    let bySlug: Record<string, MonthlySlugCounters> = {};

    if (bucket) {
      if (slugFilter === "all") {
        qrScansTotal = bucket.qrScansTotal;
        qrScansUnique = bucket.qrScansUnique;
        directViewsTotal = bucket.directViewsTotal;
        directViewsUnique = bucket.directViewsUnique;
        bySlug = bucket.bySlug || {};
      } else {
        const sc = bucket.bySlug?.[slugFilter];
        if (sc) {
          qrScansTotal = sc.qrScansTotal;
          qrScansUnique = sc.qrScansUnique;
          directViewsTotal = sc.directViewsTotal;
          directViewsUnique = sc.directViewsUnique;
          bySlug = { [slugFilter]: sc };
        }
      }
    }

    return {
      monthIndex,
      monthKey,
      shortLabel,
      fullLabel: `${MONTH_FULL_IT[monthIndex]} ${year}`,
      qrScansTotal,
      qrScansUnique,
      directViewsTotal,
      directViewsUnique,
      totalViews: qrScansTotal + directViewsTotal,
      bySlug,
    };
  });
}
