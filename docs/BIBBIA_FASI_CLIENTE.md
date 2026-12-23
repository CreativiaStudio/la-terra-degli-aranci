# Bibbia delle Fasi Cliente (Fasi 1–5) — Standard Ufficiale La Terra degli Aranci

Questo documento e il modulo sorgente [`src/lib/clientPhaseStandard.ts`](../src/lib/clientPhaseStandard.ts) sono il **riferimento fisso** per tutte le viste dell'ecosistema (Portale Cliente, Segreteria iPad, Regia Planner, Admin & Demo Percorsi A·B·C).

## Principio Guida: Attivazione Progressiva
Ogni utente/coppia vede **solo** le sezioni pertinenti alla fase raggiunta. Avanzando di fase, le nuove funzionalità si sbloccano in modo chiaro e coerente su tutti i dispositivi.

| Fase | Stato | Cosa vede il Cliente | Cosa vede Segreteria / Planner / Admin |
| --- | --- | --- | --- |
| **Fase 1** | Lead / Visita (`lead_visita`) | Benvenuto, Guida Villa, Riepilogo Visita (**zero prezzi, zero contratto, zero tavoli, zero ticket**) | **Segreteria iPad:** Focus Appuntamenti, Scheda Accoglienza zero-prezzi, Preferenze Visita e Tour Foto |
| **Fase 2** | Opzione 7gg / Attesa Firma (`opzione`, `convertito`) | Tutto Fase 1 + Proposta / Contratto da Firmare + Anteprima Piano Pagamenti (**Diario e Tavoli bloccati con avviso 🔒**) | **Admin:** Calendario Viola Opzione + link firma `sig` • **CRM:** tag `Opzione` / `Preventivo` |
| **Fase 3** | Contratto Firmato > 6 Mesi (`firmato`, `> 180gg`) | Tutto Fase 2 + Contratto Firmato PDF & Ricevute, Estratto Conto Live, AI Concierge, Diario Scelte | **Admin:** Cassa & Acconti, Regia Evento • **CRM:** tag `Preventivo` rimosso automaticamente |
| **Fase 4** | Evento Attivo / Regia -6 Mesi (`firmato`, `<= 180gg`) | Tutto Fase 3 + Wedding Diary completo (24 campi), Ospiti & Tavoli editabili, Ticket / Varianti Allegato B | **Planner:** Dossier 360° a 5 tab (zero prezzi) con tutte le scelte, tavoli, scaletta e ticket |
| **Fase 5** | Freeze -10gg / Svolto & Club TDA | Tutto in **sola lettura** (blocco modifiche/tavoli), Saldo, Estratto Conto Definitivo & Vantaggi Club TDA | **Admin/Planner:** Assetto bloccato per cucina/fornitori; storico permanente nel Club TDA |

## Regola Globale di Coerenza delle Fasi
- **Standard unico per fase:** quando si modifica il layout o i permessi di una fase, quella modifica vale **per tutti gli utenti che si trovano in quella fase** (un'unica sorgente in `src/lib/clientPhaseStandard.ts`, zero eccezioni per singola coppia).
- **Gruppi Utente Ufficiali oggi attivi nel sistema (`src/lib/auth.ts`):**
  1. **Interni / Staff:** `admin` (Direzione), `segreteria` (iPad Accoglienza — zero prezzi), `planner` (Regia -6 mesi — zero prezzi).
  2. **Percorso Matrimonio (`wedding`):** tutte le 5 fasi complete (inclusi Wedding Diary 24 campi e Invitati & Tavoli).
  3. **Percorso Eventi Standard (`privato` — Battesimo, Comunione, Feste, Aziendali):** stesse 5 fasi progressive (`1 → 5`) ma con funzionalità **snellite e dedicate** (senza Wedding Diary nuziale / tavoli sposi).
  4. **Ospiti Storici Club TDA (`storico`):** accesso in sola lettura, capsula del tempo ed eventi futuri Club.
  5. **Eventi Location (es. San Valentino, cene spettacolo):** terzo filone futuro, fuori ambito attuale finché non viene definito nel dettaglio.

## Regola di Sicurezza & Isolamento Demo
- Tutti gli scenari `[DEMO]` usano `is_demo: true` e non scrivono mai su Supabase reale, Google Calendar reale o Google Drive reale.
- **Nessun pulsante pubblico di cancellazione demo in UI:** la pulizia dei dati demo resta riservata allo staff tecnico a demo conclusa (`purgeDemoDataAction`), mai esposta come bottone cliccabile per errore durante una call.
- `/cliente?id=client-demo-...` forza sempre il refresh R2 cross-istanza (`{ force: true, scopes: ["r2", "tickets"] }`) e non fa **mai** fallback silenzioso su `Roberto Sola & Rosaria` quando è richiesto uno scenario demo specifico.
