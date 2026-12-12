"use client";

import React, { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useForm, Controller } from "react-hook-form";
import SignaturePad from "@/components/SignaturePad";
import DateTextInput from "@/components/DateTextInput";
import FormulaBadge, { parseSpazi } from "@/components/FormulaBadge";
import ContractPaymentsSection from "@/components/ContractPaymentsSection";
import ContractServicesAnnex from "@/components/ContractServicesAnnex";
import { normalizeEventDateTime, formatItalianDate, turnoLabel, derivePaymentDates, sanitizeDraft } from "@/lib/contractPayments";
import { DEFAULT_SEVERE_ALLERGY_CLAUSE_IT, DEFAULT_SEVERE_ALLERGY_CLAUSE_EN } from "@/lib/contractMeta";

export default function EventiForm({ initialPrezzo, initialPreventivo, initialData, initialSig }: { initialPrezzo: string, initialPreventivo: string, initialData?: any, initialSig?: string }) {
  const [lang, setLang] = useState<"it" | "en">("it");
  const searchParams = useSearchParams();
  const sig = searchParams.get("sig") || initialSig || "";
  const tipoEsclusiva = searchParams.get("tipo_esclusiva") || initialData?.tipo_esclusiva || "";
  const spaziRiservati = parseSpazi(searchParams.getAll("spazi_riservati"), initialData?.spazi_riservati);

  const [firmaContratto, setFirmaContratto] = useState("");
  const [firmaClausole, setFirmaClausole] = useState("");
  
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [customError, setCustomError] = useState("");

  const { register, handleSubmit, watch, reset, setValue, control, formState: { errors } } = useForm({
    defaultValues: {
      tipo_cliente: initialData?.tipo_cliente === "azienda" ? "azienda" : "privato",
      nazione: "Italia",
      nome: initialData?.nome || "",
      cognome: initialData?.cognome || "",
      ragione_sociale: initialData?.ragione_sociale || "",
      luogo_di_nascita: "",
      data_di_nascita: "",
      citta_di_residenza: "",
      indirizzo: "",
      numero_civico: "",
      cap: "",
      codice_fiscale: initialData?.codice_fiscale || "",
      partita_iva: initialData?.partita_iva || "",
      sdi: initialData?.sdi || "",
      telefono: initialData?.telefono || "",
      email: initialData?.email || "",
      pec: initialData?.pec || "",
      orario_inizio: initialData?.orario_inizio || "",
      orario_fine: initialData?.orario_fine || "",
      tipo_evento: initialData?.tipo_evento || "Festa Privata",
      data_evento: normalizeEventDateTime(initialData?.data_evento, initialData?.turno) || "",
      turno: initialData?.turno || "pranzo",
      accetto: false,
      comunicazione_terzi: false,
      marketing: "NO",
      mezzo_anticipo: initialData?.mezzo_anticipo || "Bonifico Bancario",
      mezzo_secondo_acconto: initialData?.mezzo_secondo_acconto || "Bonifico Bancario",
      data_anticipo: initialData?.data_anticipo || "",
      data_secondo_acconto: initialData?.data_secondo_acconto || "",
      mezzo_saldo: initialData?.mezzo_saldo || "Bonifico Bancario",
      data_saldo: initialData?.data_saldo || "",
      prezzo_totale: initialData?.prezzo_totale ?? 0,
      importo_caparra: initialData?.importo_caparra ?? 0,
      importo_secondo_acconto: initialData?.importo_secondo_acconto ?? 0,
      importo_saldo: initialData?.importo_saldo ?? 0
    }
  });

  const tipoCliente = watch("tipo_cliente");
  const nazione = watch("nazione");
  const formValues = watch();

  // Valori economici concordati (sempre vincolati a initialData, con fallback sul form).
  const prezzoTotale = Number(formValues?.prezzo_totale ?? initialData?.prezzo_totale ?? initialPrezzo) || 0;
  const importoCaparra = Number(formValues?.importo_caparra ?? initialData?.importo_caparra ?? 0) || 0;
  const importoSecondoAcconto = Number(formValues?.importo_secondo_acconto ?? initialData?.importo_secondo_acconto ?? 0) || 0;
  const importoSaldo = Number(formValues?.importo_saldo ?? initialData?.importo_saldo ?? 0) || 0;

  // Data odierna = giorno della firma (anticipo/caparra).
  const todayIso = new Date().toISOString().slice(0, 10);

  // RELAZIONE DETERMINISTICA: le date economiche dipendono SOLO dalla data evento.
  const dataEventoIso = String(formValues?.data_evento || "").slice(0, 10);
  const paymentDates = derivePaymentDates(dataEventoIso, todayIso);

  // Allinea i campi registrati (che scorrono nel payload) alla data evento,
  // anche quando la data evento arriva da initialData/watch.
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataEventoIso)) return;
    setValue("data_saldo", paymentDates.dataSaldo, { shouldDirty: false });
    setValue("data_secondo_acconto", paymentDates.dataSecondoAcconto, { shouldDirty: false });
    setValue("data_anticipo", paymentDates.dataAnticipo, { shouldDirty: false });
  }, [dataEventoIso, paymentDates.dataSaldo, paymentDates.dataSecondoAcconto, paymentDates.dataAnticipo, setValue]);

  // Pulisce vecchie bozze globali non indicizzate
  useEffect(() => {
    try {
      localStorage.removeItem("draft_eventi_form");
    } catch {}
  }, []);

  // Recupera bozza salvata al caricamento con priorità ASSOLUTA ai dati concordati da Roberto (initialData)
  useEffect(() => {
    const draftKey = `draft_eventi_form_${initialPreventivo}`;
    let draftFields: any = {};
    try {
      const savedDraft = localStorage.getItem(draftKey);
      if (savedDraft) {
        const parsed = JSON.parse(savedDraft);
        draftFields = sanitizeDraft(parsed.form);
        try {
          localStorage.setItem(draftKey, JSON.stringify({ form: draftFields }));
        } catch {}
      }
    } catch (e) {
      console.error("Errore nel recupero bozza", e);
    }

    const resolvedDataEvento = initialData?.data_evento
      ? normalizeEventDateTime(initialData.data_evento, initialData?.turno)
      : "";

    reset({
      tipo_cliente: initialData?.tipo_cliente === "azienda" ? "azienda" : (draftFields.tipo_cliente || "privato"),
      nazione: draftFields.nazione || "Italia",
      nome: initialData?.nome || draftFields.nome || "",
      cognome: initialData?.cognome || draftFields.cognome || "",
      ragione_sociale: initialData?.ragione_sociale || draftFields.ragione_sociale || "",
      luogo_di_nascita: draftFields.luogo_di_nascita || "",
      data_di_nascita: draftFields.data_di_nascita || "",
      citta_di_residenza: draftFields.citta_di_residenza || "",
      indirizzo: draftFields.indirizzo || "",
      numero_civico: draftFields.numero_civico || "",
      cap: draftFields.cap || "",
      codice_fiscale: initialData?.codice_fiscale || draftFields.codice_fiscale || "",
      partita_iva: initialData?.partita_iva || draftFields.partita_iva || "",
      sdi: initialData?.sdi || draftFields.sdi || "",
      telefono: initialData?.telefono || draftFields.telefono || "",
      email: initialData?.email || draftFields.email || "",
      pec: initialData?.pec || draftFields.pec || "",
      orario_inizio: initialData?.orario_inizio || draftFields.orario_inizio || "",
      orario_fine: initialData?.orario_fine || draftFields.orario_fine || "",
      tipo_evento: initialData?.tipo_evento || draftFields.tipo_evento || "Festa Privata",
      data_evento: resolvedDataEvento || "",
      turno: initialData?.turno || draftFields.turno || "pranzo",
      accetto: draftFields.accetto || false,
      comunicazione_terzi: draftFields.comunicazione_terzi || false,
      marketing: draftFields.marketing || "NO",
      mezzo_anticipo: draftFields.mezzo_anticipo || initialData?.mezzo_anticipo || "Bonifico Bancario",
      mezzo_secondo_acconto: draftFields.mezzo_secondo_acconto || initialData?.mezzo_secondo_acconto || "Bonifico Bancario",
      mezzo_saldo: draftFields.mezzo_saldo || initialData?.mezzo_saldo || "Bonifico Bancario",
      data_anticipo: initialData?.data_anticipo || "",
      data_secondo_acconto: initialData?.data_secondo_acconto || "",
      data_saldo: initialData?.data_saldo || "",
      prezzo_totale: initialData?.prezzo_totale ?? 0,
      importo_caparra: initialData?.importo_caparra ?? 0,
      importo_secondo_acconto: initialData?.importo_secondo_acconto ?? 0,
      importo_saldo: initialData?.importo_saldo ?? 0
    });
  }, [initialData, initialPreventivo, reset]);

  // Salva bozza ad ogni modifica dei campi di testo
  useEffect(() => {
    const draftKey = `draft_eventi_form_${initialPreventivo}`;
    const timeoutId = setTimeout(() => {
      const draft = { form: sanitizeDraft(formValues) };
      try {
        localStorage.setItem(draftKey, JSON.stringify(draft));
      } catch {}
    }, 1000);
    return () => clearTimeout(timeoutId);
  }, [formValues, initialPreventivo]);

  const dict = {
    it: {
      title: "Firma del contratto",
      sub: "Contratto di concessione uso temporaneo spazi e servizi banqueting.",
      btn: "Invia il contratto firmato",
      successTitle: "Contratto inviato con successo!",
      successSub: "Grazie, abbiamo ricevuto il tuo contratto firmato. Il documento è stato inoltrato alla direzione de La Terra degli Aranci (ing. Roberto Sola) per la controfirma definitiva.",
      riepilogo: "Riepilogo Evento",
      numPrev: "Numero Preventivo",
      prezzo: "Prezzo Concordato (€)",
      
      // Contratto Testi
      c_title: "Contratto di locazione temporanea",
      c_scrittura: "Scrittura privata tra:",
      c_santo: "La “Santo Stefano S.r.l.”, con sede legale in Napoli alla Piazzetta Santo Stefano 7 e Partita I.V.A. 06039150633 iscritta al registro delle imprese di Napoli, nella persona del legale rappresentante pro tempore ing. Roberto Sola;",
      c_and: "E",
      c_iovino: "la “Iovino Banqueting S.r.l. soc. unipersonale”, con sede legale in Casalnuovo di Napoli (NA) alla Via Napoli n. 141 e Partita I.V.A. 06818681212, iscritta al registro delle imprese di Napoli, nella persona del legale rappresentante pro tempore Sig.ra Rosaria Iovino;",
      c_sig: "Ed il Sig. (opp. ragione sociale)",
      c_conduttore: "D’ora innanzi denominato “Conduttore“.",
      c_richiede: "Con la firma della presente scrittura richiede l’uso del complesso “La Terra degli Aranci” con annessi giardini ivi inclusa la fruizione dei servizi di banqueting (somministrazione di cibo e bevande, allestimenti ecc…) curati dalla Iovino Banqueting s.r.l. soc. unipersonale con sede in Casalnuovo di Napoli (Na) alla via Napoli n° 141.",
      c_ispezionato: "Il Conduttore ha ispezionato i locali e avendoli trovati idonei alle proprie esigenze dichiara di volerli utilizzare per l'evento specificato nel modulo.",
      c_condizioni: "Condizioni generali del contratto:",
      c_p1: "L’ acconto viene versato a titolo di caparra confirmatoria e sarà imputato in conto prezzo all’atto del saldo complessivo dell’importo convenuto. Il saldo complessivo dell’importo convenuto dovrà essere versato il giorno stesso della locazione durante lo svolgimento dell’evento. I prezzi sono da intendersi al netto dell’iva. In caso di recesso dal presente impegno da parte del Conduttore, Santo Stefano S.r.l. non è tenuta a rendere alcuna somma. Nel caso contrario la Santo Stefano S.r.l. è tenuta alla restituzione del doppio della caparra. Il numero definitivo degli ospiti dovrà essere comunicato e consegnato in sede entro 10 gg dalla data dell’evento. Il presente contratto si intende perfezionato con la successiva controfirma della direzione de La Terra degli Aranci.",
      c_p2: "Il Conduttore si assume la responsabilità dei danni che lo stesso i suoi ospiti possano arrecare a persone o cose. E’ espressamente vietato a qualsiasi titolo introdurre nella struttura e, tanto più usare, prodotti pirotecnici e coriandoli sfusi e/o a nastro. In caso di utilizzo di drone è necessario presentare il contratto con l’utilizzatore e la documentazione necessaria per l’utilizzo. E’ vietato effettuare inquadrature ravvicinate in proprietà aliene.",
      c_p3: "Il Conduttore prende atto e accetta che Santo Stefano S.r.l. non assume alcuna responsabilità riguardo i minori di 18 anni (accompagnati e non) come non assume alcuna responsabilità per eventuali furti, rapine, perdita o deterioramento dei beni indossati o portati dal Conduttore o dai suoi ospiti, con riferimento a danaro, automobili, gioielli, pellicce o altri valori. In particolare, le eventuali aree di sosta fornite dalla Santo Stefano s.r.l. al Conduttore ed ai suoi ospiti non sono assicurate per eventuali danni o furti alle automobili a cui è permessa la sosta.",
      c_p4: "L’animazione per i bambini risulta essere obbligatoria nella misura di un animatore ogni cinque bambini.",
      c_p5: "Il Conduttore prende atto e accetta che l’orario di utilizzo della struttura non dovrà prolungarsi oltre le ore 18.00 per un ricevimento iniziato a pranzo ed oltre le ore 24.00 per un ricevimento serale con inizio dalle ore 20.00 (salvo diversi orari espressamente concordati per iscritto).",
      c_p6: "Il ricevimento si intende terminato alla conclusione del buffet dei dolci e torta.",
      c_p7: "Il Conduttore accetta che è vietato svolgere musica amplificata o con strumenti squillanti e/o assordanti negli spazi esterni della struttura e comunque non oltre la mezzanotte e che qualsiasi intrattenimento musicale deve essere fornito dalla struttura e svolto previa presentazione della ricevuta di pagamento dei diritti S.I.A.E.",
      c_p8: "La Santo Stefano S.r.l non assume alcuna responsabilità per eventuali sospensioni nell’erogazione dell’energia elettrica, dell’acqua, del gas o qualsivoglia altro inconveniente comunque indipendente dalla propria volontà.",
      c_p9: "La locazione della struttura garantisce al Conduttore il normale svolgimento del ricevimento anche in caso di pioggia. Per l’utilizzo dei giardini in caso di pioggia è possibile noleggiare previa disponibilità una tensostruttura. Per tale servizio è previsto un costo aggiuntivo.",
      c_p10: "In caso di eventi catastrofici quali epidemie, terremoti, eruzioni o altri eventi naturali, che implichino la sospensione forzata dell’attività, la caparra versata per la stipula del presente contratto si intende valida per una nuova prenotazione da effettuarsi entro i 12 mesi dalla riapertura dell’attività.",
      
      // Form
      f_stipula: "Stipuli il contratto come:",
      f_privato: "Privato",
      f_azienda: "Azienda / Persona Giuridica",
      f_nome: "Nome *",
      f_cognome: "Cognome *",
      f_rappresentante_nome: "Nome Legale Rappresentante *",
      f_rappresentante_cognome: "Cognome Legale Rappresentante *",
      f_ragione: "Ragione Sociale Azienda *",
      f_luogo_nascita: "Luogo di nascita *",
      f_data_nascita: "Data di nascita *",
      f_nazione: "Nazione *",
      f_italia: "Italia",
      f_estero: "Estero",
      f_citta: "Città di residenza *",
      f_sede_citta: "Città Sede Legale *",
      f_via: "In via/piazza *",
      f_sede_via: "Indirizzo Sede Legale (via/piazza) *",
      f_civico: "Numero Civico *",
      f_cap: "CAP *",
      f_piva: "Partita IVA *",
      f_cf: "Codice Fiscale",
      f_email: "Email *",
      f_telefono: "Telefono *",
      f_sdi: "Codice Destinatario SDI *",
      f_pec: "PEC (Posta Elettronica Certificata) *",
      f_tipo: "Tipo Evento *",
      f_data: "Giorno ed ora dell'evento *",
      f_orario_inizio: "Orario Inizio concordato (es. 19:30)",
      f_orario_fine: "Orario Fine concordato (es. 24:00)",
      
      // Firme
      sig_contratto: "Firma Contratto",
      sig_clausole_testo: "Il Conduttore dichiara agli effetti dell’art. 1341 C.C. di accettare espressamente gli artt. 2,3,5,6,7,8,9,10 della presente scrittura.",
      sig_clausole: "Firma Clausole",
      
      // Privacy
      priv_1_tit: "Accettazione privacy (obbligatorio per l'esecuzione del contratto) *",
      priv_1_txt: "Dichiaro di aver letto l'Informativa Privacy e acconsento al trattamento dei miei dati personali per l'esecuzione del contratto e gli adempimenti di legge.",
      priv_2_tit: "Comunicazione a terzi",
      priv_2_si: "Acconsento alla comunicazione dei miei dati a partner e fornitori terzi per l'organizzazione dell'evento, come indicato nell'informativa.",
      priv_no: "Non esprimo il consenso",
      priv_3_tit: "Community",
      priv_3_si: "Desidero iscrivermi alla newsletter per entrare nella Community di La Terra degli Aranci e ricevere inviti a eventi esclusivi (Acconsento al trattamento per finalità di marketing).",
      submitting: "Invio in corso..."
    },
    en: {
      title: "Sign Contract",
      sub: "Temporary space use and banqueting services agreement.",
      btn: "Submit signed contract",
      successTitle: "Contract submitted successfully!",
      successSub: "Thank you, we have received your signed contract.",
      riepilogo: "Event Summary",
      numPrev: "Quote Number",
      prezzo: "Agreed Price (€)",
      
      // Contratto Testi
      c_title: "Temporary lease agreement",
      c_scrittura: "Private agreement between:",
      c_santo: "“Santo Stefano S.r.l.”, with registered office in Naples at Piazzetta Santo Stefano 7, VAT number 06039150633, registered with the Naples Chamber of Commerce, represented by its pro tempore legal representative, Eng. Roberto Sola;",
      c_and: "AND",
      c_iovino: "“Iovino Banqueting S.r.l. soc. unipersonale”, with registered office in Casalnuovo di Napoli (NA) at Via Napoli no. 141, VAT number 06818681212, registered with the Naples Chamber of Commerce, represented by its pro tempore legal representative, Ms. Rosaria Iovino;",
      c_sig: "And Mr./Ms. (or Company Name)",
      c_conduttore: "Hereinafter referred to as the “Lessee“.",
      c_richiede: "By signing this agreement, the Lessee requests the use of the “La Terra degli Aranci” complex and adjoining gardens, including banqueting services (food and beverage supply, set-ups, etc.) managed by Iovino Banqueting s.r.l. soc. unipersonale based in Casalnuovo di Napoli (Na) at via Napoli no. 141.",
      c_ispezionato: "The Lessee has inspected the premises, found them suitable for their needs, and declares their intention to use them for the event specified in the form.",
      c_condizioni: "General terms and conditions:",
      c_p1: "The deposit is paid as an earnest money deposit and will be deducted from the total agreed amount upon final balance payment. The final balance must be paid on the day of the lease during the event. Prices are exclusive of VAT. In case of withdrawal by the Lessee, Santo Stefano S.r.l. is not required to refund any amount. Conversely, Santo Stefano S.r.l. must return double the deposit. The final number of guests must be communicated to the office within 10 days of the event date. This contract will be registered in case of use.",
      c_p2: "The Lessee assumes responsibility for any damage they or their guests may cause to people or property. It is expressly forbidden to introduce or use fireworks, loose confetti, and/or streamer poppers within the facility. If a drone is used, the contract with the operator and necessary documentation must be provided. Close-up filming of third-party properties is prohibited.",
      c_p3: "The Lessee acknowledges and accepts that Santo Stefano S.r.l. assumes no responsibility for minors under 18 (accompanied or not) and assumes no responsibility for any theft, robbery, loss, or damage to goods worn or brought by the Lessee or their guests, including money, cars, jewelry, furs, or other valuables. Specifically, any parking areas provided by Santo Stefano s.r.l. to the Lessee and their guests are not insured against damage or theft of parked vehicles.",
      c_p4: "Children's entertainment is mandatory, requiring one entertainer for every five children.",
      c_p5: "The Lessee acknowledges and accepts that the use of the facility must not extend beyond 6:00 PM for a lunch reception and beyond midnight for an evening reception starting at 8:00 PM (unless different hours are explicitly agreed upon in writing).",
      c_p6: "The reception is considered concluded at the end of the dessert and cake buffet.",
      c_p7: "The Lessee accepts that amplified music or loud instruments are prohibited in the outdoor areas of the facility and, in any case, not beyond midnight. Any musical entertainment must be provided by the facility and performed upon presentation of the SIAE rights payment receipt.",
      c_p8: "Santo Stefano S.r.l assumes no responsibility for any suspension in the supply of electricity, water, gas, or any other inconvenience beyond its control.",
      c_p9: "The lease of the facility guarantees the normal execution of the reception even in case of rain. To use the gardens in case of rain, a marquee can be rented subject to availability. An additional cost applies for this service.",
      c_p10: "In the event of catastrophic events such as epidemics, earthquakes, eruptions, or other natural events requiring the forced suspension of activity, the deposit paid for this contract remains valid for a new booking to be made within 12 months of reopening.",
      
      // Form
      f_stipula: "Stipulate the contract as:",
      f_privato: "Private individual",
      f_azienda: "Company / Corporate Entity",
      f_nome: "First Name *",
      f_cognome: "Last Name *",
      f_rappresentante_nome: "Legal Representative First Name *",
      f_rappresentante_cognome: "Legal Representative Last Name *",
      f_ragione: "Company Name *",
      f_luogo_nascita: "Place of birth *",
      f_data_nascita: "Date of birth *",
      f_nazione: "Country *",
      f_italia: "Italy",
      f_estero: "Abroad",
      f_citta: "City of residence *",
      f_sede_citta: "Registered Office City *",
      f_via: "Street Address *",
      f_sede_via: "Registered Office Address *",
      f_civico: "House number *",
      f_cap: "ZIP Code *",
      f_piva: "VAT Number *",
      f_cf: "Tax Code / Fiscal Code",
      f_email: "Email *",
      f_telefono: "Phone number *",
      f_sdi: "SDI (Recipient Code) *",
      f_pec: "Certified Email (PEC) *",
      f_tipo: "Event Type *",
      f_data: "Event date and time *",
      f_orario_inizio: "Agreed Start Time (e.g. 19:30)",
      f_orario_fine: "Agreed End Time (e.g. 24:00)",
      
      // Firme
      sig_contratto: "Contract Signature",
      sig_clausole_testo: "Pursuant to Article 1341 of the Italian Civil Code, the Lessee expressly accepts Articles 2, 3, 5, 6, 7, 8, 9, 10 of this agreement.",
      sig_clausole: "Clauses Signature",
      
      // Privacy
      priv_1_tit: "Privacy acceptance (mandatory for contract execution) *",
      priv_1_txt: "I declare that I have read the Privacy Policy and consent to the processing of my personal data for the execution of the contract and legal obligations.",
      priv_2_tit: "Communication to third parties",
      priv_2_si: "I consent to the communication of my data to partners and third-party suppliers for event organization, as stated in the policy.",
      priv_no: "I do not consent",
      priv_3_tit: "Community",
      priv_3_si: "I wish to subscribe to the newsletter to join La Terra degli Aranci Community and receive invitations to exclusive events (I consent to processing for marketing purposes).",
      submitting: "Submitting..."
    }
  };

  const t = dict[lang];

  const onSubmit = async (data: any) => {
    setCustomError("");
    if (!firmaContratto || !firmaClausole) {
      setCustomError(lang === "it" ? "Per favore, apponi entrambe le firme prima di inviare." : "Please sign both signature fields before submitting.");
      return;
    }
    if (!data.accetto) {
      setCustomError(lang === "it" ? "Devi accettare l'informativa sulla privacy." : "You must accept the privacy policy.");
      return;
    }
    if (!data.comunicazione_terzi) {
      setCustomError(lang === "it" ? "Devi acconsentire alla comunicazione a terzi per poter usufruire dei servizi." : "You must consent to third-party communication to use our services.");
      return;
    }

    setIsSubmitting(true);
    
    // Fallback XX per CF stranieri
    if (data.nazione !== "Italia" && !data.codice_fiscale) {
      data.codice_fiscale = "XX";
    }

    const payload = {
      tipoContratto: "eventi",
      lingua: lang,
      preventivo: initialPreventivo,
      prezzo: initialPrezzo,
      sig,
      datiCliente: {
        ...data,
        giorno_ed_ora_evento: data.data_evento,
        residenza: data.citta_di_residenza,
        clausola_allergie:
          initialData?.clausola_allergie ||
          (lang === "en" ? DEFAULT_SEVERE_ALLERGY_CLAUSE_EN : DEFAULT_SEVERE_ALLERGY_CLAUSE_IT),
        clausole_personalizzate: initialData?.clausole_personalizzate || "",
      },
      firma_disegnata: firmaContratto,
      firma_disegnata_clausole: firmaClausole
    };

    const uniqueId = `contract_eventi_${Date.now()}`;

    try {
      localStorage.setItem(uniqueId, JSON.stringify(payload));

      const response = await fetch("/api/generate-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      
      if (!response.ok) throw new Error("Errore API");

      localStorage.removeItem(uniqueId);
      localStorage.removeItem("draft_eventi_form");
      localStorage.removeItem(`draft_eventi_form_${initialPreventivo}`);
      setIsSuccess(true);
    } catch (e) {
      console.error(e);
      alert(lang === "it" 
        ? "C'è stato un problema di connessione o del server. I tuoi dati però NON sono persi: il contratto è stato salvato in modo sicuro sul tuo dispositivo e verrà processato automaticamente appena la connessione sarà stabile."
        : "There was a connection or server problem. Your data is NOT lost: the contract has been safely saved on your device and will be processed automatically as soon as the connection is stable.");
    }
    setIsSubmitting(false);
  };

  useEffect(() => {
    const retryPendingContracts = async () => {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("contract_")) {
          const payloadStr = localStorage.getItem(key);
          if (payloadStr) {
            try {
              const payload = JSON.parse(payloadStr);
              const response = await fetch("/api/generate-pdf", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
              });
              if (response.ok) {
                localStorage.removeItem(key);
              }
            } catch (err) {
              console.error(`Errore nel re-invio di ${key}:`, err);
            }
          }
        }
      }
    };
    
    retryPendingContracts();
    window.addEventListener("online", retryPendingContracts);
    return () => window.removeEventListener("online", retryPendingContracts);
  }, []);

  if (isSuccess) {
    return (
      <div className="premium-card text-center" style={{ padding: "3rem" }}>
        <h1 style={{ color: "var(--primary)" }}>{t.successTitle}</h1>
        <p>{t.successSub}</p>
      </div>
    );
  }

  return (
    <div className="premium-card">
      <div className="lang-switcher" style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginBottom: "1rem" }}>
        <button type="button" onClick={() => setLang("it")} style={{ padding: "0.5rem 1rem", border: "none", borderRadius: "4px", background: lang === "it" ? "var(--primary)" : "#eee", color: lang === "it" ? "white" : "black", cursor: "pointer", display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 500 }}>
          <img src="https://flagcdn.com/w40/it.png" width="20" alt="Italiana" style={{ borderRadius: "2px" }} /> Italiano
        </button>
        <button type="button" onClick={() => setLang("en")} style={{ padding: "0.5rem 1rem", border: "none", borderRadius: "4px", background: lang === "en" ? "var(--primary)" : "#eee", color: lang === "en" ? "white" : "black", cursor: "pointer", display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 500 }}>
          <img src="https://flagcdn.com/w40/gb.png" width="20" alt="English" style={{ borderRadius: "2px" }} /> English
        </button>
      </div>

      <h1>{t.title}</h1>
      <p style={{ textAlign: "center", marginBottom: "1.5rem" }}>{t.sub}</p>

      <FormulaBadge tipoEsclusiva={tipoEsclusiva} spaziRiservati={spaziRiservati} lang={lang} />

      <div style={{ background: "#f9f9f9", padding: "1.5rem", borderRadius: "8px", marginBottom: "2rem", border: "1px solid var(--border-color)" }}>
        <h2 style={{ marginTop: 0 }}>{t.riepilogo}</h2>
        <div className="form-grid">
          <div className="form-group">
            <label>{t.numPrev}</label>
            <input type="text" readOnly value={initialPreventivo} />
          </div>
          <div className="form-group">
            <label>{t.prezzo}</label>
            <input type="text" readOnly value={initialPrezzo} />
          </div>
        </div>
      </div>

      <div className="contract-text">
        <p><strong>{t.c_title}</strong></p>
        <p><strong>{t.c_scrittura}</strong></p>
        <p>{t.c_santo}</p>
        <p><strong>{t.c_and}</strong></p>
        <p>{t.c_iovino}</p>
        <p><strong>{t.c_sig}</strong></p>
        <p>{t.c_conduttore}</p>
        <p>{t.c_richiede}</p>
        <p>{t.c_ispezionato}</p>
        <p><strong>{t.c_condizioni}</strong></p>
        <ul>
          <li style={{marginBottom: "1rem"}}>{t.c_p1}</li>
          <li style={{marginBottom: "1rem"}}>{t.c_p2}</li>
          <li style={{marginBottom: "1rem"}}>{t.c_p3}</li>
          <li style={{marginBottom: "1rem"}}>{t.c_p4}</li>
          <li style={{marginBottom: "1rem"}}>
            {formValues?.orario_inizio && formValues?.orario_fine
              ? (lang === "it"
                  ? `Il Conduttore prende atto e accetta che l'orario concordato di utilizzo della struttura è dalle ore ${formValues.orario_inizio} alle ore ${formValues.orario_fine}. Qualsiasi prolungamento dovrà essere preventivamente concordato per iscritto con la Direzione.`
                  : `The Lessee acknowledges and accepts that the agreed hours of use of the facility are from ${formValues.orario_inizio} to ${formValues.orario_fine}. Any extension must be agreed upon in writing with Management.`)
              : t.c_p5}
          </li>
          <li style={{marginBottom: "1rem"}}>{t.c_p6}</li>
          <li style={{marginBottom: "1rem"}}>{t.c_p7}</li>
          <li style={{marginBottom: "1rem"}}>{t.c_p8}</li>
          <li style={{marginBottom: "1rem"}}>{t.c_p9}</li>
          <li style={{marginBottom: "1rem"}}>{t.c_p10}</li>
        </ul>
      </div>

      <form onSubmit={handleSubmit(onSubmit)}>
        <div className="form-group full" style={{ marginBottom: "1.5rem" }}>
          <label>{t.f_stipula}</label>
          <div className="radio-group">
            <label className="radio-label">
              <input type="radio" value="privato" {...register("tipo_cliente")} />
              {t.f_privato}
            </label>
            <label className="radio-label">
              <input type="radio" value="azienda" {...register("tipo_cliente")} />
              {t.f_azienda}
            </label>
          </div>
        </div>

        <div className="form-grid">
          {tipoCliente === "azienda" && (
            <div className="form-group full">
              <label>{t.f_ragione}</label>
              <input type="text" {...register("ragione_sociale", { required: tipoCliente === "azienda" })} />
            </div>
          )}

          <div className="form-group">
            <label>{tipoCliente === "azienda" ? t.f_rappresentante_nome : t.f_nome}</label>
            <input type="text" {...register("nome", { required: true })} />
          </div>
          <div className="form-group">
            <label>{tipoCliente === "azienda" ? t.f_rappresentante_cognome : t.f_cognome}</label>
            <input type="text" {...register("cognome", { required: true })} />
          </div>

          {tipoCliente === "privato" && (
            <>
              <div className="form-group">
                <label>{t.f_luogo_nascita}</label>
                <input type="text" {...register("luogo_di_nascita", { required: tipoCliente === "privato" })} />
              </div>
              <Controller
                name="data_di_nascita"
                control={control}
                rules={{ required: tipoCliente === "privato" }}
                render={({ field }) => (
                  <DateTextInput
                    label={t.f_data_nascita}
                    value={field.value}
                    onChange={field.onChange}
                    required
                  />
                )}
              />
            </>
          )}

          <div className="form-group">
            <label>{t.f_nazione}</label>
            <select {...register("nazione")}>
              <option value="Italia">{t.f_italia}</option>
              <option value="Estero">{t.f_estero}</option>
            </select>
          </div>
          <div className="form-group">
            <label>{tipoCliente === "azienda" ? t.f_sede_citta : t.f_citta}</label>
            <input type="text" {...register("citta_di_residenza", { required: true })} />
          </div>

          <div className="form-group">
            <label>{tipoCliente === "azienda" ? t.f_sede_via : t.f_via}</label>
            <input type="text" {...register("indirizzo", { required: true })} />
          </div>
          <div className="form-group">
            <label>{t.f_civico}</label>
            <input type="text" {...register("numero_civico", { required: true })} />
          </div>
          <div className="form-group">
            <label>{t.f_cap}</label>
            <input type="text" {...register("cap", { required: true })} />
          </div>

          {tipoCliente === "azienda" ? (
            <>
              <div className="form-group">
                <label>{t.f_piva}</label>
                <input type="text" {...register("partita_iva", { required: true })} />
              </div>
              <div className="form-group">
                <label>{t.f_cf} ({lang === "it" ? "opzionale se coincidente con P.IVA" : "optional if same as VAT"})</label>
                <input type="text" {...register("codice_fiscale")} />
              </div>
              <div className="form-group">
                <label>{t.f_sdi}</label>
                <input type="text" {...register("sdi", { required: nazione === "Italia" })} />
              </div>
              <div className="form-group">
                <label>{t.f_pec}</label>
                <input type="email" {...register("pec", { required: nazione === "Italia" })} />
              </div>
            </>
          ) : (
            <div className="form-group">
              <label>{t.f_cf} {nazione === "Italia" ? "*" : ""}</label>
              <input type="text" {...register("codice_fiscale", { required: nazione === "Italia" })} />
            </div>
          )}

          <div className="form-group">
            <label>{t.f_email}</label>
            <input type="email" {...register("email", { required: true })} />
          </div>
          <div className="form-group">
            <label>{t.f_telefono}</label>
            <input type="text" {...register("telefono", { required: true })} />
          </div>

          <div className="form-group full">
            <label>{t.f_tipo}</label>
            <input 
              type="text" 
              {...register("tipo_evento", { required: true })} 
              readOnly 
              style={{ background: "#f8f9fa", border: "1.5px solid #d1d5db", cursor: "not-allowed", color: "#374151", fontWeight: 600 }} 
            />
          </div>
          <div className="form-group full">
            <label>{t.f_data}</label>
            <input 
              type="datetime-local" 
              {...register("data_evento", { required: true })} 
              readOnly 
              style={{ background: "#f8f9fa", border: "1.5px solid #d1d5db", cursor: "not-allowed", color: "#374151", fontWeight: 600 }} 
            />
            <div
              style={{
                background: "#fff7ed",
                border: "1px solid #f0c98a",
                borderRadius: "8px",
                padding: "0.5rem 0.75rem",
                marginTop: "0.4rem",
                fontSize: "0.85rem",
                color: "#7c5a22",
              }}
            >
              📅 {lang === "it" ? "Data concordata" : "Agreed date"}:{" "}
              <strong>{formatItalianDate(formValues?.data_evento) || "—"}</strong>
              {" · "}
              {lang === "it" ? "Turno" : "Session"}:{" "}
              <strong>{turnoLabel(formValues?.turno || "pranzo", lang)}</strong>
            </div>
            <small style={{ color: "#6b7280", marginTop: "0.25rem", display: "block" }}>🔒 Data evento concordata con la direzione (non modificabile)</small>
          </div>

          {/* Orari concordati personalizzati */}
          <div className="form-group">
            <label>{t.f_orario_inizio}</label>
            <input type="time" {...register("orario_inizio")} />
          </div>
          <div className="form-group">
            <label>{t.f_orario_fine}</label>
            <input type="time" {...register("orario_fine")} />
          </div>

          <ContractPaymentsSection
            lang={lang}
            register={register}
            prezzoTotale={prezzoTotale}
            caparra={importoCaparra}
            secondoAcconto={importoSecondoAcconto}
            saldo={importoSaldo}
            dataAnticipo={paymentDates.dataAnticipo}
            dataSecondoAcconto={paymentDates.dataSecondoAcconto}
            dataSaldo={paymentDates.dataSaldo}
          />
        </div>

        <ContractServicesAnnex lang={lang} />

        {/* Art. 4-ter — Clausola Allergie Alimentari Gravi & Eventuali Clausole Particolari */}
        <div
          style={{
            marginTop: "1.5rem",
            padding: "1.1rem 1.25rem",
            borderRadius: "10px",
            background: "#fff8f6",
            border: "1px solid #f5c2b8",
            fontSize: "0.88rem",
            lineHeight: 1.55,
            color: "#514d48",
          }}
        >
          <div style={{ fontWeight: 700, color: "#991b1b", marginBottom: "0.4rem" }}>
            {lang === "en"
              ? "Art. 4-ter — Food Intolerances & Severe Allergies Notice"
              : "Art. 4-ter — Intolleranze Alimentari ed Esclusione Allergie Gravi"}
          </div>
          <p style={{ margin: 0 }}>
            {initialData?.clausola_allergie ||
              (lang === "en" ? DEFAULT_SEVERE_ALLERGY_CLAUSE_EN : DEFAULT_SEVERE_ALLERGY_CLAUSE_IT)}
          </p>
          {initialData?.clausole_personalizzate && (
            <div style={{ marginTop: "0.8rem", paddingTop: "0.7rem", borderTop: "1px dashed #e5b7ae" }}>
              <div style={{ fontWeight: 700, color: "#1e1b18", marginBottom: "0.25rem" }}>
                {lang === "en" ? "Special Agreed Terms" : "Condizioni e Clausole Particolari Concordate"}
              </div>
              <p style={{ margin: 0 }}>{initialData.clausole_personalizzate}</p>
            </div>
          )}
        </div>

        <SignaturePad label={t.sig_contratto} onEnd={setFirmaContratto} initialData={firmaContratto} />
        
        <p style={{ marginTop: "2rem", fontSize: "0.9rem" }}>{t.sig_clausole_testo}</p>

        <SignaturePad label={t.sig_clausole} onEnd={setFirmaClausole} initialData={firmaClausole} />

        <div style={{ background: "#f9f9f9", padding: "1.5rem", borderRadius: "8px", margin: "2rem 0", border: "1px solid var(--border-color)" }}>
          <div className="form-group full" style={{ marginBottom: "1.5rem" }}>
            <label style={{ fontSize: "1.1rem" }}>{t.priv_1_tit}</label>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", marginTop: "0.5rem", fontWeight: 400, cursor: "pointer" }}>
              <input type="checkbox" {...register("accetto", { required: true })} style={{ marginTop: "0.3rem" }} />
              <span>{t.priv_1_txt}</span>
            </label>
          </div>

          <div className="form-group full" style={{ marginBottom: "1.5rem" }}>
            <label style={{ fontSize: "1.1rem" }}>{t.priv_2_tit} *</label>
            <label style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", marginTop: "0.5rem", fontWeight: 400, cursor: "pointer" }}>
              <input type="checkbox" {...register("comunicazione_terzi", { required: true })} style={{ marginTop: "0.3rem" }} />
              <span>{t.priv_2_si}</span>
            </label>
          </div>

          <div className="form-group full">
            <label style={{ fontSize: "1.1rem" }}>{t.priv_3_tit}</label>
            <div className="radio-group" style={{ flexDirection: "column", gap: "0.5rem", marginTop: "0.5rem" }}>
              <label className="radio-label">
                <input type="radio" value="SI" {...register("marketing")} />
                {t.priv_3_si}
              </label>
              <label className="radio-label">
                <input type="radio" value="NO" {...register("marketing")} />
                {t.priv_no}
              </label>
            </div>
          </div>
        </div>

        {Object.keys(errors).length > 0 && (
          <div style={{ color: "red", fontWeight: 500, marginBottom: "1rem", textAlign: "center" }}>
            {lang === "it" ? "Compila tutti i campi obbligatori (*)" : "Please fill out all required fields (*)"}
          </div>
        )}
        {customError && (
          <div style={{ color: "red", fontWeight: 500, marginBottom: "1rem", textAlign: "center" }}>
            {customError}
          </div>
        )}

        <button type="submit" className="btn-primary" disabled={isSubmitting}>
          {isSubmitting ? t.submitting : t.btn}
        </button>
      </form>
    </div>
  );
}
