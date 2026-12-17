import React from 'react';
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { AccountStatementData } from '@/lib/accountStatement';

const h = React.createElement;

function formatEuroCentsPdf(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = safe < 0 ? '- ' : '';
  const abs = Math.abs(safe);
  const euros = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}€ ${grouped},${rem}`;
}

function formatDateItPdf(iso?: string | null): string {
  if (!iso) return 'Da concordare';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso).trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso);
}

function sourceLabel(source: 'base' | 'contratto' | 'allegato_b' | 'rettifica'): string {
  if (source === 'base') return 'Location / Formula Base';
  if (source === 'allegato_b') return 'Allegato B Confermato';
  if (source === 'rettifica') return 'Adeguamento Confermato';
  return 'Contratto Originario';
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 32,
    paddingBottom: 54,
    paddingHorizontal: 38,
    fontFamily: 'Times-Roman',
    fontSize: 9.5,
    color: '#1e1b18',
    backgroundColor: '#faf8f5',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1.5,
    borderBottomColor: '#e58c2c',
    paddingBottom: 10,
    marginBottom: 14,
  },
  brandTitle: {
    fontSize: 13,
    fontFamily: 'Times-Bold',
    color: '#1e1b18',
  },
  brandSub: {
    fontSize: 8.5,
    color: '#6b5f51',
    marginTop: 2,
  },
  titleBox: {
    backgroundColor: '#f3ede3',
    borderLeftWidth: 3.5,
    borderLeftColor: '#e58c2c',
    paddingVertical: 9,
    paddingHorizontal: 13,
    marginBottom: 12,
  },
  titleText: {
    fontSize: 13.5,
    fontFamily: 'Times-Bold',
    color: '#1e1b18',
    letterSpacing: 0.4,
  },
  titleSub: {
    fontSize: 8.5,
    color: '#5a4e42',
    marginTop: 3,
  },
  statusBadgeRow: {
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 4,
    borderWidth: 1,
  },
  statusBadgeFrozen: {
    backgroundColor: '#fef3c7',
    borderColor: '#d97706',
  },
  statusBadgePast: {
    backgroundColor: '#e7e5e4',
    borderColor: '#78716c',
  },
  statusBadgeProvisional: {
    backgroundColor: '#dcfce7',
    borderColor: '#16a34a',
  },
  statusBadgeText: {
    fontSize: 8.5,
    fontFamily: 'Times-Bold',
    color: '#1e1b18',
  },
  statusMetaText: {
    fontSize: 8,
    color: '#44403c',
  },
  twoCols: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  colLeft: {
    width: '49%',
  },
  colRight: {
    width: '49%',
  },
  sectionLabel: {
    fontSize: 8,
    fontFamily: 'Times-Bold',
    textTransform: 'uppercase',
    color: '#b86814',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  infoCard: {
    borderWidth: 1,
    borderColor: '#e6dfd3',
    backgroundColor: '#ffffff',
    padding: 8,
    borderRadius: 3,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 3,
  },
  infoKey: {
    fontSize: 8.5,
    color: '#6b5f51',
    width: '38%',
  },
  infoVal: {
    fontSize: 8.5,
    fontFamily: 'Times-Bold',
    color: '#1e1b18',
    width: '62%',
    textAlign: 'right',
  },
  table: {
    borderWidth: 1,
    borderColor: '#e0d6c6',
    backgroundColor: '#ffffff',
    borderRadius: 3,
    marginBottom: 12,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#efe7da',
    borderBottomWidth: 1,
    borderBottomColor: '#d9cbb5',
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  th: {
    fontSize: 8,
    fontFamily: 'Times-Bold',
    textTransform: 'uppercase',
    color: '#5a4e42',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.7,
    borderBottomColor: '#ede6da',
    paddingVertical: 5.5,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  tableRowAlt: {
    flexDirection: 'row',
    borderBottomWidth: 0.7,
    borderBottomColor: '#ede6da',
    paddingVertical: 5.5,
    paddingHorizontal: 8,
    alignItems: 'center',
    backgroundColor: '#fcfaf7',
  },
  tableRowDiscount: {
    flexDirection: 'row',
    borderBottomWidth: 0.7,
    borderBottomColor: '#ede6da',
    paddingVertical: 5.5,
    paddingHorizontal: 8,
    backgroundColor: '#f0fdf4',
    alignItems: 'center',
  },
  tableRowTotal: {
    flexDirection: 'row',
    backgroundColor: '#f3ede3',
    paddingVertical: 7,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  kpiRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  kpiCard: {
    width: '32%',
    borderWidth: 1,
    borderColor: '#e0d6c6',
    backgroundColor: '#ffffff',
    borderRadius: 4,
    padding: 9,
  },
  kpiCardHighlight: {
    width: '32%',
    borderWidth: 1.2,
    borderColor: '#e58c2c',
    backgroundColor: '#fff9f0',
    borderRadius: 4,
    padding: 9,
  },
  kpiLabel: {
    fontSize: 7.5,
    textTransform: 'uppercase',
    color: '#6b5f51',
    marginBottom: 3,
  },
  kpiVal: {
    fontSize: 13,
    fontFamily: 'Times-Bold',
    color: '#1e1b18',
  },
  kpiValPaid: {
    fontSize: 13,
    fontFamily: 'Times-Bold',
    color: '#15803d',
  },
  kpiValDue: {
    fontSize: 13,
    fontFamily: 'Times-Bold',
    color: '#b45309',
  },
  noticeBox: {
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fcd34d',
    borderRadius: 3,
    padding: 8,
    marginBottom: 12,
  },
  noticeTitle: {
    fontSize: 8.5,
    fontFamily: 'Times-Bold',
    color: '#92400e',
    marginBottom: 2,
  },
  noticeBody: {
    fontSize: 8,
    color: '#78350f',
    lineHeight: 1.35,
  },
  legalBox: {
    backgroundColor: '#f3ede3',
    borderWidth: 0.8,
    borderColor: '#dfd3c0',
    borderRadius: 3,
    padding: 8,
    marginBottom: 12,
  },
  legalTitle: {
    fontSize: 8,
    fontFamily: 'Times-Bold',
    color: '#5a4e42',
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  legalText: {
    fontSize: 8,
    color: '#44403c',
    lineHeight: 1.35,
  },
  closingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  verifyBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  qrImage: {
    width: 54,
    height: 54,
  },
  footer: {
    position: 'absolute',
    bottom: 20,
    left: 38,
    right: 38,
    borderTopWidth: 0.8,
    borderTopColor: '#ded4c4',
    paddingTop: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7.5,
    color: '#807261',
  },
});

export interface AccountStatementPdfProps {
  data: AccountStatementData;
  qrDataUrl?: string;
  logoPath?: string;
  logoRightPath?: string;
}

export const AccountStatementPdfTemplate = ({
  data,
  qrDataUrl,
  logoPath,
  logoRightPath,
}: AccountStatementPdfProps | any) => {
  const stmt: AccountStatementData = data;
  const badgeStyle =
    stmt.freezeStatus.statusLabel === 'concluso'
      ? styles.statusBadgePast
      : stmt.freezeStatus.statusLabel === 'definitivo'
        ? styles.statusBadgeFrozen
        : styles.statusBadgeProvisional;

  const badgeRuleSummary =
    stmt.freezeStatus.statusLabel === 'concluso'
      ? 'Evento concluso'
      : stmt.freezeStatus.statusLabel === 'definitivo'
        ? `Ordini bloccati (-${stmt.freezeStatus.cutoffDays}gg)`
        : stmt.freezeDateLabel
          ? `Modifiche fino al ${stmt.freezeDateLabel}`
          : 'Pre-evento aperto';

  const infoRow = (k: string, v: string) =>
    h(
      View,
      { style: styles.infoRow },
      h(Text, { style: styles.infoKey }, k),
      h(Text, { style: styles.infoVal }, v)
    );

  return h(
    Document,
    {
      title: `Estratto Conto ${stmt.statementNumber}`,
      author: 'La Terra degli Aranci',
      subject: 'Estratto Conto Servizi ed Acconti Evento',
      creator: 'La Terra degli Aranci',
    },
    h(
      Page,
      { size: 'A4', style: styles.page },
      // Header Brand
      h(
        View,
        { style: styles.header, fixed: true },
        logoPath
          ? h(Image, { src: logoPath, style: { width: 54, height: 54, objectFit: 'contain' } })
          : h(View, null),
        h(
          View,
          { style: { alignItems: 'flex-end' } },
          logoRightPath
            ? h(Image, {
                src: logoRightPath,
                style: { width: 148, height: 30, objectFit: 'contain', marginBottom: 3 },
              })
            : null,
          h(Text, { style: styles.brandTitle }, 'La Terra degli Aranci'),
          h(
            Text,
            { style: styles.brandSub },
            'Piazzetta S. Stefano, 7 · 80127 Napoli (Vomero) · +39 081 714 87 68'
          )
        )
      ),

      // Title
      h(
        View,
        { style: styles.titleBox },
        h(Text, { style: styles.titleText }, 'ESTRATTO CONTO CLIENTE & RIEPILOGO SERVIZI'),
        h(
          Text,
          { style: styles.titleSub },
          `Documento n. ${stmt.statementNumber}  |  Emesso il ${stmt.emissionDate}  |  Rif. Evento ${stmt.quoteRef}`
        )
      ),

      // Dynamic Status Banner
      h(
        View,
        { style: [styles.statusBadgeRow, badgeStyle] },
        h(Text, { style: styles.statusBadgeText }, stmt.statusBadgeText),
        h(Text, { style: styles.statusMetaText }, badgeRuleSummary)
      ),

      // Info Cards
      h(
        View,
        { style: styles.twoCols },
        h(
          View,
          { style: styles.colLeft },
          h(Text, { style: styles.sectionLabel }, 'Intestatario Evento'),
          h(
            View,
            { style: styles.infoCard },
            infoRow('Cliente', stmt.clientName),
            infoRow('Email', stmt.clientEmail || '—'),
            infoRow('Telefono', stmt.clientPhone || '—')
          )
        ),
        h(
          View,
          { style: styles.colRight },
          h(Text, { style: styles.sectionLabel }, 'Dettagli Celebrazione'),
          h(
            View,
            { style: styles.infoCard },
            infoRow('Tipologia', stmt.eventTypeLabel),
            infoRow('Data & Fascia', `${stmt.eventDateLabel} · ${stmt.turnoLabel}`),
            infoRow('Ospiti Previsti', stmt.numeroOspiti > 0 ? `${stmt.numeroOspiti} ospiti` : 'Da confermare')
          )
        )
      ),

      // Financial KPIs
      h(
        View,
        { style: styles.kpiRow },
        h(
          View,
          { style: styles.kpiCard },
          h(Text, { style: styles.kpiLabel }, 'Totale Concordato'),
          h(Text, { style: styles.kpiVal }, formatEuroCentsPdf(stmt.concordatoCents))
        ),
        h(
          View,
          { style: styles.kpiCardHighlight },
          h(Text, { style: styles.kpiLabel }, 'Acconti Versati'),
          h(Text, { style: styles.kpiValPaid }, formatEuroCentsPdf(stmt.incassatoCents))
        ),
        h(
          View,
          { style: styles.kpiCard },
          h(Text, { style: styles.kpiLabel }, 'Saldo Residuo'),
          h(Text, { style: styles.kpiValDue }, formatEuroCentsPdf(stmt.residuoCents))
        )
      ),

      // Confirmed Services Table
      h(
        Text,
        { style: styles.sectionLabel },
        `Servizi Confermati (${stmt.confirmedAddendaCount > 0 ? `Contratto + ${stmt.confirmedAddendaCount} Allegato B` : 'Contratto Originario'})`
      ),
      h(
        View,
        { style: styles.table },
        h(
          View,
          { style: styles.tableHeader },
          h(Text, { style: [styles.th, { flex: 3.1 }] }, 'Descrizione Servizio'),
          h(Text, { style: [styles.th, { flex: 1.4 }] }, 'Riferimento'),
          h(Text, { style: [styles.th, { flex: 0.6, textAlign: 'right' }] }, 'Q.tà'),
          h(Text, { style: [styles.th, { flex: 1.1, textAlign: 'right' }] }, 'Totale')
        ),
        ...stmt.services.map((item, idx) =>
          h(
            View,
            { key: item.id, style: idx % 2 === 0 ? styles.tableRow : styles.tableRowAlt },
            h(Text, { style: { flex: 3.1, fontSize: 9, color: '#1e1b18', paddingRight: 6 } }, item.descrizione),
            h(Text, { style: { flex: 1.4, fontSize: 7.5, color: '#6b5f51' } }, sourceLabel(item.source)),
            h(Text, { style: { flex: 0.6, fontSize: 8.5, textAlign: 'right', color: '#44403c' } }, String(item.quantita)),
            h(
              Text,
              { style: { flex: 1.1, fontSize: 9, fontFamily: 'Times-Bold', textAlign: 'right', color: '#1e1b18' } },
              formatEuroCentsPdf(item.totaleCents)
            )
          )
        ),
        stmt.scontoCents > 0
          ? h(
              View,
              { style: styles.tableRowDiscount },
              h(Text, { style: { flex: 4.5, fontSize: 8.5, color: '#166534' } }, 'Agevolazione / Sconto Concordato da Direzione'),
              h(Text, { style: { flex: 0.6, fontSize: 8.5, textAlign: 'right', color: '#166534' } }, '—'),
              h(
                Text,
                { style: { flex: 1.1, fontSize: 9, fontFamily: 'Times-Bold', textAlign: 'right', color: '#166534' } },
                formatEuroCentsPdf(-stmt.scontoCents)
              )
            )
          : null,
        h(
          View,
          { style: styles.tableRowTotal },
          h(Text, { style: { flex: 5.1, fontSize: 9.5, fontFamily: 'Times-Bold', color: '#1e1b18' } }, 'TOTALE CONCORDATO SERVIZI & LOCATION'),
          h(
            Text,
            { style: { flex: 1.1, fontSize: 10, fontFamily: 'Times-Bold', textAlign: 'right', color: '#b45309' } },
            formatEuroCentsPdf(stmt.concordatoCents)
          )
        )
      ),

      // Pending Addenda Notice
      stmt.pendingAddendaCount > 0
        ? h(
            View,
            { style: styles.noticeBox },
            h(
              Text,
              { style: styles.noticeTitle },
              `Proposte Allegato B in attesa di firma (${stmt.pendingAddendaCount})`
            ),
            h(
              Text,
              { style: styles.noticeBody },
              `Sono presenti variazioni approvate dalla Direzione in attesa di sottoscrizione digitale (variazione netta stimata ${formatEuroCentsPdf(stmt.pendingAddendaDeltaCents)}). Saranno incluse nel totale ufficiale solo dopo la conferma firmata entro i termini.`
            )
          )
        : null,

      // Payments Table
      h(Text, { style: styles.sectionLabel }, `Acconti & Versamenti Registrati (${stmt.payments.length})`),
      h(
        View,
        { style: styles.table },
        h(
          View,
          { style: styles.tableHeader },
          h(Text, { style: [styles.th, { flex: 1.1 }] }, 'Data'),
          h(Text, { style: [styles.th, { flex: 1.8 }] }, 'Causale'),
          h(Text, { style: [styles.th, { flex: 1.5 }] }, 'Modalità'),
          h(Text, { style: [styles.th, { flex: 1.1, textAlign: 'right' }] }, 'Importo')
        ),
        ...(stmt.payments.length === 0
          ? [
              h(
                View,
                { key: 'empty', style: styles.tableRow },
                h(
                  Text,
                  { style: { fontSize: 8.5, color: '#6b5f51' } },
                  'Nessun acconto registrato alla data di emissione del presente estratto conto.'
                )
              ),
            ]
          : stmt.payments.map((pay, idx) =>
              h(
                View,
                { key: pay.id, style: idx % 2 === 0 ? styles.tableRow : styles.tableRowAlt },
                h(Text, { style: { flex: 1.1, fontSize: 8.5, color: '#44403c' } }, pay.dataIncassoLabel),
                h(Text, { style: { flex: 1.8, fontSize: 8.5, color: '#1e1b18' } }, pay.tipo),
                h(Text, { style: { flex: 1.5, fontSize: 8.5, color: '#6b5f51' } }, pay.metodo),
                h(
                  Text,
                  { style: { flex: 1.1, fontSize: 8.5, fontFamily: 'Times-Bold', textAlign: 'right', color: '#15803d' } },
                  formatEuroCentsPdf(pay.importoCents)
                )
              )
            ))
      ),

      // Installments Schedule
      stmt.rate.length > 0
        ? h(
            React.Fragment,
            null,
            h(Text, { style: styles.sectionLabel }, 'Scadenziario Pagamenti'),
            h(
              View,
              { style: styles.table },
              h(
                View,
                { style: styles.tableHeader },
                h(Text, { style: [styles.th, { flex: 2.0 }] }, 'Rata'),
                h(Text, { style: [styles.th, { flex: 1.2 }] }, 'Scadenza'),
                h(Text, { style: [styles.th, { flex: 1.1, textAlign: 'right' }] }, 'Previsto'),
                h(Text, { style: [styles.th, { flex: 1.1, textAlign: 'right' }] }, 'Coperto'),
                h(Text, { style: [styles.th, { flex: 1.0, textAlign: 'right' }] }, 'Stato')
              ),
              ...stmt.rate.map((rata, idx) =>
                h(
                  View,
                  { key: rata.key, style: idx % 2 === 0 ? styles.tableRow : styles.tableRowAlt },
                  h(Text, { style: { flex: 2.0, fontSize: 8.5, color: '#1e1b18' } }, rata.label),
                  h(Text, { style: { flex: 1.2, fontSize: 8.5, color: '#6b5f51' } }, formatDateItPdf(rata.scadenza)),
                  h(Text, { style: { flex: 1.1, fontSize: 8.5, textAlign: 'right', color: '#44403c' } }, formatEuroCentsPdf(rata.importo_cents)),
                  h(Text, { style: { flex: 1.1, fontSize: 8.5, textAlign: 'right', color: '#15803d' } }, formatEuroCentsPdf(rata.coperto_cents)),
                  h(
                    Text,
                    { style: { flex: 1.0, fontSize: 8, fontFamily: 'Times-Bold', textAlign: 'right', color: '#1e1b18' } },
                    rata.stato === 'saldata'
                      ? 'Saldata'
                      : rata.stato === 'parziale'
                        ? 'Parziale'
                        : rata.stato === 'scaduta' || rata.in_ritardo
                          ? 'Scaduta'
                          : 'In attesa'
                  )
                )
              )
            )
          )
        : null,

      // Cutoff Legal Clause
      h(
        View,
        { style: styles.legalBox },
        h(Text, { style: styles.legalTitle }, `Clausola Organizzativa & Congelamento Servizi (-${stmt.freezeStatus.cutoffDays} Giorni)`),
        h(
          Text,
          { style: styles.legalText },
          `Eventuali richieste di variazione servizi vengono valutate dalla Direzione previa verifica tecnica di cucina e fornitori e diventano vincolanti solo con la sottoscrizione del relativo Allegato B. A partire da 10 giorni prima della data evento${stmt.freezeDateLabel ? ` (dal ${stmt.freezeDateLabel})` : ''}, i servizi confermati vengono congelati in via definitiva per consentire la chiusura degli ordini di produzione e fornitura; restano comunque attivi i canali di comunicazione urgente con il concierge.`
        )
      ),

      // Closing Verification
      h(
        View,
        { style: styles.closingRow },
        h(
          View,
          { style: styles.verifyBlock },
          qrDataUrl ? h(Image, { src: qrDataUrl, style: styles.qrImage }) : null,
          h(
            View,
            null,
            h(Text, { style: { fontSize: 7.5, color: '#6b5f51', textTransform: 'uppercase' } }, 'Codice Verifica Documento'),
            h(Text, { style: { fontSize: 10, fontFamily: 'Times-Bold', color: '#1e1b18' } }, stmt.verificationHash),
            h(
              Text,
              { style: { fontSize: 7.5, color: '#807261', marginTop: 2 } },
              `Rif. ${stmt.statementNumber} · Stato: ${stmt.freezeStatus.statusLabel.toUpperCase()}`
            )
          )
        ),
        h(
          View,
          { style: { alignItems: 'flex-end' } },
          h(Text, { style: { fontSize: 8.5, fontFamily: 'Times-Bold', color: '#b45309' } }, 'LA TERRA DEGLI ARANCI'),
          h(Text, { style: { fontSize: 7.5, color: '#6b5f51' } }, 'Direzione & Concierge Clienti'),
          h(Text, { style: { fontSize: 7.5, color: '#807261' } }, 'Documento generato automaticamente dal gestionale')
        )
      ),

      // Fixed Footer
      h(
        View,
        { style: styles.footer, fixed: true },
        h(Text, null, 'La Terra degli Aranci · Piazzetta S. Stefano, 7 · 80127 Napoli (Vomero)'),
        h(Text, null, 'info@laterradegliaranci.it · +39 081 714 87 68')
      )
    )
  );
};

export default AccountStatementPdfTemplate;
