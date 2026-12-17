export interface CassaTotalsInputEvent {
  is_demo?: boolean;
  spettanza: {
    santo_stefano: number;
    iovino: number;
  };
  extra_quote?: {
    totale_santo_stefano?: number;
    totale_iovino?: number;
  } | null;
}

export interface CassaTotalsInputPayment {
  is_demo?: boolean;
  stato: string;
  incassato_da: string;
  natura?: string;
  importo_cents: number;
}

export interface CassaGlobalTotalsBreakdown {
  ssOffSp: number;
  iovOffSp: number;
  totOffSp: number;
  ssOffInc: number;
  iovOffInc: number;
  totOffInc: number;
  ssOffRes: number;
  iovOffRes: number;
  totOffRes: number;
  ssExtSp: number;
  iovExtSp: number;
  totExtSp: number;
  ssExtInc: number;
  iovExtInc: number;
  totExtInc: number;
  ssExtRes: number;
  iovExtRes: number;
  totExtRes: number;
  ssTotSp: number;
  iovTotSp: number;
  totGlobaleSp: number;
  ssTotInc: number;
  iovTotInc: number;
  totGlobaleInc: number;
  ssTotRes: number;
  iovTotRes: number;
  totGlobaleRes: number;
  conguaglioUfficiale: { da: "santo_stefano" | "iovino"; a: "santo_stefano" | "iovino"; importo_cents: number } | null;
  conguaglioExtra: { da: "santo_stefano" | "iovino"; a: "santo_stefano" | "iovino"; importo_cents: number } | null;
  conguaglioNetto: { da: "santo_stefano" | "iovino"; a: "santo_stefano" | "iovino"; importo_cents: number } | null;
}

/**
 * Calcola i totalizzatori aziendali globali di Cassa escludendo categoricamente
 * ogni evento e pagamento contrassegnato `is_demo`.
 */
export function computeCassaGlobalBreakdown(
  eventi: CassaTotalsInputEvent[],
  payments: CassaTotalsInputPayment[]
): CassaGlobalTotalsBreakdown {
  const realEvents = (eventi || []).filter((ev) => !ev?.is_demo);
  const validRealPays = (payments || []).filter(
    (p) => p && !p.is_demo && p.stato === "valido"
  );

  const isExtra = (p: CassaTotalsInputPayment) => String(p.natura || "").toLowerCase() === "extra";
  const isOfficial = (p: CassaTotalsInputPayment) => !isExtra(p);

  let ssOffSp = 0;
  let iovOffSp = 0;
  for (const ev of realEvents) {
    ssOffSp += ev.spettanza.santo_stefano;
    iovOffSp += ev.spettanza.iovino;
  }
  const totOffSp = ssOffSp + iovOffSp;

  const ssOffInc = validRealPays
    .filter((p) => p.incassato_da === "santo_stefano" && isOfficial(p))
    .reduce((sum, p) => sum + p.importo_cents, 0);
  const iovOffInc = validRealPays
    .filter((p) => p.incassato_da === "iovino" && isOfficial(p))
    .reduce((sum, p) => sum + p.importo_cents, 0);
  const totOffInc = ssOffInc + iovOffInc;

  const ssOffRes = Math.max(0, ssOffSp - ssOffInc);
  const iovOffRes = Math.max(0, iovOffSp - iovOffInc);
  const totOffRes = Math.max(0, totOffSp - totOffInc);

  let ssExtSp = 0;
  let iovExtSp = 0;
  for (const ev of realEvents) {
    const eq = ev.extra_quote;
    const eqSS = eq?.totale_santo_stefano ? Math.round(eq.totale_santo_stefano * 100) : 0;
    const eqIov = eq?.totale_iovino ? Math.round(eq.totale_iovino * 100) : 0;
    ssExtSp += eqSS;
    iovExtSp += eqIov;
  }

  const ssExtInc = validRealPays
    .filter((p) => p.incassato_da === "santo_stefano" && isExtra(p))
    .reduce((sum, p) => sum + p.importo_cents, 0);
  const iovExtInc = validRealPays
    .filter((p) => p.incassato_da === "iovino" && isExtra(p))
    .reduce((sum, p) => sum + p.importo_cents, 0);
  const totExtInc = ssExtInc + iovExtInc;

  ssExtSp = Math.max(ssExtSp, ssExtInc);
  iovExtSp = Math.max(iovExtSp, iovExtInc);
  const totExtSp = ssExtSp + iovExtSp;

  const ssExtRes = Math.max(0, ssExtSp - ssExtInc);
  const iovExtRes = Math.max(0, iovExtSp - iovExtInc);
  const totExtRes = Math.max(0, totExtSp - totExtInc);

  const ssTotSp = ssOffSp + ssExtSp;
  const iovTotSp = iovOffSp + iovExtSp;
  const totGlobaleSp = totOffSp + totExtSp;

  const ssTotInc = ssOffInc + ssExtInc;
  const iovTotInc = iovOffInc + iovExtInc;
  const totGlobaleInc = totOffInc + totExtInc;

  const ssTotRes = ssOffRes + ssExtRes;
  const iovTotRes = iovOffRes + iovExtRes;
  const totGlobaleRes = totOffRes + totExtRes;

  const buildConguaglio = (deltaSS: number) =>
    deltaSS > 0
      ? { da: "santo_stefano" as const, a: "iovino" as const, importo_cents: deltaSS }
      : deltaSS < 0
      ? { da: "iovino" as const, a: "santo_stefano" as const, importo_cents: Math.abs(deltaSS) }
      : null;

  return {
    ssOffSp, iovOffSp, totOffSp,
    ssOffInc, iovOffInc, totOffInc,
    ssOffRes, iovOffRes, totOffRes,
    ssExtSp, iovExtSp, totExtSp,
    ssExtInc, iovExtInc, totExtInc,
    ssExtRes, iovExtRes, totExtRes,
    ssTotSp, iovTotSp, totGlobaleSp,
    ssTotInc, iovTotInc, totGlobaleInc,
    ssTotRes, iovTotRes, totGlobaleRes,
    conguaglioUfficiale: buildConguaglio(ssOffInc - ssOffSp),
    conguaglioExtra: buildConguaglio(ssExtInc - ssExtSp),
    conguaglioNetto: buildConguaglio(ssTotInc - ssTotSp),
  };
}
